use std::fs;
use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::{
    Annotation, BookFile, ReaderLocation, ReadingProgress, SaveProgressInput, UpsertAnnotationInput,
};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct SaveExternalProgressInput {
    pub file_path: String,
    pub location: ReaderLocation,
    pub percent: f64,
}

#[derive(Debug, Serialize)]
pub struct ExternalProgress {
    pub location_kind: String,
    pub locator_json: String,
    pub percent: f64,
    pub last_read_at: String,
}

#[derive(Debug, Deserialize)]
pub struct UpsertExternalAnnotationInput {
    pub id: Option<Uuid>,
    pub file_path: String,
    pub location: ReaderLocation,
    pub annotation_kind: Option<String>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExternalAnnotation {
    pub id: Uuid,
    pub book_file_id: Uuid,
    pub locator_json: String,
    pub annotation_kind: Option<String>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn verified_external_path(file_path: Option<String>) -> Result<std::path::PathBuf, AppErrorDto> {
    let path_str = file_path.ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing file_path".into(),
        details: None,
        retryable: Some(false),
    })?;
    let requested = std::path::Path::new(&path_str)
        .canonicalize()
        .map_err(|e| AppError::Storage(format!("Selected file is unavailable: {e}")).to_dto())?;
    let launched = crate::commands::app::cli_file_path()
        .and_then(|p| std::path::Path::new(&p).canonicalize().ok());
    if launched.as_ref() != Some(&requested) {
        return Err(AppError::Security("External files can only be accessed when explicitly opened by the application".into()).to_dto());
    }
    Ok(requested)
}

fn location_kind(location: &ReaderLocation) -> &'static str {
    match location {
        ReaderLocation::EpubCfi { .. } => "epub_cfi",
        ReaderLocation::PdfPage { .. } => "pdf_page",
        ReaderLocation::TextOffset { .. } => "text_offset",
        ReaderLocation::ComicPage { .. } => "comic_page",
    }
}

fn external_path_string(path: &std::path::Path) -> String {
    path.to_string_lossy().into_owned()
}

fn map_external_annotation(row: &sqlx::sqlite::SqliteRow) -> Result<ExternalAnnotation, AppErrorDto> {
    let id: String = row.try_get("id").map_err(|e| AppError::Storage(e.to_string()).to_dto())?;
    Ok(ExternalAnnotation {
        id: Uuid::parse_str(&id).map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        book_file_id: Uuid::nil(),
        locator_json: row.try_get("locator_json").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        annotation_kind: row.try_get("annotation_kind").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        quote: row.try_get("quote").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        note: row.try_get("note").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        color: row.try_get("color").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        created_at: row.try_get("created_at").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        updated_at: row.try_get("updated_at").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
    })
}

#[derive(Debug, Serialize)]
pub struct ReaderPrepareResult {
    pub file: BookFile,
    pub absolute_path: String,
}

#[tauri::command]
pub async fn reader_prepare(
    state: State<'_, AppState>,
    book_file_id: Option<Uuid>,
    bookFileId: Option<Uuid>,
) -> Result<ReaderPrepareResult, AppErrorDto> {
    let id = book_file_id.or(bookFileId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_file_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    let (file, path) = state
        .reading
        .prepare(id)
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
    book_file_id: Option<Uuid>,
    bookFileId: Option<Uuid>,
) -> Result<tauri::ipc::Response, AppErrorDto> {
    let id = book_file_id.or(bookFileId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_file_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    let (_file, path) = state
        .reading
        .prepare(id)
        .await
        .map_err(|e| e.to_dto())?;

    let metadata = fs::metadata(&path).map_err(|e| AppError::Storage(format!("Could not inspect book file: {e}")).to_dto())?;
    if metadata.len() > 512 * 1024 * 1024 {
        return Err(AppError::Validation("Book file exceeds the 512 MiB reader limit".into()).to_dto());
    }

    tokio::fs::read(&path).await
        .map(tauri::ipc::Response::new)
        .map_err(|e| AppError::Storage(format!("Failed to read file from disk: {}", e)).to_dto())
}

#[tauri::command]
pub async fn reader_read_external_file_binary(
    state: State<'_, AppState>,
    file_path: Option<String>,
    filePath: Option<String>,
) -> Result<tauri::ipc::Response, AppErrorDto> {
    let requested = verified_external_path(file_path.or(filePath))?;
    let meta = fs::metadata(&requested).map_err(|e| AppError::Storage(e.to_string()).to_dto())?;
    if meta.len() > 256 * 1024 * 1024 {
        return Err(AppError::Validation("External ebook exceeds the 256 MiB reader limit".into()).to_dto());
    }
    let _ = state;
    tokio::fs::read(&requested).await
        .map(tauri::ipc::Response::new)
        .map_err(|e| AppError::Storage(format!("Failed to read external file: {}", e)).to_dto())
}

#[tauri::command]
pub async fn reader_get_external_progress(
    state: State<'_, AppState>,
    file_path: Option<String>,
    filePath: Option<String>,
) -> Result<Option<ExternalProgress>, AppErrorDto> {
    let path = verified_external_path(file_path.or(filePath))?;
    let path = external_path_string(&path);
    let row = sqlx::query(
        "SELECT location_kind, locator_json, percent, last_read_at FROM external_reading_progress WHERE file_path = ?",
    )
    .bind(path)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| AppError::Storage(format!("Could not load external reading progress: {e}")).to_dto())?;

    row.map(|row| {
        Ok(ExternalProgress {
            location_kind: row.try_get("location_kind").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
            locator_json: row.try_get("locator_json").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
            percent: row.try_get("percent").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
            last_read_at: row.try_get("last_read_at").map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        })
    }).transpose()
}

#[tauri::command]
pub async fn reader_save_external_progress(
    state: State<'_, AppState>,
    input: SaveExternalProgressInput,
) -> Result<ExternalProgress, AppErrorDto> {
    let path = external_path_string(&verified_external_path(Some(input.file_path))?);
    let locator_json = serde_json::to_string(&input.location)
        .map_err(|e| AppError::Storage(format!("Could not encode external reading position: {e}")).to_dto())?;
    let kind = location_kind(&input.location);
    let percent = if input.percent.is_finite() { input.percent.clamp(0.0, 100.0) } else { 0.0 };
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO external_reading_progress (file_path, location_kind, locator_json, percent, last_read_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(file_path) DO UPDATE SET location_kind = excluded.location_kind, locator_json = excluded.locator_json, percent = excluded.percent, last_read_at = excluded.last_read_at",
    )
    .bind(&path).bind(kind).bind(&locator_json).bind(percent).bind(&now)
    .execute(&state.db)
    .await
    .map_err(|e| AppError::Storage(format!("Could not save external reading progress: {e}")).to_dto())?;

    Ok(ExternalProgress { location_kind: kind.into(), locator_json, percent, last_read_at: now })
}

#[tauri::command]
pub async fn reader_list_external_annotations(
    state: State<'_, AppState>,
    file_path: Option<String>,
    filePath: Option<String>,
) -> Result<Vec<ExternalAnnotation>, AppErrorDto> {
    let path = external_path_string(&verified_external_path(file_path.or(filePath))?);
    let rows = sqlx::query(
        "SELECT id, locator_json, annotation_kind, quote, note, color, created_at, updated_at FROM external_annotations WHERE file_path = ? ORDER BY created_at, id",
    )
    .bind(path)
    .fetch_all(&state.db)
    .await
    .map_err(|e| AppError::Storage(format!("Could not load external annotations: {e}")).to_dto())?;
    rows.iter().map(map_external_annotation).collect()
}

#[tauri::command]
pub async fn reader_upsert_external_annotation(
    state: State<'_, AppState>,
    input: UpsertExternalAnnotationInput,
) -> Result<ExternalAnnotation, AppErrorDto> {
    let path = external_path_string(&verified_external_path(Some(input.file_path))?);
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let locator_json = serde_json::to_string(&input.location)
        .map_err(|e| AppError::Storage(format!("Could not encode external annotation location: {e}")).to_dto())?;
    let now = chrono::Utc::now().to_rfc3339();
    let row = sqlx::query(
        "INSERT INTO external_annotations (id, file_path, locator_json, annotation_kind, quote, note, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET locator_json = excluded.locator_json, annotation_kind = COALESCE(excluded.annotation_kind, external_annotations.annotation_kind), quote = excluded.quote, note = excluded.note, color = excluded.color, updated_at = excluded.updated_at WHERE external_annotations.file_path = excluded.file_path RETURNING id, locator_json, annotation_kind, quote, note, color, created_at, updated_at",
    )
    .bind(id.to_string()).bind(path).bind(locator_json).bind(input.annotation_kind).bind(input.quote).bind(input.note).bind(input.color).bind(&now).bind(&now)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| AppError::Storage(format!("Could not save external annotation: {e}")).to_dto())?
    .ok_or_else(|| AppError::Validation("Annotation does not belong to this file".into()).to_dto())?;
    map_external_annotation(&row)
}

#[tauri::command]
pub async fn reader_delete_external_annotation(
    state: State<'_, AppState>,
    file_path: String,
    id: Uuid,
) -> Result<(), AppErrorDto> {
    let path = external_path_string(&verified_external_path(Some(file_path))?);
    sqlx::query("DELETE FROM external_annotations WHERE file_path = ? AND id = ?")
        .bind(path)
        .bind(id.to_string())
        .execute(&state.db)
        .await
        .map_err(|e| AppError::Storage(format!("Could not delete external annotation: {e}")).to_dto())?;
    Ok(())
}

/// Text content of DOCX, ODT, RTF, Markdown, HTML, CHM and FB2 books.
#[tauri::command]
pub async fn reader_read_document(
    state: State<'_, AppState>,
    file_id: Option<Uuid>,
    file_path: Option<String>,
) -> Result<tauri::ipc::Response, AppErrorDto> {
    let path = if let Some(id) = file_id {
        state.reading.prepare(id).await.map_err(|error| error.to_dto())?.1
    } else {
        verified_external_path(file_path)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        reading_core::documents::read(&path).map(tauri::ipc::Response::new).map_err(|error| error.to_dto())
    }).await.map_err(|error| AppError::Internal(error.to_string()).to_dto())?
}

#[tauri::command]
pub async fn reader_read_cover(state: State<'_, AppState>, cover_id: Uuid) -> Result<Vec<u8>, AppErrorDto> {
    let cover_path: Option<String> = sqlx::query_scalar("SELECT file_path_or_cache_key FROM book_covers WHERE id = ?")
        .bind(cover_id.to_string())
        .fetch_optional(&state.db)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to find cover: {e}")).to_dto())?;
    let cover_path = cover_path.ok_or_else(|| AppError::NotFound("Cover not found".into()).to_dto())?;
    let root = state.covers_dir.canonicalize().map_err(|e| AppError::Storage(format!("Cover cache is unavailable: {e}")).to_dto())?;
    let path = std::path::Path::new(&cover_path).canonicalize().map_err(|e| AppError::Storage(format!("Cover file is unavailable: {e}")).to_dto())?;
    if !path.starts_with(root) {
        return Err(AppError::Security("Cover path is outside the application cover cache".into()).to_dto());
    }
    if fs::metadata(&path).map(|m| m.len() > 16 * 1024 * 1024).unwrap_or(true) {
        return Err(AppError::Validation("Cover image exceeds the 16 MiB limit".into()).to_dto());
    }
    fs::read(&path).map_err(|e| {
        AppError::Storage(format!("Failed to read cover image: {}", e)).to_dto()
    })
}

#[tauri::command]
pub async fn reader_get_progress(
    state: State<'_, AppState>,
    book_file_id: Option<Uuid>,
    bookFileId: Option<Uuid>,
) -> Result<Option<ReadingProgress>, AppErrorDto> {
    let id = book_file_id.or(bookFileId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_file_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    state
        .reading
        .get_progress(id)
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
    book_file_id: Option<Uuid>,
    bookFileId: Option<Uuid>,
) -> Result<Vec<Annotation>, AppErrorDto> {
    let id = book_file_id.or(bookFileId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_file_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    state
        .reading
        .list_annotations(id)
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

#[tauri::command]
pub async fn reader_delete_annotation(
    state: State<'_, AppState>,
    book_file_id: Uuid,
    id: Uuid,
) -> Result<(), AppErrorDto> {
    state.reading.delete_annotation(book_file_id, id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn reader_comic(
    state: State<'_, AppState>,
    file_id: Option<Uuid>,
    file_path: Option<String>,
    page: Option<usize>,
) -> Result<tauri::ipc::Response, AppErrorDto> {
    let path = if let Some(id) = file_id {
        state.reading.prepare(id).await.map_err(|error| error.to_dto())?.1
    } else {
        verified_external_path(file_path)?
    };
    if !path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ["cbz", "cbr", "cb7", "cbt"].iter().any(|comic| ext.eq_ignore_ascii_case(comic))) {
        return Err(AppError::Validation("Định dạng truyện phải là CBZ, CBR, CB7 hoặc CBT.".into()).to_dto());
    }
    tauri::async_runtime::spawn_blocking(move || {
        match page {
            Some(page) => reading_core::comic::read_page(&path, page),
            None => reading_core::comic::page_count(&path).map(|count| (count as u32).to_le_bytes().to_vec()),
        }.map(tauri::ipc::Response::new).map_err(|error| error.to_dto())
    }).await.map_err(|error| AppError::Internal(error.to_string()).to_dto())?
}
