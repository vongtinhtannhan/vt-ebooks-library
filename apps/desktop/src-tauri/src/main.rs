#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    std::panic::set_hook(Box::new(|info| {
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "Unknown panic".to_string()
        };
        let location = info.location().map(|l| l.to_string()).unwrap_or_default();
        let msg = format!("PANIC at {}: {}\n", location, payload);
        let data_dir = std::env::var_os("APPDATA")
            .map(|dir| std::path::PathBuf::from(dir).join("com.vt.booklibrary"))
            .filter(|dir| dir.is_dir())
            .unwrap_or_else(std::env::temp_dir);
        let _ = std::fs::write(data_dir.join("crash.log"), &msg);
        eprintln!("{}", msg);
    }));

    vt_book_library_desktop::run();
}
