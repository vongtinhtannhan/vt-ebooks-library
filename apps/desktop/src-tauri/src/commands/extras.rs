use std::path::{Path, PathBuf};
use std::time::Duration;

use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::{CreateSourceInput, ImportJob, JobState};
use extras_core::online::{Definition, MetadataCandidate};
use serde::Serialize;
use sqlx::Row;
use storage_sqlite::repositories::BookRepository;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::state::AppState;

type Command<T> = Result<T, AppErrorDto>;

fn dto(error: AppError) -> AppErrorDto {
    error.to_dto()
}

fn failed(context: &str, error: impl std::fmt::Display) -> AppErrorDto {
    AppError::Internal(format!("{context}: {error}")).to_dto()
}

#[derive(Serialize)]
pub struct ImportResult {
    pub copied: usize,
    pub job: Option<ImportJob>,
    pub folder: String,
}

/// Copies dropped books into "Documents/VT Book Library" and scans that folder.
#[tauri::command]
pub async fn import_books(app: AppHandle, state: State<'_, AppState>, paths: Vec<String>) -> Command<ImportResult> {
    let folder = app.path().document_dir().map_err(|e| failed("No Documents folder", e))?.join("VT Book Library");
    let sources = state.library.list_sources().await.map_err(dto)?;
    // Anything already inside a source is already in the library.
    let roots: Vec<PathBuf> = sources.iter().filter_map(|s| Path::new(&s.root_path).canonicalize().ok()).collect();
    let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from)
        .filter(|path| path.canonicalize().is_ok_and(|p| !roots.iter().any(|root| p.starts_with(root))))
        .collect();
    let destination = folder.clone();
    let copied = tokio::task::spawn_blocking(move || extras_core::import::copy_books(&paths, &destination))
        .await.map_err(|e| failed("Import stopped", e))?.map_err(dto)?;
    let mut job = None;
    if copied > 0 {
        let target = folder.canonicalize().map_err(|e| failed("Import folder is unavailable", e))?;
        let existing = sources.iter().find(|s| Path::new(&s.root_path).canonicalize().is_ok_and(|p| p == target));
        let source_id = match existing {
            Some(source) => source.id,
            None => state.library.add_source(CreateSourceInput {
                name: "Sách đã nhập".into(),
                root_path: folder.to_string_lossy().into_owned(),
                kind: None,
                mode: None,
            }).await.map_err(dto)?.id,
        };
        job = Some(state.library.start_scan(source_id).await.map_err(dto)?);
        refresh_watcher(&app).await;
    }
    Ok(ImportResult { copied, job, folder: folder.to_string_lossy().into_owned() })
}

/// (Re)starts folder watching according to the `auto_scan` setting.
pub async fn refresh_watcher(app: &AppHandle) {
    let state = app.state::<AppState>();
    let enabled = read_setting(&state, "auto_scan").await.as_deref() == Some("true");
    let mut watcher = None;
    if enabled {
        let roots: Vec<(Uuid, PathBuf)> = state.library.list_sources().await.unwrap_or_default()
            .into_iter().map(|s| (s.id, PathBuf::from(s.root_path))).collect();
        let handle = app.clone();
        watcher = extras_core::watch::start(roots, Duration::from_secs(5), move |source_id| {
            let app = handle.clone();
            tauri::async_runtime::spawn(async move {
                let library = app.state::<AppState>().library.clone();
                let Ok(job) = library.start_scan(source_id).await else { return };
                while let Ok(Some(current)) = library.get_job(job.id).await {
                    if matches!(current.state, JobState::Completed | JobState::Failed | JobState::Cancelled) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(750)).await;
                }
                let _ = app.emit("library-changed", ());
            });
        })
        .map_err(|e| tracing::warn!("Folder watching is off: {e}"))
        .ok();
    }
    if let Ok(mut slot) = state.watcher.lock() {
        *slot = watcher;
    };
}

async fn read_setting(state: &AppState, key: &str) -> Option<String> {
    sqlx::query_scalar("SELECT value FROM app_settings WHERE key = ?").bind(key).fetch_optional(&state.db).await.ok().flatten()
}

#[tauri::command]
pub async fn auto_scan_get(state: State<'_, AppState>) -> Command<bool> {
    Ok(read_setting(&state, "auto_scan").await.as_deref() == Some("true"))
}

#[tauri::command]
pub async fn auto_scan_set(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Command<()> {
    sqlx::query("INSERT INTO app_settings (key, value) VALUES ('auto_scan', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(enabled.to_string()).execute(&state.db).await.map_err(|e| failed("Cannot save the setting", e))?;
    refresh_watcher(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn watcher_refresh(app: AppHandle) -> Command<()> {
    refresh_watcher(&app).await;
    Ok(())
}

fn image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("jpg")
    } else if bytes.starts_with(b"\x89PNG") {
        Some("png")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

async fn store_cover(state: &AppState, book_id: Uuid, bytes: Vec<u8>, provenance: &str) -> Command<()> {
    if bytes.len() > 8 * 1024 * 1024 {
        return Err(AppError::Validation("Cover image exceeds the 8 MiB limit".into()).to_dto());
    }
    let extension = image_extension(&bytes)
        .ok_or_else(|| AppError::Validation("The cover must be a JPEG, PNG or WebP image".into()).to_dto())?;
    std::fs::create_dir_all(&state.covers_dir).map_err(|e| failed("Cannot create the cover folder", e))?;
    let path = state.covers_dir.join(format!("{book_id}-{}.{extension}", Uuid::new_v4()));
    std::fs::write(&path, bytes).map_err(|e| failed("Cannot save the cover", e))?;
    BookRepository::upsert_cover(&state.db, book_id, &path.to_string_lossy(), provenance).await.map_err(dto)?;
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverJob {
    book_id: Uuid,
    file_id: Uuid,
    format: String,
}

#[tauri::command]
pub async fn covers_missing(state: State<'_, AppState>) -> Command<Vec<CoverJob>> {
    let missing = storage_sqlite::repositories::CurationRepository::missing_covers(&state.db).await.map_err(dto)?;
    Ok(missing.into_iter().map(|(book_id, file_id, format)| CoverJob { book_id, file_id, format }).collect())
}

/// A cover drawn from the book itself; it never replaces one the user chose.
#[tauri::command]
pub async fn cover_set_generated(state: State<'_, AppState>, book_id: Uuid, bytes: Vec<u8>) -> Command<()> {
    store_cover(&state, book_id, bytes, "extracted").await
}

#[tauri::command]
pub async fn cover_set_file(state: State<'_, AppState>, book_id: Uuid, path: String) -> Command<()> {
    if std::fs::metadata(&path).map(|m| !m.is_file() || m.len() > 8 * 1024 * 1024).unwrap_or(true) {
        return Err(AppError::Validation("Choose an image no larger than 8 MiB".into()).to_dto());
    }
    let bytes = std::fs::read(path).map_err(|e| failed("Cannot read the image", e))?;
    store_cover(&state, book_id, bytes, "user").await
}

fn http() -> Command<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("VT-Book-Library/1.0")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| failed("Cannot start a network request", e))
}

async fn fetch(url: reqwest::Url) -> Command<reqwest::Response> {
    let response = http()?.get(url).send().await.map_err(|e| failed("The online service cannot be reached", e))?;
    if response.content_length().is_some_and(|length| length > 8 * 1024 * 1024) {
        return Err(AppError::Validation("The answer is unexpectedly large".into()).to_dto());
    }
    Ok(response)
}

/// Sends the title and author to Open Library. The interface asks the user first.
#[tauri::command]
pub async fn metadata_search(title: String, author: Option<String>) -> Command<Vec<MetadataCandidate>> {
    let mut url = reqwest::Url::parse("https://openlibrary.org/search.json").map_err(|e| failed("Bad address", e))?;
    url.query_pairs_mut()
        .append_pair("title", &title)
        .append_pair("limit", "10")
        .append_pair("fields", "title,author_name,publisher,first_publish_year,language,subject,cover_i");
    if let Some(author) = author.filter(|a| !a.trim().is_empty()) {
        url.query_pairs_mut().append_pair("author", &author);
    }
    let body = fetch(url).await?.error_for_status().map_err(|e| failed("Open Library refused the request", e))?
        .text().await.map_err(|e| failed("Open Library did not answer", e))?;
    extras_core::online::parse_open_library(&body).map_err(dto)
}

#[tauri::command]
pub async fn cover_set_online(state: State<'_, AppState>, book_id: Uuid, cover_id: i64) -> Command<()> {
    let url = reqwest::Url::parse(&format!("https://covers.openlibrary.org/b/id/{cover_id}-L.jpg")).map_err(|e| failed("Bad address", e))?;
    let bytes = fetch(url).await?.error_for_status().map_err(|e| failed("No cover found", e))?
        .bytes().await.map_err(|e| failed("Cannot download the cover", e))?;
    store_cover(&state, book_id, bytes.to_vec(), "user").await
}

/// Sends one word to Wiktionary. The interface asks the user first.
#[tauri::command]
pub async fn dictionary_lookup(word: String) -> Command<Vec<Definition>> {
    let word = word.trim();
    if word.is_empty() || word.chars().count() > 80 {
        return Err(AppError::Validation("Select a single word or short phrase".into()).to_dto());
    }
    let mut url = reqwest::Url::parse("https://en.wiktionary.org/api/rest_v1/page/definition").map_err(|e| failed("Bad address", e))?;
    url.path_segments_mut().map_err(|_| failed("Bad address", "no path"))?.push(&word.to_lowercase());
    let response = fetch(url).await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(Vec::new());
    }
    let body = response.error_for_status().map_err(|e| failed("Wiktionary refused the request", e))?
        .text().await.map_err(|e| failed("Wiktionary did not answer", e))?;
    extras_core::online::parse_wiktionary(&body).map_err(dto)
}

fn secret_key(key: &str) -> Command<&str> {
    if key == "webdav" || (key.starts_with("opds:") && key.len() < 80) {
        Ok(key)
    } else {
        Err(AppError::Security("Unknown credential".into()).to_dto())
    }
}

#[tauri::command]
pub fn secret_save(key: String, username: String, password: String) -> Command<()> {
    extras_core::secrets::save(secret_key(&key)?, &username, &password).map_err(dto)
}

#[tauri::command]
pub fn secret_load(key: String) -> Command<Option<(String, String)>> {
    extras_core::secrets::load(secret_key(&key)?).map_err(dto)
}

#[tauri::command]
pub fn secret_delete(key: String) -> Command<()> {
    extras_core::secrets::delete(secret_key(&key)?).map_err(dto)
}

#[tauri::command]
pub async fn ocr_image(image: Vec<u8>, language: Option<String>) -> Command<String> {
    tokio::task::spawn_blocking(move || extras_core::ocr::recognize(&image, language.as_deref()))
        .await.map_err(|e| failed("Text recognition stopped", e))?.map_err(dto)
}

#[tauri::command]
pub async fn backups_list(state: State<'_, AppState>) -> Command<Vec<String>> {
    state.backup.list_backups().map_err(dto)
}

#[tauri::command]
pub async fn backup_now(state: State<'_, AppState>) -> Command<()> {
    state.backup.auto_backup(&state.db, 7, Duration::ZERO).await.map_err(dto)?;
    Ok(())
}

#[tauri::command]
pub async fn backup_restore(state: State<'_, AppState>, name: String) -> Command<backup_core::SyncResult> {
    let path = state.backup.backup_path(&name).map_err(dto)?;
    state.backup.restore_from_file(&state.db, &path).await.map_err(dto)
}

#[derive(Serialize)]
pub struct DownloadRow {
    pub id: String,
    pub state: String,
    pub bytes_done: i64,
    pub total_bytes: Option<i64>,
    pub url: String,
    pub destination: String,
}

#[tauri::command]
pub async fn downloads_list(state: State<'_, AppState>) -> Command<Vec<DownloadRow>> {
    let rows = sqlx::query(
        "SELECT j.id, j.state, j.bytes_done, j.total_bytes, j.url, s.name FROM download_jobs j
         JOIN library_sources s ON s.id = j.destination_source_id ORDER BY j.rowid DESC LIMIT 30",
    )
    .fetch_all(&state.db).await.map_err(|e| failed("Cannot read the download list", e))?;
    Ok(rows.into_iter().map(|row| DownloadRow {
        id: row.get("id"),
        state: row.get("state"),
        bytes_done: row.get("bytes_done"),
        total_bytes: row.get("total_bytes"),
        url: row.get("url"),
        destination: row.get("name"),
    }).collect())
}

#[tauri::command]
pub async fn download_cancel(state: State<'_, AppState>, job_id: Uuid) -> Command<bool> {
    Ok(state.download.cancel(job_id))
}

#[tauri::command]
pub async fn conversion_cancel(state: State<'_, AppState>, job_id: Uuid) -> Command<bool> {
    Ok(state.conversion.cancel(job_id))
}

/// Writes an export the user asked for to the path they picked.
#[tauri::command]
pub async fn export_markdown(path: String, content: String) -> Command<()> {
    let path = PathBuf::from(path);
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
        return Err(AppError::Validation("Notes are exported as a .md file".into()).to_dto());
    }
    std::fs::write(path, content).map_err(|e| failed("Cannot write the file", e))
}

/// Jobs cannot survive a restart, and yesterday's state deserves a backup.
pub fn start_up(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        for sql in [
            "UPDATE download_jobs SET state = 'failed' WHERE state IN ('queued','running')",
            "UPDATE conversion_jobs SET status = 'failed' WHERE status IN ('queued','running')",
        ] {
            let _ = sqlx::query(sql).execute(&state.db).await;
        }
        if let Err(e) = state.backup.auto_backup(&state.db, 7, Duration::from_secs(24 * 3600)).await {
            tracing::warn!("Automatic backup failed: {e}");
        }
        refresh_watcher(&app).await;
    });
}
