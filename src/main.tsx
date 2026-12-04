import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ConfirmHost } from "./components/Confirm";
import "./styles.css";

// Shiori is an app, not a web page: hide the browser's right-click menu (Back, Reload, Inspect…)
// except in text fields, where copy and paste are useful.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, [contenteditable]")) return;
  e.preventDefault();
});

// …and the browser's own shortcuts, which would reload the app or open browser bars:
// F5 / Ctrl+R (reload), Ctrl+F / F3 / Ctrl+G (find), Ctrl+P (print), Ctrl+U (page source),
// Ctrl+J / Ctrl+H (downloads, history), F7 (caret browsing).
window.addEventListener(
  "keydown",
  (e) => {
    const k = e.key.toLowerCase();
    const browserKey =
      k === "f5" ||
      k === "f3" ||
      k === "f7" ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && ["r", "f", "g", "p", "u", "j", "h"].includes(k));
    if (browserKey) e.preventDefault();
  },
  true,
);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
    <ConfirmHost />
  </React.StrictMode>,
);
