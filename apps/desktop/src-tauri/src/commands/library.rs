use book_domain::errors::AppErrorDto;
use book_domain::models::{BookWithDetails, UpdateBookInput};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[tauri::command]
pub async fn library_list_books(
    state: State<'_, AppState>,
    limit: Option<i64>,
    offset: Option<i64>,
    search: Option<String>,
) -> Result<Vec<BookWithDetails>, AppErrorDto> {
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    state
        .library
        .list_books(limit, offset, search.as_deref())
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn library_get_book(
    state: State<'_, AppState>,
    book_id: Uuid,
) -> Result<Option<BookWithDetails>, AppErrorDto> {
    state.library.get_book(book_id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn library_update_book(
    state: State<'_, AppState>,
    book_id: Uuid,
    patch: UpdateBookInput,
) -> Result<BookWithDetails, AppErrorDto> {
    state.library.update_book(book_id, patch).await.map_err(|e| e.to_dto())
}
