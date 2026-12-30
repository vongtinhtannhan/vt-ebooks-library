use crate::state::AppState;
use book_domain::errors::AppErrorDto;
use storage_sqlite::SearchRepository;
use tauri::State;
use uuid::Uuid;

#[tauri::command]
pub async fn content_pending(
    state: State<'_, AppState>,
    after: String,
) -> Result<Vec<(String, String, String, i64)>, AppErrorDto> {
    SearchRepository::pending_content(&state.db, &after)
        .await
        .map_err(|error| error.to_dto())
}

#[tauri::command]
pub async fn content_replace(
    state: State<'_, AppState>,
    file_id: Uuid,
    version: String,
    chunks: Vec<(Option<u32>, u32, String)>,
) -> Result<bool, AppErrorDto> {
    SearchRepository::replace_content(&state.db, &file_id.to_string(), &version, &chunks)
        .await
        .map_err(|error| error.to_dto())
}

#[tauri::command]
pub async fn content_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<(String, String, String, String, Option<u32>, u32, String)>, AppErrorDto> {
    SearchRepository::search_content(&state.db, &query)
        .await
        .map_err(|error| error.to_dto())
}
