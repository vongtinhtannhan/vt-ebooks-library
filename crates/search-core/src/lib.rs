use book_domain::errors::AppError;
use book_domain::models::BookWithDetails;
use storage_sqlite::repositories::{BookRepository, SearchRepository};
use storage_sqlite::DbPool;
use uuid::Uuid;

pub struct SearchService {
    pool: DbPool,
}

impl SearchService {
    pub fn new(pool: DbPool) -> Self {
        Self { pool }
    }

    pub async fn search_books(&self, query: &str, limit: i64) -> Result<Vec<BookWithDetails>, AppError> {
        let book_ids = SearchRepository::search_book_ids(&self.pool, query, limit).await?;
        let mut results = Vec::new();
        for id in book_ids {
            if let Some(book) = BookRepository::get_book(&self.pool, id).await? {
                results.push(book);
            }
        }
        Ok(results)
    }
}
