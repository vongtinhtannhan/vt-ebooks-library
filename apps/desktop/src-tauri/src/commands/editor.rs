use std::path::PathBuf;
use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::EpubEditSession;
use epub_editor_core::{EpubResource, EpubValidationIssue};
use storage_sources::SourceStorage;
use storage_sqlite::repositories::{FileRepository, SourceRepository};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[tauri::command]
pub async fn epub_editor_open(
    state: State<'_, AppState>,
    book_file_id: Uuid,
) -> Result<EpubEditSession, AppErrorDto> {
    let file = FileRepository::get_by_id(&state.db, book_file_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("File not found".into()).to_dto())?;

    let source = SourceRepository::get_by_id(&state.db, file.source_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("Source not found".into()).to_dto())?;

    let full_path = SourceStorage::resolve_safe_path(&source.root_path, &file.relative_path)
        .map_err(|e| e.to_dto())?;

    state
        .editor
        .open_session(book_file_id, &full_path)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub fn epub_editor_list_resources(
    state: State<'_, AppState>,
    working_dir: String,
) -> Result<Vec<EpubResource>, AppErrorDto> {
    state.editor.list_resources(&working_dir).map_err(|e| e.to_dto())
}

#[tauri::command]
pub fn epub_editor_read_resource(
    state: State<'_, AppState>,
    working_dir: String,
    relative_path: String,
) -> Result<String, AppErrorDto> {
    state
        .editor
        .read_resource_text(&working_dir, &relative_path)
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub fn epub_editor_save_resource(
    state: State<'_, AppState>,
    working_dir: String,
    relative_path: String,
    content: String,
) -> Result<(), AppErrorDto> {
    state
        .editor
        .save_resource_text(&working_dir, &relative_path, &content)
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub fn epub_editor_validate(
    state: State<'_, AppState>,
    working_dir: String,
) -> Result<Vec<EpubValidationIssue>, AppErrorDto> {
    state.editor.validate_session(&working_dir).map_err(|e| e.to_dto())
}

#[tauri::command]
pub fn epub_editor_export(
    state: State<'_, AppState>,
    working_dir: String,
    target_path: String,
    overwrite: bool,
) -> Result<String, AppErrorDto> {
    let dest = PathBuf::from(&target_path);
    state
        .editor
        .export_epub(&working_dir, &dest, overwrite)
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn epub_editor_close(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<(), AppErrorDto> {
    state.editor.close_session(session_id).await.map_err(|e| e.to_dto())
}
