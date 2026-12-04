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

use serde::{Deserialize, Serialize};
use tauri::{Manager, RunEvent};

/// Engine memory limits offered in Settings, in MB.
const MEMORY_CHOICES: [u32; 4] = [512, 768, 1024, 1536];
const DEFAULT_MEMORY_MB: u32 = 768;

/// Settings the shell needs before the engine starts (the rest live in the engine).
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppConfig {
    memory_limit_mb: u32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self { memory_limit_mb: DEFAULT_MEMORY_MB }
    }
}

/// What the interface needs to know about the server.
struct ServerState {
    url: Mutex<String>,
    /// Set when the bundled server could not be started.
    error: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
    /// Where the bundled engine and Java live (None during development).
    server_dir: Option<PathBuf>,
    data_dir: PathBuf,
    config_path: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EngineStatus {
    /// False during development, when the engine isn't started by the app.
    managed: bool,
    running: bool,
    exit_code: Option<i32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageInfo {
    /// Cached pages and covers.
    cache_bytes: u64,
    /// Library database, extensions, backups.
    data_bytes: u64,
    /// Memory the engine is using right now (0 if unknown).
    engine_ram_bytes: u64,
    memory_limit_mb: u32,
    memory_choices: Vec<u32>,
    data_dir: String,
}

fn read_config(path: &Path) -> AppConfig {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
fn server_url(state: tauri::State<ServerState>) -> Result<String, String> {
    if let Some(e) = state.error.lock().map_err(|e| e.to_string())?.clone() {
        return Err(e);
    }
    Ok(state.url.lock().map_err(|e| e.to_string())?.clone())
}

/// Whether the engine process is still running (it can crash, e.g. if it runs out of memory).
#[tauri::command]
fn engine_status(state: tauri::State<ServerState>) -> EngineStatus {
    let mut guard = match state.child.lock() {
        Ok(g) => g,
        Err(_) => return EngineStatus { managed: false, running: false, exit_code: None },
    };
    match guard.as_mut() {
        None => EngineStatus { managed: state.server_dir.is_some(), running: false, exit_code: None },
        Some(child) => match child.try_wait() {
            Ok(None) => EngineStatus { managed: true, running: true, exit_code: None },
            Ok(Some(status)) => EngineStatus { managed: true, running: false, exit_code: status.code() },
            Err(_) => EngineStatus { managed: true, running: false, exit_code: None },
        },
    }
}

/// Stops the engine if it's still running and starts it again. Returns its new address.
#[tauri::command]
fn restart_engine(state: tauri::State<ServerState>) -> Result<String, String> {
    let Some(server_dir) = state.server_dir.clone() else {
        return Err("The engine isn't managed by the app in this build.".into());
    };
    let mut child = state.child.lock().map_err(|e| e.to_string())?;
    if let Some(mut old) = child.take() {
        let _ = old.kill();
        let _ = old.wait();
    }
    let config = read_config(&state.config_path);
    let (url, new_child) = spawn_engine(&server_dir, &state.data_dir, &config)?;
    *child = Some(new_child);
    *state.url.lock().map_err(|e| e.to_string())? = url.clone();
    *state.error.lock().map_err(|e| e.to_string())? = None;
    Ok(url)
}

/// Stops the engine, so an update's installer can replace its files. Called just before installing.
#[tauri::command]
fn stop_engine(state: tauri::State<ServerState>) {
    if let Some(mut child) = state.child.lock().ok().and_then(|mut c| c.take()) {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Saves the engine memory limit; it applies the next time Shiori starts.
#[tauri::command]
fn set_memory_limit(state: tauri::State<ServerState>, mb: u32) -> Result<(), String> {
    if !MEMORY_CHOICES.contains(&mb) {
        return Err(format!("Unsupported memory limit: {mb} MB"));
    }
    let config = AppConfig { memory_limit_mb: mb };
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&state.config_path, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn storage_info(state: tauri::State<ServerState>) -> StorageInfo {
    let cache_dirs = [state.data_dir.join("temp"), state.data_dir.join("cache")];
    let cache_bytes: u64 = cache_dirs.iter().map(|d| dir_size(d)).sum();
    let total = dir_size(&state.data_dir);
    let engine_ram_bytes = state
        .child
        .lock()
        .ok()
        .and_then(|c| c.as_ref().map(process_memory))
        .unwrap_or(0);
    StorageInfo {
        cache_bytes,
        data_bytes: total.saturating_sub(cache_bytes),
        engine_ram_bytes,
        memory_limit_mb: read_config(&state.config_path).memory_limit_mb,
        memory_choices: MEMORY_CHOICES.to_vec(),
        data_dir: state.data_dir.display().to_string(),
    }
}

/// Total size of everything under a folder.
fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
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
    let data_dir = app
        .path()
        .app_data_dir()
        .map(|d| d.join("suwayomi"))
        .unwrap_or_else(|_| std::env::temp_dir().join("shiori-suwayomi"));
    let _ = fs::create_dir_all(&data_dir);
    let config_path = data_dir.join("shiori.json");
    let config = read_config(&config_path);

    let resource_dir = app.path().resource_dir().ok();
    let server_dir = resource_dir
        .map(|d| d.join("server"))
        .filter(|d| java_path(d).exists() && d.join("bin").join("Suwayomi-Server.jar").exists());

    // During development there is no bundled server: use one that is already running.
    let Some(server_dir) = server_dir else {
        let url = std::env::var("SHIORI_SERVER_URL").unwrap_or_else(|_| "http://127.0.0.1:4567".into());
        return ServerState {
            url: Mutex::new(url),
            error: Mutex::new(None),
            child: Mutex::new(None),
            server_dir: None,
            data_dir,
            config_path,
        };
    };

    let (url, child, error) = match spawn_engine(&server_dir, &data_dir, &config) {
        Ok((url, child)) => (url, Some(child), None),
        Err(e) => (String::new(), None, Some(e)),
    };
    ServerState {
        url: Mutex::new(url),
        error: Mutex::new(error),
        child: Mutex::new(child),
        server_dir: Some(server_dir),
        data_dir,
        config_path,
    }
}

/// Starts the bundled engine on a free port. Returns its address and process.
fn spawn_engine(server_dir: &Path, data_dir: &Path, config: &AppConfig) -> Result<(String, Child), String> {
    let port = free_port();
    let url = format!("http://127.0.0.1:{port}");

    // The engine's page and cover cache lives with the app's data, so it survives restarts
    // (Windows clears its temp folder) and its size can be shown in Settings.
    let temp_dir = data_dir.join("temp");
    let _ = fs::create_dir_all(&temp_dir);

    // Keep the server's output in a log file for troubleshooting, and the previous run's log
    // too, so the cause of a crash isn't overwritten by the restart.
    let log = data_dir.join("server-output.log");
    let _ = fs::rename(&log, data_dir.join("server-output.previous.log"));
    let (out, err) = match File::create(&log) {
        Ok(f) => match f.try_clone() {
            Ok(copy) => (Stdio::from(f), Stdio::from(copy)),
            Err(_) => (Stdio::from(f), Stdio::null()),
        },
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let cfg = "-Dsuwayomi.tachidesk.config.server";
    let mut cmd = Command::new(java_path(server_dir));
    cmd.current_dir(data_dir)
        // Memory: a hard cap on the heap, a small collector that hands memory back to Windows,
        // and limits on the JIT's own memory. Together they keep the engine light next to games.
        .arg(format!("-Xmx{}m", config.memory_limit_mb))
        .arg("-Xms64m")
        .arg("-XX:+UseSerialGC")
        .arg("-XX:MinHeapFreeRatio=10")
        .arg("-XX:MaxHeapFreeRatio=25")
        .arg("-XX:MaxMetaspaceSize=256m")
        .arg("-XX:ReservedCodeCacheSize=96m")
        .arg("-XX:TieredStopAtLevel=1")
        .arg("-Xss512k")
        // If it runs out of memory, exit (the app offers a restart) instead of limping on.
        .arg("-XX:+ExitOnOutOfMemoryError")
        .arg(format!("-Djava.io.tmpdir={}", temp_dir.display()))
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

    let child = cmd.spawn().map_err(|e| format!("Couldn't start the manga engine: {e}"))?;
    #[cfg(windows)]
    windows_job::kill_with_parent(&child);
    Ok((url, child))
}

/// Memory the engine process is using (Windows: its private working set).
#[cfg(windows)]
fn process_memory(child: &Child) -> u64 {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    // SAFETY: the handle belongs to our live child process; the struct is plain data.
    unsafe {
        let mut counters: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
        counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        if K32GetProcessMemoryInfo(child.as_raw_handle() as _, &mut counters, counters.cb) != 0 {
            counters.WorkingSetSize as u64
        } else {
            0
        }
    }
}

#[cfg(not(windows))]
fn process_memory(_child: &Child) -> u64 {
    0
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
        // Updates: checks the public "Latest build" release, verified with the key in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let state = start_server(app.handle());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            server_url,
            engine_status,
            restart_engine,
            stop_engine,
            set_memory_limit,
            storage_info
        ])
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
