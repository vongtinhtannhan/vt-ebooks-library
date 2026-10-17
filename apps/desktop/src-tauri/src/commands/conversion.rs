use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::BookFormat;
use conversion_core::CalibreInfo;
use storage_sources::SourceStorage;
use storage_sqlite::repositories::{FileRepository, SourceRepository};
use tauri::State;
use uuid::Uuid;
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
    let file = FileRepository::get_by_id(&state.db, source_file_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("File not found".into()).to_dto())?;

    let source = SourceRepository::get_by_id(&state.db, file.source_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound("Source not found".into()).to_dto())?;

    let input_path = SourceStorage::resolve_safe_path(&source.root_path, &file.relative_path)
        .map_err(|e| e.to_dto())?;

    // Determine output path with new format extension
    let stem = input_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("converted");
    let output_filename = format!("{}.{}", stem, target_format.to_lowercase());
    let output_path = input_path.parent().unwrap_or(&input_path).join(&output_filename);

    let job_id = Uuid::new_v4();
    let conv = state.conversion.clone();
    let db = state.db.clone();
    let book_id = file.book_id;
    let source_id = file.source_id;
    let target_fmt_parsed = BookFormat::from_extension(&target_format);

    tokio::spawn(async move {
        match conv.convert_ebook(job_id, &input_path, &output_path).await {
            Ok(created_path) => {
                if let Ok(meta) = std::fs::metadata(&created_path) {
                    let rel_str = output_filename.clone();
                    let _ = FileRepository::upsert(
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
                    .await;
                }
            }
            Err(e) => {
                tracing::error!("Conversion job failed: {}", e);
            }
        }
    });

    Ok(format!("Conversion to {} queued successfully", target_format.to_uppercase()))
}
