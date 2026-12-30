use book_domain::errors::{AppError, AppErrorDto};
use book_domain::models::{AnnotationOverview, BookWithDetails, Collection};
use storage_sqlite::repositories::{BookRepository, CurationRepository};
use storage_sources::SourceStorage;
use tauri::State;
use uuid::Uuid;

use crate::state::AppState;

type Command<T> = Result<T, AppErrorDto>;

fn dto(error: AppError) -> AppErrorDto {
    error.to_dto()
}

#[tauri::command]
pub async fn books_set_trashed(state: State<'_, AppState>, ids: Vec<Uuid>, trashed: bool) -> Command<()> {
    CurationRepository::set_trashed(&state.db, &ids, trashed).await.map_err(dto)
}

/// Moves the files of trashed books to the Recycle Bin and forgets those books.
/// Returns how many books could not be removed.
#[tauri::command]
pub async fn books_delete_files(state: State<'_, AppState>, ids: Vec<Uuid>) -> Command<usize> {
    let mut failed = std::collections::HashSet::new();
    for (book, root, relative) in CurationRepository::trashed_files(&state.db, &ids).await.map_err(dto)? {
        // An unplugged drive must not be mistaken for deleted files.
        let removed = std::path::Path::new(&root).canonicalize().is_ok_and(|root| {
            match SourceStorage::resolve_safe_path(&root, &relative) {
                Ok(path) if path.is_file() => extras_core::import::recycle(&path).is_ok(),
                _ => !root.join(&relative).exists(),
            }
        });
        if !removed {
            failed.insert(book);
        }
    }
    let done: Vec<Uuid> = ids.into_iter().filter(|id| !failed.contains(id)).collect();
    CurationRepository::purge(&state.db, &done).await.map_err(dto)?;
    Ok(failed.len())
}

#[tauri::command]
pub async fn books_set_read_state(state: State<'_, AppState>, ids: Vec<Uuid>, read_state: Option<String>) -> Command<()> {
    CurationRepository::set_read_state(&state.db, &ids, read_state.as_deref()).await.map_err(dto)
}

#[tauri::command]
pub async fn books_set_favorite(state: State<'_, AppState>, ids: Vec<Uuid>, favorite: bool) -> Command<()> {
    CurationRepository::set_favorite(&state.db, &ids, favorite).await.map_err(dto)
}

#[tauri::command]
pub async fn book_set_rating(state: State<'_, AppState>, book_id: Uuid, rating: u8) -> Command<()> {
    CurationRepository::set_rating(&state.db, book_id, rating).await.map_err(dto)
}

#[tauri::command]
pub async fn books_add_tags(state: State<'_, AppState>, ids: Vec<Uuid>, tags: Vec<String>) -> Command<()> {
    CurationRepository::add_tags(&state.db, &ids, &tags).await.map_err(dto)
}

#[tauri::command]
pub async fn tags_list(state: State<'_, AppState>) -> Command<Vec<String>> {
    CurationRepository::list_tags(&state.db).await.map_err(dto)
}

#[tauri::command]
pub async fn collections_list(state: State<'_, AppState>) -> Command<Vec<Collection>> {
    CurationRepository::list_collections(&state.db).await.map_err(dto)
}

#[tauri::command]
pub async fn collection_create(state: State<'_, AppState>, name: String) -> Command<Uuid> {
    CurationRepository::create_collection(&state.db, &name).await.map_err(dto)
}

#[tauri::command]
pub async fn collection_delete(state: State<'_, AppState>, collection_id: Uuid) -> Command<()> {
    CurationRepository::delete_collection(&state.db, collection_id).await.map_err(dto)
}

#[tauri::command]
pub async fn collection_set_books(state: State<'_, AppState>, collection_id: Uuid, ids: Vec<Uuid>, member: bool) -> Command<()> {
    CurationRepository::set_in_collection(&state.db, collection_id, &ids, member).await.map_err(dto)
}

#[tauri::command]
pub async fn duplicates_find(state: State<'_, AppState>) -> Command<Vec<Vec<BookWithDetails>>> {
    let mut groups = Vec::new();
    for ids in CurationRepository::find_duplicates(&state.db).await.map_err(dto)?.into_iter().take(100) {
        let mut books = Vec::new();
        for id in ids {
            books.extend(BookRepository::get_book(&state.db, id).await.map_err(dto)?);
        }
        groups.push(books);
    }
    Ok(groups)
}

#[tauri::command]
pub async fn books_merge(state: State<'_, AppState>, target: Uuid, others: Vec<Uuid>) -> Command<()> {
    CurationRepository::merge(&state.db, target, &others).await.map_err(dto)?;
    BookRepository::refresh_search(&state.db, target).await.map_err(dto)
}

#[tauri::command]
pub async fn book_split(state: State<'_, AppState>, file_id: Uuid) -> Command<Uuid> {
    CurationRepository::split(&state.db, file_id).await.map_err(dto)
}

#[tauri::command]
pub async fn annotations_all(state: State<'_, AppState>) -> Command<Vec<AnnotationOverview>> {
    CurationRepository::all_annotations(&state.db).await.map_err(dto)
}

#[tauri::command]
pub async fn reading_time_add(state: State<'_, AppState>, book_id: Uuid, day: String, seconds: i64) -> Command<()> {
    CurationRepository::add_reading_time(&state.db, book_id, &day, seconds).await.map_err(dto)
}

#[tauri::command]
pub async fn reading_days(state: State<'_, AppState>, since: String) -> Command<Vec<(String, i64)>> {
    CurationRepository::reading_days(&state.db, &since).await.map_err(dto)
}
