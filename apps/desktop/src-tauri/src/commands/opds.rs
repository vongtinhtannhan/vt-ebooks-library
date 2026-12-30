use std::path::PathBuf;
use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::RemoteCatalog;
use opds_core::OpdsFeed;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use storage_sqlite::repositories::{CatalogRepository, SourceRepository};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
pub struct AddCatalogInput {
    pub title: String,
    pub base_url: String,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DownloadStatus {
    pub id: Uuid,
    pub state: String,
    pub bytes_done: i64,
    pub total_bytes: Option<i64>,
}

#[tauri::command]
pub async fn catalog_list(state: State<'_, AppState>) -> Result<Vec<RemoteCatalog>, AppErrorDto> {
    CatalogRepository::list(&state.db)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn catalog_add(
    state: State<'_, AppState>,
    input: AddCatalogInput,
) -> Result<RemoteCatalog, AppErrorDto> {
    let feed = state
        .opds
        .fetch_feed(
            &input.base_url,
            input.username.as_deref(),
            input.password.as_deref(),
            Some(&input.base_url),
        )
        .await
        .map_err(|e| e.to_dto())?;

    CatalogRepository::create(
        &state.db,
        &input.title,
        &input.base_url,
        &feed.opds_version,
        None,
    )
    .await
    .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn catalog_fetch(
    state: State<'_, AppState>,
    url: String,
    username: Option<String>,
    password: Option<String>,
    auth_origin: Option<String>,
) -> Result<OpdsFeed, AppErrorDto> {
    state
        .opds
        .fetch_feed(&url, username.as_deref(), password.as_deref(), auth_origin.as_deref())
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn catalog_remove(
    state: State<'_, AppState>,
    catalog_id: Option<Uuid>,
    catalogId: Option<Uuid>,
) -> Result<(), AppErrorDto> {
    let id = catalog_id.or(catalogId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing catalog_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    CatalogRepository::remove(&state.db, id)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn download_start(
    state: State<'_, AppState>,
    url: String,
    filename: String,
    destination_source_id: Uuid,
    mime_type: Option<String>,
    username: Option<String>,
    password: Option<String>,
    auth_origin: Option<String>,
) -> Result<String, AppErrorDto> {
    let parsed_url = reqwest::Url::parse(&url).map_err(|e| AppError::Validation(format!("Invalid acquisition URL: {e}")).to_dto())?;
    if !matches!(parsed_url.scheme(), "http" | "https") || !parsed_url.username().is_empty() || parsed_url.password().is_some() {
        return Err(AppError::Security("Acquisition URL must be HTTP(S) without embedded credentials".into()).to_dto());
    }
    let credentials = match (username, password) {
        (Some(user), Some(pass)) if !user.is_empty() => {
            let origin = auth_origin.as_deref().and_then(|u| reqwest::Url::parse(u).ok())
                .ok_or_else(|| AppError::Security("Credential origin is invalid".into()).to_dto())?;
            if parsed_url.origin() != origin.origin() || parsed_url.scheme() != "https" {
                return Err(AppError::Security("Download credentials are limited to the configured HTTPS origin".into()).to_dto());
            }
            Some((user, pass))
        }
        _ => None,
    };
    let mime = mime_type.as_deref().unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    let ext = match mime.as_str() {
        "application/pdf" => "pdf",
        "application/epub+zip" | "application/epub" => "epub",
        "application/vnd.comicbook+zip" | "application/x-cbz" => "cbz",
        "application/x-fictionbook+xml" | "application/fb2+xml" => "fb2",
        _ => std::path::Path::new(&filename).extension().and_then(|e| e.to_str())
            .filter(|e| matches!(e.to_ascii_lowercase().as_str(), "epub" | "pdf" | "cbz" | "fb2")).unwrap_or("")
    };
    if ext.is_empty() { return Err(AppError::Validation("Only EPUB, PDF, CBZ and FB2 acquisition links are supported".into()).to_dto()); }
    let supplied_stem = std::path::Path::new(&filename).file_stem().and_then(|s| s.to_str()).unwrap_or("book");
    let filename = format!("{supplied_stem}.{ext}");
    let source = SourceRepository::get_by_id(&state.db, destination_source_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound(format!("Source {} not found", destination_source_id)).to_dto())?;

    validate_download_filename(&filename).map_err(|e| e.to_dto())?;
    let root = PathBuf::from(&source.root_path);
    if !root.exists() || !root.is_dir() {
        return Err(AppError::Validation("Download destination source is unavailable".into()).to_dto());
    }
    let path = PathBuf::from(&filename);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("book");
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("epub");
    let mut dest_path = root.join(&filename);
    if dest_path.exists() {
        dest_path = root.join(format!("{stem}-{}.{}", Uuid::new_v4(), extension));
    }
    let canonical_root = root.canonicalize().map_err(|e| AppError::Storage(e.to_string()).to_dto())?;
    let canonical_parent = dest_path.parent().unwrap_or(&root).canonicalize().map_err(|e| AppError::Storage(e.to_string()).to_dto())?;
    if !canonical_parent.starts_with(&canonical_root) {
        return Err(AppError::Security("Download path escapes the selected source".into()).to_dto());
    }
    let job_id = Uuid::new_v4();
    let safe_url = reqwest::Url::parse(&url).map(|mut parsed| {
        parsed.set_query(None);
        parsed.set_fragment(None);
        parsed.to_string()
    }).unwrap_or_default();

    sqlx::query("INSERT INTO download_jobs (id, url, destination_source_id, state) VALUES (?, ?, ?, 'queued')")
        .bind(job_id.to_string())
        .bind(&safe_url)
        .bind(destination_source_id.to_string())
        .execute(&state.db)
        .await
        .map_err(|e| AppError::Storage(format!("Could not create download job: {e}")).to_dto())?;

    let dl = state.download.clone();
    let library = state.library.clone();
    let db = state.db.clone();
    let imported_relative = dest_path.file_name().and_then(|n| n.to_str()).unwrap_or(&filename).to_string();
    let cancelled = state.download.register(job_id);

    tokio::spawn(async move {
        match dl.start_download(job_id, url, dest_path, cancelled, credentials, None).await {
            Ok(_) => match library.start_scan(destination_source_id).await {
                Ok(import_job) => loop {
                    match library.get_job(import_job.id).await {
                        Ok(Some(job)) if matches!(job.state, book_domain::models::JobState::Completed | book_domain::models::JobState::Failed | book_domain::models::JobState::Cancelled) => {
                            let imported: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM book_files WHERE source_id = ? AND relative_path = ? AND status = 'available'")
                                .bind(destination_source_id.to_string()).bind(&imported_relative).fetch_one(&db).await.unwrap_or(0);
                            let state = if imported > 0 { "completed" } else { "failed" };
                            let _ = sqlx::query("UPDATE download_jobs SET state = ?, updated_at = ? WHERE id = ?").bind(state).bind(chrono::Utc::now().to_rfc3339()).bind(job_id.to_string()).execute(&db).await;
                            break;
                        }
                        Ok(_) => tokio::time::sleep(std::time::Duration::from_millis(750)).await,
                        Err(e) => { tracing::error!("Could not observe catalog import after download: {e}"); break; }
                    }
                },
                Err(e) => {
                    tracing::error!("Downloaded file could not be imported: {e}");
                    let _ = sqlx::query("UPDATE download_jobs SET state = 'failed', updated_at = ? WHERE id = ?").bind(chrono::Utc::now().to_rfc3339()).bind(job_id.to_string()).execute(&db).await;
                }
            },
            Err(e) => tracing::error!("Download job failed: {e}"),
        }
    });

    Ok(job_id.to_string())
}

#[tauri::command]
pub async fn download_get(state: State<'_, AppState>, job_id: Uuid) -> Result<Option<DownloadStatus>, AppErrorDto> {
    let row = sqlx::query("SELECT id, state, bytes_done, total_bytes FROM download_jobs WHERE id = ?")
        .bind(job_id.to_string()).fetch_optional(&state.db).await
        .map_err(|e| AppError::Storage(format!("Could not read download status: {e}")).to_dto())?;
    row.map(|row| Ok(DownloadStatus {
        id: Uuid::parse_str(row.get::<String, _>("id").as_str()).map_err(|e| AppError::Storage(e.to_string()).to_dto())?,
        state: row.get("state"),
        bytes_done: row.get("bytes_done"),
        total_bytes: row.get("total_bytes"),
    })).transpose()
}

fn validate_download_filename(filename: &str) -> Result<(), AppError> {
    let path = std::path::Path::new(filename);
    let name = path.file_name().and_then(|n| n.to_str()).ok_or_else(|| AppError::Validation("Invalid download filename".into()))?;
    if name != filename || name.is_empty() || name.len() > 180 || name == "." || name == ".."
        || name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        return Err(AppError::Security("Download filename must be a safe basename".into()));
    }
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").trim_end_matches(|c| c == ' ' || c == '.');
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];
    if reserved.iter().any(|r| stem.eq_ignore_ascii_case(r)) {
        return Err(AppError::Validation("Filename is reserved by Windows".into()));
    }
    Ok(())
}
