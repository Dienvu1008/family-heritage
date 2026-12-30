//! Gia Phả desktop shell.
//!
//! The window shows the web app served by the user's Family Heritage server, so desktop users get the
//! same features, HttpOnly cookie session and encrypted offline snapshots as the browser/PWA, and the UI
//! always matches the server's API version. The shell adds a native window, server selection and a
//! strict navigation policy:
//!   * only the bundled setup page and the chosen server origin may load in the window;
//!   * any other link (and every `window.open`) goes to the system browser;
//!   * remote content gets no IPC access (capabilities/setup.json has no `remote` entry).

use std::{
    fs,
    net::{TcpStream, ToSocketAddrs},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
use url::Url;

const MAIN: &str = "main";

#[derive(Default, Clone)]
struct Server(Arc<Mutex<Option<Url>>>);

impl Server {
    fn get(&self) -> Option<Url> {
        self.0.lock().map(|g| g.clone()).unwrap_or(None)
    }
    fn set(&self, u: Url) {
        if let Ok(mut g) = self.0.lock() {
            *g = Some(u);
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Saved {
    url: String,
}

/// Validates a user-entered server address and reduces it to its origin (`https://host[:port]/`).
/// `https` is required; plain `http` is accepted only for loopback development servers.
pub fn normalise_server(input: &str) -> Result<Url, String> {
    let s = input.trim();
    if s.is_empty() {
        return Err("Hãy nhập địa chỉ máy chủ.".into());
    }
    let with_scheme = if s.contains("://") { s.to_string() } else { format!("https://{s}") };
    let u = Url::parse(&with_scheme).map_err(|_| "Địa chỉ máy chủ không hợp lệ.".to_string())?;
    if !u.username().is_empty() || u.password().is_some() {
        return Err("Địa chỉ không được chứa tên đăng nhập hoặc mật khẩu.".into());
    }
    let host = u.host_str().ok_or("Địa chỉ máy chủ không hợp lệ.")?.to_string();
    let loopback = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    match u.scheme() {
        "https" => {}
        "http" if loopback => {}
        "http" => return Err("Máy chủ phải dùng https:// để bảo vệ mật khẩu và dữ liệu.".into()),
        _ => return Err("Địa chỉ máy chủ phải bắt đầu bằng https://".into()),
    }
    let origin = match u.port() {
        Some(p) => format!("{}://{}:{}/", u.scheme(), host, p),
        None => format!("{}://{}/", u.scheme(), host),
    };
    Url::parse(&origin).map_err(|_| "Địa chỉ máy chủ không hợp lệ.".to_string())
}

/// URL of the bundled setup page (Windows serves app assets from http://tauri.localhost).
fn setup_url() -> Url {
    #[cfg(windows)]
    let s = "http://tauri.localhost/index.html";
    #[cfg(not(windows))]
    let s = "tauri://localhost/index.html";
    Url::parse(s).expect("static url")
}

fn is_local(u: &Url) -> bool {
    match u.scheme() {
        "tauri" => u.host_str() == Some("localhost"),
        "http" | "https" => u.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

/// What the window may do with a navigation request.
#[derive(Debug, PartialEq, Eq)]
pub enum Nav {
    Allow,
    External,
    Block,
}

pub fn navigation_policy(target: &Url, server: Option<&Url>) -> Nav {
    if is_local(target) || target.scheme() == "about" {
        return Nav::Allow;
    }
    if let Some(s) = server {
        if target.origin() == s.origin() {
            return Nav::Allow;
        }
    }
    match target.scheme() {
        "http" | "https" | "mailto" | "tel" => Nav::External,
        _ => Nav::Block,
    }
}

fn config_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("server.json"))
}

fn load_saved(app: &AppHandle) -> Option<Url> {
    let raw = fs::read_to_string(config_file(app)?).ok()?;
    let saved: Saved = serde_json::from_str(&raw).ok()?;
    normalise_server(&saved.url).ok()
}

fn save(app: &AppHandle, u: &Url) -> Result<(), String> {
    let path = config_file(app).ok_or("Không tìm thấy thư mục cấu hình.")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string(&Saved { url: u.to_string() }).map_err(|e| e.to_string())?;
    fs::write(path, body).map_err(|e| format!("Không lưu được cấu hình: {e}"))
}

/// Cheap reachability check (DNS + TCP connect) so a typo gives a clear message instead of a blank page.
fn reachable(u: &Url) -> Result<(), String> {
    let host = u.host_str().ok_or("Địa chỉ máy chủ không hợp lệ.")?.trim_matches(['[', ']']).to_string();
    let port = u.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|_| "Không tìm thấy máy chủ. Hãy kiểm tra địa chỉ và kết nối mạng.".to_string())?
        .collect();
    for a in &addrs {
        if TcpStream::connect_timeout(a, Duration::from_secs(5)).is_ok() {
            return Ok(());
        }
    }
    Err("Không kết nối được tới máy chủ. Hãy kiểm tra địa chỉ và kết nối mạng.".into())
}

#[tauri::command]
fn get_server(server: State<'_, Server>) -> Option<String> {
    server.get().map(|u| u.to_string())
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
async fn set_server(app: AppHandle, window: WebviewWindow, server: State<'_, Server>, url: String) -> Result<(), String> {
    let u = normalise_server(&url)?;
    let probe = u.clone();
    tauri::async_runtime::spawn_blocking(move || reachable(&probe))
        .await
        .map_err(|e| e.to_string())??;
    save(&app, &u)?;
    server.set(u.clone());
    window.navigate(u).map_err(|e| e.to_string())
}

fn open_external(app: &AppHandle, u: &Url) {
    let _ = app.opener().open_url(u.as_str(), None::<&str>);
}

fn build_window(app: &AppHandle, server: Server) -> tauri::Result<WebviewWindow> {
    let start = server.get().unwrap_or_else(setup_url);
    let nav_app = app.clone();
    let nav_server = server.clone();
    let popup_app = app.clone();
    WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(start))
        .title("Gia Phả")
        .inner_size(1200.0, 800.0)
        .min_inner_size(800.0, 600.0)
        .on_navigation(move |target| match navigation_policy(target, nav_server.get().as_ref()) {
            Nav::Allow => true,
            Nav::External => {
                open_external(&nav_app, target);
                false
            }
            Nav::Block => false,
        })
        .on_new_window(move |target, _features| {
            if matches!(target.scheme(), "http" | "https" | "mailto" | "tel") {
                open_external(&popup_app, &target);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .build()
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let change = MenuItem::with_id(app, "change_server", "Đổi máy chủ…", true, None::<&str>)?;
    let reload = MenuItem::with_id(app, "reload", "Tải lại", true, Some("CmdOrCtrl+R"))?;
    let quit = PredefinedMenuItem::quit(app, Some("Thoát"))?;
    let sep = PredefinedMenuItem::separator(app)?;
    let file = Submenu::with_items(app, "Gia Phả", true, &[&change, &reload, &sep, &quit])?;
    let edit = Submenu::with_items(
        app,
        "Sửa",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("Hoàn tác"))?,
            &PredefinedMenuItem::redo(app, Some("Làm lại"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Cắt"))?,
            &PredefinedMenuItem::copy(app, Some("Sao chép"))?,
            &PredefinedMenuItem::paste(app, Some("Dán"))?,
            &PredefinedMenuItem::select_all(app, Some("Chọn tất cả"))?,
        ],
    )?;
    Menu::with_items(app, &[&file, &edit])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window(MAIN) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![get_server, set_server, app_version])
        .setup(|app| {
            let handle = app.handle().clone();
            let server = Server::default();
            if let Some(u) = load_saved(&handle) {
                server.set(u);
            }
            app.manage(server.clone());
            app.set_menu(build_menu(&handle)?)?;
            app.on_menu_event(|app, event| {
                let Some(w) = app.get_webview_window(MAIN) else { return };
                match event.id().as_ref() {
                    "change_server" => {
                        let _ = w.navigate(setup_url());
                    }
                    "reload" => {
                        let _ = w.reload();
                    }
                    _ => {}
                }
            });
            build_window(&handle, server)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Gia Phả desktop app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_urls_are_reduced_to_https_origins() {
        assert_eq!(normalise_server("giapha.example.vn").unwrap().as_str(), "https://giapha.example.vn/");
        assert_eq!(normalise_server(" https://giapha.example.vn/clans/1#/x ").unwrap().as_str(), "https://giapha.example.vn/");
        assert_eq!(normalise_server("https://h.example:8443").unwrap().as_str(), "https://h.example:8443/");
        assert_eq!(normalise_server("http://localhost:3000").unwrap().as_str(), "http://localhost:3000/");
    }

    #[test]
    fn insecure_or_odd_server_urls_are_rejected() {
        for bad in ["", "http://giapha.example.vn", "ftp://h.example", "https://user:pw@h.example", "javascript:alert(1)", "file:///C:/x"] {
            assert!(normalise_server(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn navigation_is_limited_to_setup_page_and_server_origin() {
        let s = Url::parse("https://giapha.example.vn/").unwrap();
        let p = |u: &str| navigation_policy(&Url::parse(u).unwrap(), Some(&s));
        assert_eq!(p("https://giapha.example.vn/#/clans"), Nav::Allow);
        assert_eq!(p("http://tauri.localhost/index.html"), Nav::Allow);
        assert_eq!(p("tauri://localhost/index.html"), Nav::Allow);
        assert_eq!(p("https://giapha.example.vn.evil.example/"), Nav::External);
        assert_eq!(p("http://giapha.example.vn/"), Nav::External); // different origin (scheme)
        assert_eq!(p("https://www.openstreetmap.org/"), Nav::External);
        assert_eq!(p("file:///C:/Windows/"), Nav::Block);
        assert_eq!(navigation_policy(&Url::parse("https://giapha.example.vn/").unwrap(), None), Nav::External);
    }
}
