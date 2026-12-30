use std::path::PathBuf;
use backup_core::SyncResult;
use book_domain::errors::AppErrorDto;
use tauri::State;
use crate::state::AppState;

#[tauri::command]
pub async fn cloud_sync_backup_folder(
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<SyncResult, AppErrorDto> {
    let path = PathBuf::from(folder_path);
    state.backup.backup_to_folder(&state.db, &path).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn cloud_sync_restore_folder(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<SyncResult, AppErrorDto> {
    let path = PathBuf::from(file_path);
    state.backup.restore_from_file(&state.db, &path).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn cloud_sync_webdav(
    state: State<'_, AppState>,
    endpoint_url: String,
    username: String,
    password: Option<String>,
) -> Result<SyncResult, AppErrorDto> {
    state
        .backup
        .sync_webdav(&state.db, &endpoint_url, &username, &password.unwrap_or_default())
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn cloud_sync_reading_webdav(
    state: State<'_, AppState>,
    endpoint_url: String,
    username: String,
    password: Option<String>,
) -> Result<SyncResult, AppErrorDto> {
    state.backup
        .sync_reading_webdav(&state.db, &endpoint_url, &username, &password.unwrap_or_default())
        .await.map_err(|error| error.to_dto())
}
