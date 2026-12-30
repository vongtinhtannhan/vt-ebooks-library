use crate::connection::init_in_memory_db;
use crate::repositories::{BookRepository, CurationRepository, ListQuery};
use crate::DbPool;
use uuid::Uuid;

const SOURCE: &str = "00000000-0000-0000-0000-000000000009";

async fn library() -> DbPool {
    let pool = init_in_memory_db().await.unwrap();
    sqlx::query("INSERT INTO library_sources (id, name, root_path, kind, mode, created_at, updated_at) VALUES (?,'s','/s','local','reference','x','x')")
        .bind(SOURCE).execute(&pool).await.unwrap();
    pool
}

async fn book(pool: &DbPool, title: &str, author: &str, hash: Option<&str>) -> (Uuid, Uuid) {
    let book = BookRepository::create_or_find_by_title_author(pool, title, None, &[author.into()]).await.unwrap();
    let file = Uuid::new_v4();
    sqlx::query("INSERT INTO book_files (id, book_id, source_id, relative_path, format, size, mtime, hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'epub', 1, 1, ?, 'available', 'x', 'x')")
        .bind(file.to_string()).bind(book.id.to_string()).bind(SOURCE).bind(format!("{file}.epub")).bind(hash)
        .execute(pool).await.unwrap();
    (book.id, file)
}

async fn titles(pool: &DbPool, query: ListQuery<'_>) -> Vec<String> {
    let mut titles: Vec<String> = BookRepository::query_books(pool, query).await.unwrap().into_iter().map(|b| b.book.title).collect();
    titles.sort();
    titles
}

async fn read_percent(pool: &DbPool, file: Uuid, percent: f64) {
    sqlx::query("INSERT INTO reading_progress (book_file_id, location_kind, locator_json, percent, last_read_at) VALUES (?, 'cfi', '{}', ?, 'x') ON CONFLICT(book_file_id) DO UPDATE SET percent = excluded.percent")
        .bind(file.to_string()).bind(percent).execute(pool).await.unwrap();
}

#[tokio::test]
async fn trashed_books_leave_the_library_until_restored() {
    let pool = library().await;
    let (a, _) = book(&pool, "A", "x", None).await;
    book(&pool, "B", "x", None).await;

    CurationRepository::set_trashed(&pool, &[a], true).await.unwrap();
    assert_eq!(titles(&pool, ListQuery::default()).await, ["B"]);
    assert_eq!(titles(&pool, ListQuery { trashed: true, ..Default::default() }).await, ["A"]);
    assert_eq!(BookRepository::get_library_stats(&pool).await.unwrap().total_books, 1);

    CurationRepository::set_trashed(&pool, &[a], false).await.unwrap();
    assert_eq!(titles(&pool, ListQuery::default()).await, ["A", "B"]);
}

#[tokio::test]
async fn manual_read_state_wins_until_the_book_is_read_again() {
    let pool = library().await;
    let (a, file) = book(&pool, "A", "x", None).await;
    let completed = || ListQuery { status: Some("completed"), ..Default::default() };

    CurationRepository::set_read_state(&pool, &[a], Some("read")).await.unwrap();
    assert_eq!(titles(&pool, completed()).await, ["A"]);
    let listed = BookRepository::get_book(&pool, a).await.unwrap().unwrap();
    assert_eq!((listed.reading_status.as_str(), listed.progress_percent), ("completed", 100.0));

    read_percent(&pool, file, 40.0).await;
    assert!(titles(&pool, completed()).await.is_empty());
    assert_eq!(BookRepository::get_book(&pool, a).await.unwrap().unwrap().progress_percent, 40.0);
}

#[tokio::test]
async fn favorites_ratings_tags_and_collections_filter_the_list() {
    let pool = library().await;
    let (a, _) = book(&pool, "A", "x", None).await;
    let (b, _) = book(&pool, "B", "x", None).await;

    CurationRepository::set_favorite(&pool, &[b], true).await.unwrap();
    CurationRepository::set_rating(&pool, a, 4).await.unwrap();
    CurationRepository::add_tags(&pool, &[a, b], &["Văn học".into()]).await.unwrap();
    let shelf = CurationRepository::create_collection(&pool, "Kệ 1").await.unwrap();
    CurationRepository::set_in_collection(&pool, shelf, &[a], true).await.unwrap();

    assert_eq!(titles(&pool, ListQuery { favorite: true, ..Default::default() }).await, ["B"]);
    assert_eq!(titles(&pool, ListQuery { tag: Some("Văn học"), ..Default::default() }).await, ["A", "B"]);
    let shelf_id = shelf.to_string();
    assert_eq!(titles(&pool, ListQuery { collection: Some(&shelf_id), ..Default::default() }).await, ["A"]);
    assert_eq!(BookRepository::get_book(&pool, a).await.unwrap().unwrap().rating, 4);
    assert_eq!(CurationRepository::list_collections(&pool).await.unwrap()[0].book_count, 1);
    assert!(CurationRepository::set_rating(&pool, a, 6).await.is_err());

    CurationRepository::delete_collection(&pool, shelf).await.unwrap();
    assert!(CurationRepository::list_collections(&pool).await.unwrap().is_empty());
}

#[tokio::test]
async fn series_is_saved_and_cleared_through_book_update() {
    let pool = library().await;
    let (a, _) = book(&pool, "A", "x", None).await;
    let patch = |series: &str| serde_json::from_value(serde_json::json!({ "series": series, "series_index": 2.0 })).unwrap();

    let saved = BookRepository::update_book(&pool, a, patch("Bộ lớn")).await.unwrap();
    assert_eq!((saved.series.as_deref(), saved.book.series_index), (Some("Bộ lớn"), Some(2.0)));

    let cleared = BookRepository::update_book(&pool, a, patch("")).await.unwrap();
    assert_eq!((cleared.series, cleared.book.series_index), (None, None));
}

#[tokio::test]
async fn duplicates_are_found_merged_and_split_again() {
    let pool = library().await;
    let (a, _) = book(&pool, "Số đỏ", "Phụng", Some("h1")).await;
    let (b, file_b) = book(&pool, "So do ban 2", "khác", Some("h1")).await;
    book(&pool, "Khác hẳn", "y", Some("h2")).await;

    let groups = CurationRepository::find_duplicates(&pool).await.unwrap();
    assert_eq!(groups.len(), 1);
    let mut ids = groups[0].clone();
    ids.sort();
    let mut expected = vec![a, b];
    expected.sort();
    assert_eq!(ids, expected);

    CurationRepository::set_favorite(&pool, &[b], true).await.unwrap();
    CurationRepository::merge(&pool, a, &[b]).await.unwrap();
    let merged = BookRepository::get_book(&pool, a).await.unwrap().unwrap();
    assert_eq!((merged.files.len(), merged.favorite), (2, true));
    assert!(BookRepository::get_book(&pool, b).await.unwrap().is_none());

    let split = CurationRepository::split(&pool, file_b).await.unwrap();
    assert_ne!(split, a);
    assert_eq!(BookRepository::get_book(&pool, split).await.unwrap().unwrap().files[0].id, file_b);
    assert!(CurationRepository::split(&pool, file_b).await.is_err(), "a book with one file cannot be split");
}

#[tokio::test]
async fn annotations_and_reading_time_are_collected_across_books() {
    let pool = library().await;
    let (a, file) = book(&pool, "A", "x", None).await;
    sqlx::query("INSERT INTO annotations (id, book_file_id, locator_json, quote, note, color, created_at, updated_at) VALUES ('n1', ?, '{}', 'trích', 'ghi', 'yellow', '2026-01-01', '2026-01-01')")
        .bind(file.to_string()).execute(&pool).await.unwrap();

    let notes = CurationRepository::all_annotations(&pool).await.unwrap();
    assert_eq!((notes[0].title.as_str(), notes[0].quote.as_deref()), ("A", Some("trích")));

    CurationRepository::add_reading_time(&pool, a, "2026-03-01", 30).await.unwrap();
    CurationRepository::add_reading_time(&pool, a, "2026-03-01", 45).await.unwrap();
    assert_eq!(CurationRepository::reading_days(&pool, "2026-02-01").await.unwrap(), [("2026-03-01".to_string(), 75)]);
}

#[tokio::test]
async fn books_without_a_cover_are_listed_for_cover_generation() {
    let pool = library().await;
    let (pdf, pdf_file) = book(&pool, "Pdf", "x", None).await;
    let (covered, covered_file) = book(&pool, "Covered", "x", None).await;
    let (_, _epub) = book(&pool, "Epub", "x", None).await;
    let (gone, gone_file) = book(&pool, "Trashed", "x", None).await;
    for file in [pdf_file, covered_file, gone_file] {
        sqlx::query("UPDATE book_files SET format = 'pdf' WHERE id = ?").bind(file.to_string()).execute(&pool).await.unwrap();
    }
    BookRepository::upsert_cover(&pool, covered, "c.jpg", "user").await.unwrap();
    CurationRepository::set_trashed(&pool, &[gone], true).await.unwrap();

    let missing = CurationRepository::missing_covers(&pool).await.unwrap();
    assert_eq!(missing, [(pdf, pdf_file, "pdf".to_string())]);
}
