pub mod connection;
pub mod repositories;

pub use connection::{init_db, init_in_memory_db, DbPool};
pub use repositories::*;

#[cfg(test)]
mod tests {
    use super::*;
    use book_domain::models::{CreateSourceInput, SourceKind, SourceMode};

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

        let books = BookRepository::list_books(&pool, 10, 0, None)
            .await
            .expect("Failed to list books");
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].authors.len(), 1);
        assert_eq!(books[0].authors[0].name, "Tim McNamara");
    }
}
