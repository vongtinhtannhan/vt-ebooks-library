use std::fs;
use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::{
    Annotation, BookFile, ReadingProgress, SaveProgressInput, UpsertAnnotationInput,
};
use serde::Serialize;
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[derive(Debug, Serialize)]
pub struct ReaderPrepareResult {
    pub file: BookFile,
    pub absolute_path: String,
}

#[tauri::command]
pub async fn reader_prepare(
    state: State<'_, AppState>,
    book_file_id: Uuid,
) -> Result<ReaderPrepareResult, AppErrorDto> {
    let (file, path) = state
        .reading
        .prepare(book_file_id)
        .await
        .map_err(|e| e.to_dto())?;

    Ok(ReaderPrepareResult {
        file,
        absolute_path: path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn reader_read_file_binary(
    state: State<'_, AppState>,
    book_file_id: Uuid,
) -> Result<Vec<u8>, AppErrorDto> {
    let (_file, path) = state
        .reading
        .prepare(book_file_id)
        .await
        .map_err(|e| e.to_dto())?;

    fs::read(&path).map_err(|e| {
        AppError::Storage(format!("Failed to read file from disk: {}", e)).to_dto()
    })
}

#[tauri::command]
pub async fn reader_read_cover(cover_path: String) -> Result<Vec<u8>, AppErrorDto> {
    fs::read(&cover_path).map_err(|e| {
        AppError::Storage(format!("Failed to read cover image: {}", e)).to_dto()
    })
}

#[tauri::command]
pub async fn reader_get_progress(
    state: State<'_, AppState>,
    book_file_id: Uuid,
) -> Result<Option<ReadingProgress>, AppErrorDto> {
    state
        .reading
        .get_progress(book_file_id)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn reader_save_progress(
    state: State<'_, AppState>,
    input: SaveProgressInput,
) -> Result<ReadingProgress, AppErrorDto> {
    state
        .reading
        .save_progress(input)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn reader_list_annotations(
    state: State<'_, AppState>,
    book_file_id: Uuid,
) -> Result<Vec<Annotation>, AppErrorDto> {
    state
        .reading
        .list_annotations(book_file_id)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn reader_upsert_annotation(
    state: State<'_, AppState>,
    input: UpsertAnnotationInput,
) -> Result<Annotation, AppErrorDto> {
    state
        .reading
        .upsert_annotation(input)
        .await
        .map_err(|e| e.to_dto())
}
