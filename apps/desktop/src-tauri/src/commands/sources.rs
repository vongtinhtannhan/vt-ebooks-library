use book_domain::errors::AppErrorDto;
use book_domain::models::{CreateSourceInput, ImportJob, LibrarySource, UpdateSourceInput};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[tauri::command]
pub async fn source_list(state: State<'_, AppState>) -> Result<Vec<LibrarySource>, AppErrorDto> {
    state.library.list_sources().await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_add(
    state: State<'_, AppState>,
    input: CreateSourceInput,
) -> Result<LibrarySource, AppErrorDto> {
    state.library.add_source(input).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_check(
    state: State<'_, AppState>,
    source_id: Uuid,
) -> Result<LibrarySource, AppErrorDto> {
    state.library.check_source(source_id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_update(
    state: State<'_, AppState>,
    source_id: Uuid,
    patch: UpdateSourceInput,
) -> Result<LibrarySource, AppErrorDto> {
    state.library.update_source(source_id, patch).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_remove(
    state: State<'_, AppState>,
    source_id: Uuid,
    keep_catalog: bool,
) -> Result<(), AppErrorDto> {
    state.library.remove_source(source_id, keep_catalog).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn scan_start(
    state: State<'_, AppState>,
    source_id: Uuid,
) -> Result<ImportJob, AppErrorDto> {
    state.library.start_scan(source_id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn job_get(
    state: State<'_, AppState>,
    job_id: Uuid,
) -> Result<Option<ImportJob>, AppErrorDto> {
    state.library.get_job(job_id).await.map_err(|e| e.to_dto())
}
