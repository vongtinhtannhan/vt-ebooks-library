use storage_sqlite::repositories::{BookRepository, ListQuery};
use book_domain::errors::AppErrorDto;
use book_domain::models::{BookWithDetails, LibraryStats, UpdateBookInput};
use tauri::State;
use uuid::Uuid;
use crate::state::AppState;

#[tauri::command]
pub async fn library_list_books(
    state: State<'_, AppState>,
    limit: Option<i64>,
    offset: Option<i64>,
    search: Option<String>,
    sort_by: Option<String>,
    format: Option<String>,
    reading_status: Option<String>,
    favorite: Option<bool>,
    trashed: Option<bool>,
    collection: Option<String>,
    tag: Option<String>,
    series: Option<String>,
) -> Result<Vec<BookWithDetails>, AppErrorDto> {
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    BookRepository::query_books(&state.db, ListQuery {
            limit,
            offset,
            search: search.as_deref(),
            sort: sort_by.as_deref(),
            format: format.as_deref(),
            status: reading_status.as_deref(),
            favorite: favorite.unwrap_or(false),
            trashed: trashed.unwrap_or(false),
            collection: collection.as_deref(),
            tag: tag.as_deref(),
            series: series.as_deref(),
        })
        .await
        .map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn library_get_stats(state: State<'_, AppState>) -> Result<LibraryStats, AppErrorDto> {
    state.library.get_stats().await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn library_get_book(
    state: State<'_, AppState>,
    book_id: Option<Uuid>,
    bookId: Option<Uuid>,
) -> Result<Option<BookWithDetails>, AppErrorDto> {
    let id = book_id.or(bookId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    state.library.get_book(id).await.map_err(|e| e.to_dto())
}

#[tauri::command]
pub async fn library_update_book(
    state: State<'_, AppState>,
    book_id: Option<Uuid>,
    bookId: Option<Uuid>,
    patch: UpdateBookInput,
) -> Result<BookWithDetails, AppErrorDto> {
    let id = book_id.or(bookId).ok_or_else(|| AppErrorDto {
        code: "VALIDATION".into(),
        message: "Missing book_id".into(),
        details: None,
        retryable: Some(false),
    })?;
    state.library.update_book(id, patch).await.map_err(|e| e.to_dto())
}
