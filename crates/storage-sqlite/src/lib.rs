pub mod connection;
pub mod repositories;

pub use connection::{init_db, init_in_memory_db, DbPool};
pub use repositories::*;

#[cfg(test)]
mod tests {
    use super::*;
    use book_domain::models::{CreateSourceInput, SourceKind, SourceMode};
    use unicode_normalization::UnicodeNormalization;

    #[tokio::test]
    async fn vietnamese_names_match_case_and_canonical_equivalents() {
        let pool = init_in_memory_db().await.unwrap();
        let author = BookRepository::get_or_create_author(&pool, "Đặng Văn A").await.unwrap();
        let lowercase = BookRepository::get_or_create_author(&pool, "đặng văn a").await.unwrap();
        let decomposed = "ĐẶNG VĂN A".nfd().collect::<String>();
        let normalized = BookRepository::get_or_create_author(&pool, &decomposed).await.unwrap();
        assert_eq!(author.id, lowercase.id);
        assert_eq!(author.id, normalized.id);
        let different = BookRepository::get_or_create_author(&pool, "Đăng Văn A").await.unwrap();
        assert_ne!(author.id, different.id, "Do not discard meaningful Vietnamese tone marks");

        let first = BookRepository::create_or_find_by_title_author(&pool, "Đất Việt", None, &["Đặng Văn A".into()]).await.unwrap();
        let same = BookRepository::create_or_find_by_title_author(&pool, &"đất việt".nfd().collect::<String>(), None, &["đặng văn a".into()]).await.unwrap();
        assert_eq!(first.id, same.id);
        let other = BookRepository::create_or_find_by_title_author(&pool, "đất việt", None, &["Tác giả khác".into()]).await.unwrap();
        assert_ne!(first.id, other.id);
        let updated = BookRepository::update_book(&pool, first.id, book_domain::models::UpdateBookInput {
            title: None, sort_title: None, description: None, language: None, publisher: None,
            published_at: None, authors: Some(vec![decomposed]), tags: None, series: None, series_index: None,
        }).await.unwrap();
        assert_eq!(updated.authors[0].id, author.id, "The transactional edit path must use the same comparison");
        pool.close().await;
    }

    #[tokio::test]
    async fn unicode_collation_is_registered_on_every_disk_connection() {
        // Named temp path without adding a test-only dependency.
        let path = std::env::temp_dir().join(format!("vt-unicode-{}.db", uuid::Uuid::new_v4()));
        let pool = init_db(&path).await.unwrap();
        let mut first = pool.acquire().await.unwrap();
        let mut second = pool.acquire().await.unwrap();
        for connection in [&mut first, &mut second] {
            let matched: i64 = sqlx::query_scalar("SELECT 'Đất Việt' = 'đất việt' COLLATE UNICODE_NOCASE")
                .fetch_one(&mut **connection).await.unwrap();
            assert_eq!(matched, 1);
        }
        first.close().await.unwrap();
        second.close().await.unwrap();
        pool.close().await;
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn epub_annotation_migration_preserves_existing_external_pdf_notes() {
        let pool = init_in_memory_db().await.unwrap();
        sqlx::raw_sql(
            r#"
            ALTER TABLE annotations DROP COLUMN annotation_kind;
            ALTER TABLE external_annotations DROP COLUMN annotation_kind;
            DELETE FROM schema_migrations WHERE version = 9;
            INSERT INTO external_annotations (id, file_path, locator_json, note)
            VALUES ('old-note', 'C:/test.pdf', '{"kind":"pdf_page","page":3}', 'Ghi chú PDF');
            "#,
        )
        .execute(&pool)
        .await
        .unwrap();

        connection::run_migrations(&pool).await.unwrap();
        let row: (String, Option<String>, Option<String>) = sqlx::query_as(
            "SELECT locator_json, note, annotation_kind FROM external_annotations WHERE id = 'old-note'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(row.0, r#"{"kind":"pdf_page","page":3}"#);
        assert_eq!(row.1.as_deref(), Some("Ghi chú PDF"));
        assert_eq!(row.2, None);
    }

    #[tokio::test]
    async fn test_init_and_migrations() {
        let pool = init_in_memory_db().await.expect("Failed to init in-memory DB");
        
        // Test source creation
        let source = SourceRepository::create(
            &pool,
            CreateSourceInput {
                name: "Test Local Books".to_string(),
                root_path: "C:\\TestBooks".to_string(),
                kind: Some(SourceKind::Local),
                mode: Some(SourceMode::Reference),
            },
        )
        .await
        .expect("Failed to create source");

        assert_eq!(source.name, "Test Local Books");

        let sources = SourceRepository::list(&pool).await.expect("Failed to list sources");
        assert_eq!(sources.len(), 1);

        // Test book creation
        let book = BookRepository::create_or_find_by_title_author(
            &pool,
            "Rust in Action",
            Some("Rust in Action"),
            &["Tim McNamara".to_string()],
        )
        .await
        .expect("Failed to create book");

        assert_eq!(book.title, "Rust in Action");

        let books = BookRepository::list_books(&pool, 10, 0, None, None, None, None)
            .await
            .expect("Failed to list books");
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].authors.len(), 1);
        assert_eq!(books[0].authors[0].name, "Tim McNamara");
    }
}

#[cfg(test)]
mod reading_shelf_tests {
    use crate::connection::init_in_memory_db;
    use crate::repositories::BookRepository;

    #[tokio::test]
    async fn listed_books_carry_progress_and_sort_by_last_read() {
        let pool = init_in_memory_db().await.unwrap();
        let older = BookRepository::create_or_find_by_title_author(&pool, "Đọc trước", None, &["A".into()]).await.unwrap();
        let newer = BookRepository::create_or_find_by_title_author(&pool, "Đọc sau", None, &["B".into()]).await.unwrap();
        sqlx::query("INSERT INTO library_sources (id, name, root_path, kind, mode, created_at, updated_at) VALUES ('00000000-0000-0000-0000-000000000009','s','/s','local','reference','x','x')")
            .execute(&pool).await.unwrap();
        for (book, file, percent, read_at) in [(&older, "00000000-0000-0000-0000-000000000001", 30.0, "2026-01-01"), (&newer, "00000000-0000-0000-0000-000000000002", 70.0, "2026-02-01")] {
            sqlx::query("INSERT INTO book_files (id, book_id, source_id, relative_path, format, size, mtime, status, created_at, updated_at) VALUES (?, ?, '00000000-0000-0000-0000-000000000009', ?, 'epub', 1, 1, 'available', 'x', 'x')")
                .bind(file).bind(book.id.to_string()).bind(file).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO reading_progress (book_file_id, location_kind, locator_json, percent, last_read_at) VALUES (?, 'cfi', '{}', ?, ?)")
                .bind(file).bind(percent).bind(read_at).execute(&pool).await.unwrap();
        }

        let books = BookRepository::list_books(&pool, 10, 0, None, Some("recent"), None, Some("reading")).await.unwrap();

        let titles: Vec<&str> = books.iter().map(|b| b.book.title.as_str()).collect();
        assert_eq!(titles, vec!["Đọc sau", "Đọc trước"]);
        assert_eq!(books[0].progress_percent, 70.0);
    }
}

#[cfg(test)]
mod curation_tests;
