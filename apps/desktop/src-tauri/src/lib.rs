pub mod commands;
pub mod state;

use std::path::PathBuf;
use state::AppState;
use storage_sqlite::init_db;
use tauri::{Emitter, Manager};

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

/// Logs go to the app data folder: the working directory of an installed app
/// (or of a double-clicked book) is unpredictable and often not writable.
fn init_logging(data_dir: &std::path::Path) {
    let path = data_dir.join("vt-book-library.log");
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > MAX_LOG_BYTES) {
        let _ = std::fs::rename(&path, data_dir.join("vt-book-library.old.log"));
    }
    match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        Ok(file) => tracing_subscriber::fmt().with_writer(file).with_ansi(false).init(),
        Err(_) => tracing_subscriber::fmt::init(),
    }
}

pub fn run() {
    tauri::Builder::default()
        // Must stay the first plugin so a second launch exits before touching the database.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.webview_windows().values().next() {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(file) = args.get(1) {
                let path = PathBuf::from(&cwd).join(file);
                if path.is_file() {
                    let _ = app.emit("open-file", path.to_string_lossy().to_string());
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // Determine app data directory
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|e| {
                    tracing::warn!("Failed to get app_data_dir: {:?}, falling back to ./data", e);
                    PathBuf::from("./data")
                });

            let created = std::fs::create_dir_all(&app_data_dir);
            init_logging(&app_data_dir);
            tracing::info!("Initializing VT Book Library desktop app, data dir: {:?}", app_data_dir);
            if let Err(e) = created {
                tracing::error!("Failed to create app data dir: {:?}", e);
            }

            if let Err(e) = tauri::async_runtime::block_on(backup_core::BackupService::recover_staged_restore(&app_data_dir)) {
                tracing::error!("Could not apply staged database restore: {e}");
                return Err(std::io::Error::new(std::io::ErrorKind::Other, e.to_string()).into());
            }

            let db_path = app_data_dir.join("library.db");
            tracing::info!("Initializing SQLite database at: {:?}", db_path);

            // Initialize SQLite
            let pool = match tauri::async_runtime::block_on(async { init_db(&db_path).await }) {
                Ok(p) => {
                    tracing::info!("SQLite database initialized successfully.");
                    p
                }
                Err(e) => {
                    tracing::error!("Fatal: Failed to initialize SQLite database: {:?}", e);
                    panic!("Failed to initialize SQLite database: {:?}", e);
                }
            };

            let app_state = AppState::new(pool, app_data_dir);
            app_state.editor.cleanup_stale_sessions();
            app.manage(app_state);
            commands::start_up(app.handle().clone());

            tracing::info!("App setup completed successfully.");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_get_info,
            commands::app_get_cli_file,
            commands::source_list,
            commands::source_add,
            commands::source_check,
            commands::source_update,
            commands::source_remove,
            commands::scan_start,
            commands::scan_cancel,
            commands::job_get,
            commands::library_list_books,
            commands::library_get_stats,
            commands::library_get_book,
            commands::library_update_book,
            commands::reader_prepare,
            commands::reader_read_file_binary,
            commands::reader_read_external_file_binary,
            commands::reader_get_external_progress,
            commands::reader_save_external_progress,
            commands::reader_list_external_annotations,
            commands::reader_upsert_external_annotation,
            commands::reader_delete_external_annotation,
            commands::reader_read_cover,
            commands::reader_get_progress,
            commands::reader_save_progress,
            commands::reader_list_annotations,
            commands::reader_upsert_annotation,
            commands::reader_delete_annotation,
            commands::reader_comic,
            commands::content_pending,
            commands::content_replace,
            commands::content_search,
            commands::catalog_list,
            commands::catalog_add,
            commands::catalog_fetch,
            commands::catalog_remove,
            commands::download_start,
            commands::download_get,
            commands::conversion_detect,
            commands::conversion_start,
            commands::conversion_get,
            commands::epub_editor_open,
            commands::epub_editor_list_resources,
            commands::epub_editor_read_resource,
            commands::epub_editor_read_binary,
            commands::epub_editor_save_resource,
            commands::epub_editor_validate,
            commands::epub_editor_export,
            commands::epub_editor_close,
            commands::cloud_sync_backup_folder,
            commands::cloud_sync_restore_folder,
            commands::cloud_sync_webdav,
            commands::cloud_sync_reading_webdav,
            commands::books_set_trashed,
            commands::books_delete_files,
            commands::books_set_read_state,
            commands::books_set_favorite,
            commands::book_set_rating,
            commands::books_add_tags,
            commands::tags_list,
            commands::collections_list,
            commands::collection_create,
            commands::collection_delete,
            commands::collection_set_books,
            commands::duplicates_find,
            commands::books_merge,
            commands::book_split,
            commands::annotations_all,
            commands::reading_time_add,
            commands::reading_days,
            commands::import_books,
            commands::auto_scan_get,
            commands::auto_scan_set,
            commands::watcher_refresh,
            commands::reader_read_document,
            commands::covers_missing,
            commands::cover_set_generated,
            commands::cover_set_file,
            commands::metadata_search,
            commands::cover_set_online,
            commands::dictionary_lookup,
            commands::secret_save,
            commands::secret_load,
            commands::secret_delete,
            commands::ocr_image,
            commands::backups_list,
            commands::backup_now,
            commands::backup_restore,
            commands::downloads_list,
            commands::download_cancel,
            commands::conversion_cancel,
            commands::export_markdown,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
