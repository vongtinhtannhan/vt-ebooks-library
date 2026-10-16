use book_domain::errors::AppError;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct SearchRepository;

impl SearchRepository {
    pub async fn search_book_ids(
        pool: &SqlitePool,
        query: &str,
        limit: i64,
    ) -> Result<Vec<Uuid>, AppError> {
        let clean_query = query.trim().replace('"', "");
        if clean_query.is_empty() {
            return Ok(Vec::new());
        }

        // Try FTS5 search first
        let fts_query = format!("{}*", clean_query);
        let rows = sqlx::query(
            "SELECT book_id FROM book_fts WHERE book_fts MATCH ? LIMIT ?"
        )
        .bind(&fts_query)
        .bind(limit)
        .fetch_all(pool)
        .await;

        match rows {
            Ok(r) => {
                let mut ids = Vec::new();
                for row in r {
                    let id_str: String = row.get("book_id");
                    if let Ok(id) = Uuid::parse_str(&id_str) {
                        ids.push(id);
                    }
                }
                Ok(ids)
            }
            Err(_) => {
                // Fallback to LIKE
                let pattern = format!("%{}%", clean_query);
                let rows = sqlx::query(
                    r#"
                    SELECT DISTINCT b.id FROM books b
                    LEFT JOIN book_authors ba ON b.id = ba.book_id
                    LEFT JOIN authors a ON ba.author_id = a.id
                    WHERE b.title LIKE ? OR a.name LIKE ?
                    LIMIT ?
                    "#,
                )
                .bind(&pattern)
                .bind(&pattern)
                .bind(limit)
                .fetch_all(pool)
                .await
                .map_err(|e| AppError::Storage(format!("Fallback search failed: {}", e)))?;

                let mut ids = Vec::new();
                for row in rows {
                    let id_str: String = row.get("id");
                    if let Ok(id) = Uuid::parse_str(&id_str) {
                        ids.push(id);
                    }
                }
                Ok(ids)
            }
        }
    }
}
