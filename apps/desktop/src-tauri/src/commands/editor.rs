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
pub async fn epub_editor_list_resources(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Vec<EpubResource>, AppErrorDto> {
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    state.editor.list_resources(&working_dir).map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn epub_editor_read_resource(
    state: State<'_, AppState>,
    session_id: Uuid,
    relative_path: String,
) -> Result<String, AppErrorDto> {
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    state
        .editor
        .read_resource_text(&working_dir, &relative_path)
        .map_err(|e| e.to_dto())
}

/// Raw bytes of an image inside the editing session, used by the preview.
#[tauri::command]
pub async fn epub_editor_read_binary(
    state: State<'_, AppState>,
    session_id: Uuid,
    relative_path: String,
) -> Result<tauri::ipc::Response, AppErrorDto> {
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    state
        .editor
        .read_resource_bytes(&working_dir, &relative_path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn epub_editor_save_resource(
    state: State<'_, AppState>,
    session_id: Uuid,
    relative_path: String,
    content: String,
) -> Result<(), AppErrorDto> {
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    state
        .editor
        .save_resource_text(&working_dir, &relative_path, &content)
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn epub_editor_validate(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Vec<EpubValidationIssue>, AppErrorDto> {
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    state.editor.validate_session(&working_dir).map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn epub_editor_export(
    state: State<'_, AppState>,
    session_id: Uuid,
    target_path: String,
    overwrite: bool,
) -> Result<String, AppErrorDto> {
    let dest = PathBuf::from(&target_path);
    let working_dir = state.editor.session_working_dir(session_id).await.map_err(|e| e.to_dto())?;
    let edited_file: Option<String> = sqlx::query_scalar("SELECT book_file_id FROM epub_edit_sessions WHERE id = ?")
        .bind(session_id.to_string()).fetch_optional(&state.db).await
        .map_err(|error| AppError::Storage(error.to_string()).to_dto())?;
    let edited_file = edited_file.and_then(|id| Uuid::parse_str(&id).ok());
    let replaced = if let Some(id) = edited_file.filter(|_| overwrite) {
        let original = state.reading.prepare(id).await.ok().map(|(_, path)| path);
        (dest.canonicalize().ok() == original && original.is_some()).then_some(id)
    } else {
        None
    };
    let exported = state
        .editor
        .export_epub(&working_dir, &dest, overwrite)
        .map_err(|e| e.to_dto())?;
    if let Some(id) = replaced {
        if let Err(error) = sqlx::query("UPDATE book_files SET updated_at = ?, hash = NULL WHERE id = ?")
            .bind(chrono::Utc::now().to_rfc3339()).bind(id.to_string()).execute(&state.db).await
        {
            tracing::warn!("Could not invalidate the EPUB content index: {error}");
        }
    }
    Ok(exported.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn epub_editor_close(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<(), AppErrorDto> {
    state.editor.close_session(session_id).await.map_err(|e| e.to_dto())
}
use std::path::PathBuf;
