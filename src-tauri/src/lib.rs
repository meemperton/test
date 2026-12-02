//! Desktop shell for Shiori.
//!
//! On start it launches the bundled Suwayomi server (a Java program that runs
//! Mihon/Tachiyomi extensions) on a free local port, and stops it when the app closes.
//! The interface then talks to that server over http://127.0.0.1:<port>.

use std::fs::{self, File};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{Manager, RunEvent};

/// What the interface needs to know about the server.
struct ServerState {
    url: String,
    /// Set when the bundled server could not be started.
    error: Option<String>,
    child: Mutex<Option<Child>>,
}

#[tauri::command]
fn server_url(state: tauri::State<ServerState>) -> Result<String, String> {
    match &state.error {
        Some(e) => Err(e.clone()),
        None => Ok(state.url.clone()),
    }
}

/// Asks the operating system for a port nobody is using.
fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(4567)
}

fn java_path(server_dir: &Path) -> PathBuf {
    let bin = server_dir.join("runtime").join("bin");
    if cfg!(windows) {
        bin.join("java.exe")
    } else {
        bin.join("java")
    }
}

fn start_server(app: &tauri::AppHandle) -> ServerState {
    // During development there is no bundled server: use one that is already running.
    let resource_dir = app.path().resource_dir().ok();
    let server_dir = resource_dir.map(|d| d.join("server"));
    let bundled = server_dir
        .as_ref()
        .filter(|d| java_path(d).exists() && d.join("bin").join("Suwayomi-Server.jar").exists());

    let Some(server_dir) = bundled else {
        let url = std::env::var("SHIORI_SERVER_URL").unwrap_or_else(|_| "http://127.0.0.1:4567".into());
        return ServerState { url, error: None, child: Mutex::new(None) };
    };

    let port = free_port();
    let url = format!("http://127.0.0.1:{port}");

    let data_dir = app
        .path()
        .app_data_dir()
        .map(|d| d.join("suwayomi"))
        .unwrap_or_else(|_| std::env::temp_dir().join("shiori-suwayomi"));
    let _ = fs::create_dir_all(&data_dir);

    // Keep the server's output in a log file for troubleshooting.
    let (out, err) = match File::create(data_dir.join("server-output.log")) {
        Ok(f) => match f.try_clone() {
            Ok(copy) => (Stdio::from(f), Stdio::from(copy)),
            Err(_) => (Stdio::from(f), Stdio::null()),
        },
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let cfg = "-Dsuwayomi.tachidesk.config.server";
    let mut cmd = Command::new(java_path(server_dir));
    cmd.current_dir(&data_dir)
        .arg("-Xmx1g")
        .arg(format!("{cfg}.rootDir={}", data_dir.display()))
        .arg(format!("{cfg}.ip=127.0.0.1"))
        .arg(format!("{cfg}.port={port}"))
        .arg(format!("{cfg}.webUIEnabled=false"))
        .arg(format!("{cfg}.initialOpenInBrowserEnabled=false"))
        .arg(format!("{cfg}.systemTrayEnabled=false"))
        .arg("-jar")
        .arg(server_dir.join("bin").join("Suwayomi-Server.jar"))
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.spawn() {
        Ok(child) => {
            #[cfg(windows)]
            windows_job::kill_with_parent(&child);
            ServerState { url, error: None, child: Mutex::new(Some(child)) }
        }
        Err(e) => ServerState {
            url,
            error: Some(format!("Couldn't start the manga engine: {e}")),
            child: Mutex::new(None),
        },
    }
}

/// On Windows, ties the server to this app so it closes even if the app crashes.
#[cfg(windows)]
mod windows_job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub fn kill_with_parent(child: &Child) {
        // SAFETY: plain Win32 calls on handles we own. The job handle is deliberately never
        // closed: Windows closes it when this app exits, which ends the server with it.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok != 0 {
                AssignProcessToJobObject(job, child.as_raw_handle() as _);
            }
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Opening the app twice just brings the existing window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .setup(|app| {
            let state = start_server(app.handle());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![server_url])
        .build(tauri::generate_context!())
        .expect("error while starting Shiori")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app.try_state::<ServerState>() {
                    if let Some(mut child) = state.child.lock().ok().and_then(|mut c| c.take()) {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}
