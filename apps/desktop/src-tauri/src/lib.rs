pub mod commands;
pub mod state;

use std::path::PathBuf;
use state::AppState;
use storage_sqlite::init_db;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // Determine app data directory
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("./data"));

            std::fs::create_dir_all(&app_data_dir).ok();

            let db_path = app_data_dir.join("library.db");

            // Initialize SQLite
            let pool = tauri::async_runtime::block_on(async {
                init_db(&db_path)
                    .await
                    .expect("Failed to initialize SQLite database")
            });

            let app_state = AppState::new(pool, app_data_dir);
            app.manage(app_state);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_get_info,
            commands::source_list,
            commands::source_add,
            commands::source_check,
            commands::source_update,
            commands::source_remove,
            commands::scan_start,
            commands::job_get,
            commands::library_list_books,
            commands::library_get_book,
            commands::library_update_book,
            commands::reader_prepare,
            commands::reader_read_file_binary,
            commands::reader_read_cover,
            commands::reader_get_progress,
            commands::reader_save_progress,
            commands::reader_list_annotations,
            commands::reader_upsert_annotation,
            commands::catalog_list,
            commands::catalog_add,
            commands::catalog_fetch,
            commands::catalog_remove,
            commands::download_start,
            commands::conversion_detect,
            commands::conversion_start,
            commands::epub_editor_open,
            commands::epub_editor_list_resources,
            commands::epub_editor_read_resource,
            commands::epub_editor_save_resource,
            commands::epub_editor_validate,
            commands::epub_editor_export,
            commands::epub_editor_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
