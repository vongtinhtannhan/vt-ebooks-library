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
    source_id: Option<Uuid>,
    sourceId: Option<Uuid>,
) -> Result<LibrarySource, AppErrorDto> {
    let id = source_id.or(sourceId).ok_or_else(|| {
        AppErrorDto {
            code: "VALIDATION".into(),
            message: "Missing source_id".into(),
            details: None,
            retryable: Some(false),
        }
    })?;
    state.library.check_source(id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_update(
    state: State<'_, AppState>,
    source_id: Option<Uuid>,
    sourceId: Option<Uuid>,
    patch: UpdateSourceInput,
) -> Result<LibrarySource, AppErrorDto> {
    let id = source_id.or(sourceId).ok_or_else(|| {
        AppErrorDto {
            code: "VALIDATION".into(),
            message: "Missing source_id".into(),
            details: None,
            retryable: Some(false),
        }
    })?;
    state.library.update_source(id, patch).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn source_remove(
    state: State<'_, AppState>,
    source_id: Option<Uuid>,
    sourceId: Option<Uuid>,
    keep_catalog: Option<bool>,
    keepCatalog: Option<bool>,
) -> Result<(), AppErrorDto> {
    let id = source_id.or(sourceId).ok_or_else(|| {
        AppErrorDto {
            code: "VALIDATION".into(),
            message: "Missing source_id".into(),
            details: None,
            retryable: Some(false),
        }
    })?;
    let keep = keep_catalog.or(keepCatalog).unwrap_or(false);
    state.library.remove_source(id, keep).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn scan_start(
    state: State<'_, AppState>,
    source_id: Option<Uuid>,
    sourceId: Option<Uuid>,
) -> Result<ImportJob, AppErrorDto> {
    let id = source_id.or(sourceId).ok_or_else(|| {
        AppErrorDto {
            code: "VALIDATION".into(),
            message: "Missing source_id".into(),
            details: None,
            retryable: Some(false),
        }
    })?;
    state.library.start_scan(id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn job_get(
    state: State<'_, AppState>,
    job_id: Option<Uuid>,
    jobId: Option<Uuid>,
) -> Result<Option<ImportJob>, AppErrorDto> {
    let id = job_id.or(jobId).ok_or_else(|| {
        AppErrorDto {
            code: "VALIDATION".into(),
            message: "Missing job_id".into(),
            details: None,
            retryable: Some(false),
        }
    })?;
    state.library.get_job(id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn scan_cancel(state: State<'_, AppState>, job_id: Uuid) -> Result<bool, AppErrorDto> {
    state.library.cancel_scan(job_id).map_err(|e| e.to_dto())
}
