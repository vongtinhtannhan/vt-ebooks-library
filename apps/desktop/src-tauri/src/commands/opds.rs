use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::RemoteCatalog;
use opds_core::OpdsFeed;
use serde::{Deserialize, Serialize};
use storage_sqlite::repositories::{CatalogRepository, SourceRepository};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[derive(Debug, Serialize, Deserialize)]
pub struct AddCatalogInput {
    pub title: String,
    pub base_url: String,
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
        .fetch_feed(&input.base_url)
        .await
        .map_err(|e| e.to_dto())?;

    CatalogRepository::create(&state.db, &input.title, &input.base_url, &feed.opds_version)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn catalog_fetch(
    state: State<'_, AppState>,
    url: String,
) -> Result<OpdsFeed, AppErrorDto> {
    state.opds.fetch_feed(&url).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn catalog_remove(
    state: State<'_, AppState>,
    catalog_id: Uuid,
) -> Result<(), AppErrorDto> {
    CatalogRepository::remove(&state.db, catalog_id)
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn download_start(
    state: State<'_, AppState>,
    url: String,
    filename: String,
    destination_source_id: Uuid,
) -> Result<String, AppErrorDto> {
    let source = SourceRepository::get_by_id(&state.db, destination_source_id)
        .await
        .map_err(|e| e.to_dto())?
        .ok_or_else(|| AppError::NotFound(format!("Source {} not found", destination_source_id)).to_dto())?;

    let dest_path = PathBuf::from(&source.root_path).join(&filename);
    let job_id = Uuid::new_v4();

    let dl = state.download.clone();
    let cancelled = Arc::new(AtomicBool::new(false));

    tokio::spawn(async move {
        let _ = dl.start_download(job_id, url, dest_path, cancelled, None).await;
    });

    Ok(format!("Download started for {}", filename))
}
