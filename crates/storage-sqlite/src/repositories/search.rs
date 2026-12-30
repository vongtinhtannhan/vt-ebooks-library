use book_domain::errors::AppError;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct SearchRepository;

const CONTENT_CANDIDATES: &str = "
    FROM book_files f
    JOIN library_sources s ON s.id = f.source_id AND s.detached = 0
    LEFT JOIN content_index_files i ON i.file_id = f.id
    WHERE f.status = 'available' AND f.format IN ('epub','txt','pdf','mobi','azw3','fb2','docx','odt','rtf','md','html','chm','djvu')
      AND (i.file_version IS NULL OR i.file_version <> f.updated_at)";

impl SearchRepository {
    pub async fn pending_content(
        pool: &SqlitePool, after: &str,
    ) -> Result<Vec<(String, String, String, i64)>, AppError> {
        let query = format!(
            "SELECT f.id, f.format, f.updated_at, f.size {CONTENT_CANDIDATES} AND f.id > ? ORDER BY f.id LIMIT 32"
        );
        sqlx::query_as(&query).bind(after).fetch_all(pool).await.map_err(content_error)
    }

    pub async fn replace_content(
        pool: &SqlitePool, file_id: &str, version: &str, chunks: &[(Option<u32>, u32, String)],
    ) -> Result<bool, AppError> {
        if chunks.len() > 16_384 || chunks.iter().map(|(_, _, text)| text.len()).sum::<usize>() > 24 * 1024 * 1024 {
            return Err(AppError::Validation("Content exceeds the indexing limit".into()));
        }
        let mut tx = pool.begin().await.map_err(content_error)?;
        // The first write acquires SQLite's writer lock before the version check.
        let saved = sqlx::query("
            INSERT INTO content_index_files (file_id, file_version)
            SELECT f.id, f.updated_at FROM book_files f JOIN library_sources s ON s.id = f.source_id
            WHERE f.id = ? AND f.updated_at = ? AND f.status = 'available'
              AND f.format IN ('epub','txt','pdf','mobi','azw3','fb2','docx','odt','rtf','md','html','chm','djvu') AND s.detached = 0
            ON CONFLICT(file_id) DO UPDATE SET file_version = excluded.file_version
        ").bind(file_id).bind(version).execute(&mut *tx).await.map_err(content_error)?;
        if saved.rows_affected() == 0 {
            return Ok(false);
        }
        sqlx::query("DELETE FROM content_fts WHERE file_id = ?")
            .bind(file_id).execute(&mut *tx).await.map_err(content_error)?;
        for (section, start, text) in chunks {
            sqlx::query("INSERT INTO content_fts (file_id, section, start_offset, body) VALUES (?, ?, ?, ?)")
                .bind(file_id).bind(section).bind(start).bind(text)
                .execute(&mut *tx).await.map_err(content_error)?;
        }
        tx.commit().await.map_err(content_error)?;
        Ok(true)
    }

    pub async fn search_content(pool: &SqlitePool, input: &str) -> Result<Vec<ContentMatch>, AppError> {
        let input = input.trim();
        if input.is_empty() { return Ok(Vec::new()); }
        let phrase = format!("\"{}\"", input.chars().take(256).collect::<String>().replace('"', "\"\""));
        sqlx::query_as("
            SELECT f.book_id, f.id, b.title, f.format, content_fts.section,
                content_fts.start_offset, highlight(content_fts, 3, char(1), char(2))
            FROM content_fts
            JOIN book_files f ON f.id = content_fts.file_id AND f.status = 'available'
            JOIN content_index_files i ON i.file_id = f.id AND i.file_version = f.updated_at
            JOIN library_sources s ON s.id = f.source_id AND s.detached = 0
            JOIN books b ON b.id = f.book_id AND b.deleted_at IS NULL
            WHERE content_fts MATCH ? ORDER BY rank, f.id, content_fts.rowid LIMIT 100
        ").bind(phrase).fetch_all(pool).await.map_err(content_error)
    }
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

pub type ContentMatch = (String, String, String, String, Option<u32>, u32, String);

fn content_error(error: sqlx::Error) -> AppError {
    AppError::Storage(format!("Content index: {error}"))
}
