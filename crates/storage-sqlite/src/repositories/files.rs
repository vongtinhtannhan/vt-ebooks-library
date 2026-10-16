use std::str::FromStr;
use book_domain::errors::AppError;
use book_domain::models::{BookFile, BookFormat, FileStatus};
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct FileRepository;

impl FileRepository {
    pub async fn upsert(
        pool: &SqlitePool,
        book_id: Uuid,
        source_id: Uuid,
        relative_path: &str,
        format: BookFormat,
        size: i64,
        mtime: i64,
        hash: Option<&str>,
        metadata_source: Option<&str>,
    ) -> Result<BookFile, AppError> {
        let existing = sqlx::query(
            "SELECT id, book_id, source_id, relative_path, format, size, mtime, hash, status, metadata_source, created_at, updated_at FROM book_files WHERE source_id = ? AND relative_path = ?"
        )
        .bind(source_id.to_string())
        .bind(relative_path)
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Query file failed: {}", e)))?;

        let now = Utc::now();
        let now_str = now.to_rfc3339();

        if let Some(row) = existing {
            let id_str: String = row.get("id");
            let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
            let created_str: String = row.get("created_at");
            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            sqlx::query(
                r#"
                UPDATE book_files
                SET size = ?, mtime = ?, hash = COALESCE(?, hash), status = 'available', metadata_source = COALESCE(?, metadata_source), updated_at = ?
                WHERE id = ?
                "#,
            )
            .bind(size)
            .bind(mtime)
            .bind(hash)
            .bind(metadata_source)
            .bind(&now_str)
            .bind(id.to_string())
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Update file failed: {}", e)))?;

            return Ok(BookFile {
                id,
                book_id,
                source_id,
                relative_path: relative_path.to_string(),
                format,
                size,
                mtime,
                hash: hash.map(|h| h.to_string()),
                status: FileStatus::Available,
                metadata_source: metadata_source.map(|s| s.to_string()),
                created_at,
                updated_at: now,
            });
        }

        let id = Uuid::new_v4();
        sqlx::query(
            r#"
            INSERT INTO book_files (id, book_id, source_id, relative_path, format, size, mtime, hash, status, metadata_source, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, ?)
            "#,
        )
        .bind(id.to_string())
        .bind(book_id.to_string())
        .bind(source_id.to_string())
        .bind(relative_path)
        .bind(format.as_str())
        .bind(size)
        .bind(mtime)
        .bind(hash)
        .bind(metadata_source)
        .bind(&now_str)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Insert file failed: {}", e)))?;

        Ok(BookFile {
            id,
            book_id,
            source_id,
            relative_path: relative_path.to_string(),
            format,
            size,
            mtime,
            hash: hash.map(|h| h.to_string()),
            status: FileStatus::Available,
            metadata_source: metadata_source.map(|s| s.to_string()),
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn get_by_id(pool: &SqlitePool, id: Uuid) -> Result<Option<BookFile>, AppError> {
        let row = sqlx::query(
            "SELECT id, book_id, source_id, relative_path, format, size, mtime, hash, status, metadata_source, created_at, updated_at FROM book_files WHERE id = ?"
        )
        .bind(id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get file failed: {}", e)))?;

        row.map(Self::row_to_file).transpose()
    }

    pub async fn get_by_book_id(pool: &SqlitePool, book_id: Uuid) -> Result<Vec<BookFile>, AppError> {
        let rows = sqlx::query(
            "SELECT id, book_id, source_id, relative_path, format, size, mtime, hash, status, metadata_source, created_at, updated_at FROM book_files WHERE book_id = ?"
        )
        .bind(book_id.to_string())
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get files by book failed: {}", e)))?;

        let mut files = Vec::new();
        for row in rows {
            files.push(Self::row_to_file(row)?);
        }
        Ok(files)
    }

    pub async fn mark_source_files_status(
        pool: &SqlitePool,
        source_id: Uuid,
        status: FileStatus,
    ) -> Result<(), AppError> {
        let now_str = Utc::now().to_rfc3339();
        sqlx::query("UPDATE book_files SET status = ?, updated_at = ? WHERE source_id = ?")
            .bind(status.as_str())
            .bind(&now_str)
            .bind(source_id.to_string())
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Update source files status failed: {}", e)))?;

        Ok(())
    }

    fn row_to_file(row: sqlx::sqlite::SqliteRow) -> Result<BookFile, AppError> {
        let id_str: String = row.get("id");
        let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let b_id_str: String = row.get("book_id");
        let book_id = Uuid::parse_str(&b_id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let s_id_str: String = row.get("source_id");
        let source_id = Uuid::parse_str(&s_id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let relative_path: String = row.get("relative_path");
        let format_str: String = row.get("format");
        let size: i64 = row.get("size");
        let mtime: i64 = row.get("mtime");
        let hash: Option<String> = row.get("hash");
        let status_str: String = row.get("status");
        let metadata_source: Option<String> = row.get("metadata_source");
        let created_str: String = row.get("created_at");
        let updated_str: String = row.get("updated_at");

        let format = BookFormat::from_str(&format_str).unwrap_or(BookFormat::Other);
        let status = FileStatus::from_str(&status_str).unwrap_or(FileStatus::Available);
        let created_at = DateTime::parse_from_rfc3339(&created_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());
        let updated_at = DateTime::parse_from_rfc3339(&updated_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        Ok(BookFile {
            id,
            book_id,
            source_id,
            relative_path,
            format,
            size,
            mtime,
            hash,
            status,
            metadata_source,
            created_at,
            updated_at,
        })
    }
}
