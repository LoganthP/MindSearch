#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, File},
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

struct Shell {
    port: u16,
    server: Mutex<Option<Child>>,
    keep_running: AtomicBool,
}

/// The system's own folder dialog. Choosing a folder there is what gives
/// MindSearch permission to read it.
#[tauri::command]
async fn pick_folders(app: AppHandle, files: Option<bool>) -> Result<Vec<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let picker = app.dialog().file();
        if files.unwrap_or(false) {
            picker.set_title("Add files to MindSearch").blocking_pick_files()
        } else {
            picker.set_title("Choose folders for MindSearch").blocking_pick_folders()
        }
    }).await.map_err(|e| e.to_string())?;
    Ok(picked.unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
}

/// Native Windows/macOS Save As dialog with format filter and destination selection.
#[tauri::command]
async fn save_file(
    app: AppHandle,
    default_name: String,
    filter_name: String,
    extensions: Vec<String>,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("Save export as").set_file_name(&default_name);
        if let Some(dir) = default_dir {
            let p = PathBuf::from(&dir);
            if p.is_dir() {
                dialog = dialog.set_directory(p);
            }
        }
        if !extensions.is_empty() {
            let refs: Vec<&str> = extensions.iter().map(|s| s.as_str()).collect();
            dialog = dialog.add_filter(&filter_name, &refs);
        }
        dialog.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(picked.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

/// A fixed port keeps the window's origin stable; any free one will do if it is taken.
fn free_port() -> u16 {
    [47583, 0].iter().find_map(|p| TcpListener::bind(("127.0.0.1", *p)).ok()).and_then(|l| l.local_addr().ok()).map(|a| a.port()).expect("no free port on this computer")
}

fn data_dir(app: &AppHandle) -> PathBuf {
    // Its own folder, apart from the program, which Windows installs next to it.
    std::env::var_os("MINDSEARCH_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| app.path().app_local_data_dir().expect("no local data folder"))
}

fn start_server(app: &AppHandle, port: u16) -> Result<Child, String> {
    let base = app.path().resource_dir().map_err(|e| e.to_string())?.join("server");
    // Windows resolves resources to \\?\ paths, which Python cannot import from.
    let base = PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\").to_string());
    let python = if cfg!(windows) { base.join("python").join("pythonw.exe") } else { base.join("python").join("bin").join("python3") };
    if !python.exists() {
        return Err(format!("The installation is incomplete: {} is missing. Install MindSearch again.", python.display()));
    }
    let data = data_dir(app);
    fs::create_dir_all(&data).map_err(|e| format!("MindSearch cannot write to {}: {e}", data.display()))?;
    let log = File::create(data.join("server.log")).map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&python);
    cmd.args(["-I", "-B", "-m", "mindsearch", "serve"])
        .current_dir(&base)
        .env("MINDSEARCH_MODE", "native")
        .env("MINDSEARCH_HOST", "127.0.0.1")
        .env("MINDSEARCH_PORT", port.to_string())
        .env("MINDSEARCH_DATA_DIR", &data)
        .env("MINDSEARCH_STATIC_DIR", base.join("web"))
        .env("MINDSEARCH_BUNDLE_DIR", &base)
        .env("MINDSEARCH_LIFELINE", "true")
        .stdin(Stdio::piped())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    cmd.spawn().map_err(|e| format!("The search service could not start: {e}"))
}

/// Closing stdin tells the server to finish. It is only ended by force if it does not.
fn stop_server(app: &AppHandle) {
    let Some(mut child) = app.state::<Shell>().server.lock().unwrap().take() else { return };
    drop(child.stdin.take());
    let until = Instant::now() + Duration::from_secs(10);
    while Instant::now() < until {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Just enough HTTP for three calls to our own server.
fn call(port: u16, method: &str, path: &str) -> Option<String> {
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(1)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    write!(s, "{method} /api{path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-MindSearch: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").ok()?;
    let mut out = String::new();
    s.read_to_string(&mut out).ok()?;
    out.starts_with("HTTP/1.1 200").then_some(out)
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

fn tail(path: &Path) -> String {
    let text = fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().rev().take(3).collect();
    lines.into_iter().rev().collect::<Vec<_>>().join("\n")
}

/// Show the app once the server answers, then tell the user about long runs
/// that finish while the window is out of sight.
fn follow_server(app: AppHandle) {
    let port = app.state::<Shell>().port;
    let begun = Instant::now();
    let go = |url: String| {
        if let Some(w) = app.get_webview_window("main") {
            if let Ok(u) = url.parse() {
                let _ = w.navigate(u);
            }
        }
    };
    while call(port, "GET", "/health").is_none() {
        let ended = match app.state::<Shell>().server.lock().unwrap().as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(Some(_))),
            None => return,
        };
        if ended || begun.elapsed() > Duration::from_secs(90) {
            let log = data_dir(&app).join("server.log");
            let why = format!("The search service did not start.\n\n{}\n\nThe full log is in {}", tail(&log), log.display());
            return go(format!("{}#{}", splash_url(), percent(&why)));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    go(format!("http://127.0.0.1:{port}/"));

    let mut since: Option<Instant> = None;
    loop {
        std::thread::sleep(Duration::from_secs(3));
        if app.state::<Shell>().server.lock().unwrap().is_none() {
            return;
        }
        let Some(state) = call(port, "GET", "/index") else { continue };
        if state.contains("\"state\":\"working\"") {
            since.get_or_insert_with(Instant::now);
        } else if let Some(t) = since.take() {
            let hidden = app.get_webview_window("main").map(|w| !w.is_visible().unwrap_or(true) || w.is_minimized().unwrap_or(false) || !w.is_focused().unwrap_or(true)).unwrap_or(true);
            if hidden && t.elapsed() > Duration::from_secs(20) && state.contains("\"state\":\"idle\"") {
                notify(&app, "Indexing finished", "Your files are ready to search.");
            }
        }
    }
}

fn splash_url() -> &'static str {
    if cfg!(windows) { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" }
}

fn percent(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn main() {
    let app = tauri::Builder::default()
        // Starting MindSearch twice brings the first one forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .invoke_handler(tauri::generate_handler![pick_folders, save_file])
        .setup(|app| {
            let h = app.handle().clone();
            let port = free_port();
            let marker = data_dir(&h).join("keep-running");
            let started = start_server(&h, port);
            let trouble = started.as_ref().err().cloned();
            app.manage(Shell { port, server: Mutex::new(started.ok()), keep_running: AtomicBool::new(marker.exists()) });

            let first = trouble.as_ref().map(|t| format!("index.html#{}", percent(t))).unwrap_or_else(|| "index.html".into());
            let (nav, new) = (h.clone(), h.clone());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App(first.into()))
                .title("MindSearch")
                .inner_size(1280.0, 840.0)
                .min_inner_size(420.0, 520.0)
                .center()
                // The window only ever shows MindSearch. Links elsewhere open in the browser.
                .on_navigation(move |url| {
                    let ours = url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri" || (url.host_str() == Some("127.0.0.1") && url.port() == Some(port));
                    if !ours && url.scheme() == "https" {
                        let _ = nav.opener().open_url(url.as_str(), None::<&str>);
                    }
                    ours
                })
                .on_new_window(move |url, _| {
                    if url.scheme() == "https" {
                        let _ = new.opener().open_url(url.as_str(), None::<&str>);
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;

            let open = MenuItem::with_id(app, "open", "Open MindSearch", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause indexing", true, None::<&str>)?;
            let resume = MenuItem::with_id(app, "resume", "Resume indexing", true, None::<&str>)?;
            let keep = CheckMenuItem::with_id(app, "keep", "Keep running when the window is closed", true, marker.exists(), None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit MindSearch", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &pause, &resume, &PredefinedMenuItem::separator(app)?, &keep, &quit])?;
            let mut tray = TrayIconBuilder::with_id("main").tooltip("MindSearch").menu(&menu).show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(move |app, e| match e.id().as_ref() {
                "open" => show(app),
                "pause" => drop(call(port, "POST", "/index/pause")),
                "resume" => drop(call(port, "POST", "/index/resume")),
                "keep" => {
                    let on = !marker.exists();
                    let done = if on { fs::write(&marker, "") } else { fs::remove_file(&marker) };
                    if done.is_ok() {
                        app.state::<Shell>().keep_running.store(on, Ordering::Relaxed);
                    }
                    let _ = keep.set_checked(marker.exists());
                }
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, e| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                    show(tray.app_handle());
                }
            })
            .build(app)?;

            if trouble.is_none() {
                std::thread::spawn(move || follow_server(h));
            }
            Ok(())
        })
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                if w.state::<Shell>().keep_running.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("MindSearch could not start");

    app.run(|app, e| {
        if let RunEvent::Exit = e {
            stop_server(app);
        }
    });
}
