use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub os: String,
}

#[tauri::command]
pub fn app_get_info() -> AppInfo {
    AppInfo {
        name: "VT Book Library".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        os: std::env::consts::OS.into(),
    }
}

#[tauri::command]
pub fn app_get_cli_file() -> Option<String> {
    cli_file_path()
}

pub fn cli_file_path() -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    // When double clicking a file associated with an app, Windows passes the file path as the 2nd argument (index 1)
    if args.len() > 1 {
        let path_str = &args[1];
        let p = std::path::Path::new(path_str);
        if p.exists() && p.is_file() {
            return Some(path_str.clone());
        }
    }
    None
}
