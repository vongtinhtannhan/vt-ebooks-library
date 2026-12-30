use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::BookFormat;
use conversion_core::CalibreInfo;
use storage_sources::SourceStorage;
use storage_sqlite::repositories::{FileRepository, SourceRepository};
use tauri::State;
use uuid::Uuid;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ConversionJobStatus {
    pub id: String,
    pub status: String,
    pub output_path: Option<String>,
    pub logs: Option<String>,
    pub updated_at: String,
    pub progress: i64,
}
use crate::state::AppState;

#[tauri::command]
pub async fn conversion_detect() -> CalibreInfo {
    conversion_core::ConversionService::detect_calibre().await
}

#[tauri::command]
pub async fn conversion_start(
    state: State<'_, AppState>,
    source_file_id: Uuid,
    target_format: String,
) -> Result<String, AppErrorDto> {
    let allowed = ["epub", "pdf", "mobi", "azw3", "txt", "html", "fb2"];
    let target_format = target_format.trim().trim_start_matches('.').to_ascii_lowercase();
    if !allowed.contains(&target_format.as_str()) {
        return Err(AppError::Validation("Unsupported conversion target format".into()).to_dto());
    }
    let file = FileRepository::get_by_id(&state.db, source_file_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("File not found".into()).to_dto())?;
    if target_format == file.format.as_str() {
        return Err(AppError::Validation("Source and target formats match".into()).to_dto());
    }

    let source = SourceRepository::get_by_id(&state.db, file.source_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("Source not found".into()).to_dto())?;

    let source_root = std::path::PathBuf::from(&source.root_path).canonicalize().map_err(|e| AppError::Storage(format!("Source is unavailable: {e}")).to_dto())?;
    let input_path = SourceStorage::resolve_safe_path(&source_root, &file.relative_path)
        .map_err(|e| e.to_dto())?;

    // Determine output path with new format extension
    let stem = input_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("converted");
    let output_filename = format!("{}.{}", stem, target_format);
    let mut output_path = input_path.parent().unwrap_or(&input_path).join(&output_filename);
    if output_path.exists() {
        output_path = input_path.parent().unwrap_or(&input_path).join(format!("{}-{}.{}", stem, Uuid::new_v4(), target_format));
    }

    let job_id = Uuid::new_v4();
    let conv = state.conversion.clone();
    let db = state.db.clone();
    let book_id = file.book_id;
    let source_id = file.source_id;
    let target_fmt_parsed = BookFormat::from_extension(&target_format);

    sqlx::query("INSERT INTO conversion_jobs (id, source_file_id, target_format, status) VALUES (?, ?, ?, 'queued')")
        .bind(job_id.to_string()).bind(source_file_id.to_string()).bind(&target_format)
        .execute(&state.db).await
        .map_err(|e| AppError::Storage(format!("Could not create conversion job: {e}")).to_dto())?;

    tokio::spawn(async move {
        match conv.convert_ebook(job_id, &input_path, &output_path).await {
            Ok(created_path) => {
                let import_result = if let Ok(meta) = std::fs::metadata(&created_path) {
                    let rel_str = created_path.strip_prefix(&source_root)
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_else(|_| created_path.file_name().unwrap_or_default().to_string_lossy().to_string());
                    FileRepository::upsert(
                        &db,
                        book_id,
                        source_id,
                        &rel_str,
                        target_fmt_parsed,
                        meta.len() as i64,
                        chrono::Utc::now().timestamp(),
                        None,
                        Some("calibre_conversion"),
                    )
                    .await
                } else {
                    Err(book_domain::errors::AppError::Storage("Converted output is missing or inaccessible".into()))
                };
                let (status, log) = match import_result {
                    Ok(_) => ("completed", "Conversion and library import completed".to_string()),
                    Err(error) => {
                        tracing::error!("Could not add converted file to catalog: {error}");
                        ("failed", format!("Conversion output could not be imported: {error}"))
                    }
                };
                let _ = sqlx::query("UPDATE conversion_jobs SET status = ?, logs = COALESCE(logs, '') || ?, updated_at = ? WHERE id = ?")
                    .bind(status).bind(format!("\n{log}"))
                    .bind(chrono::Utc::now().to_rfc3339()).bind(job_id.to_string())
                    .execute(&db).await;
            }
            Err(e) => {
                tracing::error!("Conversion job failed: {}", e);
                let _ = sqlx::query("UPDATE conversion_jobs SET status = 'failed', logs = COALESCE(logs, '') || ?, updated_at = ? WHERE id = ?")
                    .bind(format!("\nConversion failed: {e}"))
                    .bind(chrono::Utc::now().to_rfc3339())
                    .bind(job_id.to_string())
                    .execute(&db)
                    .await;
            }
        }
    });

    Ok(job_id.to_string())
}

#[tauri::command]
pub async fn conversion_get(
    state: State<'_, AppState>,
    job_id: Uuid,
) -> Result<Option<ConversionJobStatus>, AppErrorDto> {
    let row = sqlx::query("SELECT id, status, output_path, logs, updated_at, progress FROM conversion_jobs WHERE id = ?")
        .bind(job_id.to_string())
        .fetch_optional(&state.db)
        .await
        .map_err(|e| AppError::Storage(format!("Could not read conversion job: {e}")).to_dto())?;
    Ok(row.map(|row| ConversionJobStatus {
        id: sqlx::Row::get(&row, "id"),
        status: sqlx::Row::get(&row, "status"),
        output_path: sqlx::Row::get(&row, "output_path"),
        logs: sqlx::Row::get(&row, "logs"),
        updated_at: sqlx::Row::get(&row, "updated_at"),
        progress: sqlx::Row::get(&row, "progress"),
    }))
}
