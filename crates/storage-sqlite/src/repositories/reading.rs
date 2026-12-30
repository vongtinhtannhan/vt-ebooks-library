use book_domain::errors::AppError;
use book_domain::models::{Annotation, ReadingProgress, SaveProgressInput, UpsertAnnotationInput};
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct ReadingRepository;

impl ReadingRepository {
    pub async fn get_progress(
        pool: &SqlitePool,
        book_file_id: Uuid,
    ) -> Result<Option<ReadingProgress>, AppError> {
        let row = sqlx::query(
            "SELECT book_file_id, location_kind, locator_json, percent, last_read_at FROM reading_progress WHERE book_file_id = ?"
        )
        .bind(book_file_id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get progress failed: {}", e)))?;

        let row = match row {
            Some(r) => r,
            None => return Ok(None),
        };

        let location_kind: String = row.get("location_kind");
        let locator_json: String = row.get("locator_json");
        let percent: f64 = row.get("percent");
        let last_read_str: String = row.get("last_read_at");
        let last_read_at = DateTime::parse_from_rfc3339(&last_read_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        Ok(Some(ReadingProgress {
            book_file_id,
            location_kind,
            locator_json,
            percent,
            last_read_at,
        }))
    }

    pub async fn save_progress(
        pool: &SqlitePool,
        input: SaveProgressInput,
    ) -> Result<ReadingProgress, AppError> {
        let locator_json = serde_json::to_string(&input.location)
            .map_err(|e| AppError::Validation(format!("Invalid location serialization: {}", e)))?;

        let location_kind = match &input.location {
            book_domain::models::ReaderLocation::EpubCfi { .. } => "epub_cfi",
            book_domain::models::ReaderLocation::PdfPage { .. } => "pdf_page",
            book_domain::models::ReaderLocation::TextOffset { .. } => "text_offset",
            book_domain::models::ReaderLocation::ComicPage { .. } => "comic_page",
        };

        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query(
            r#"
            INSERT INTO reading_progress (book_file_id, location_kind, locator_json, percent, last_read_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(book_file_id) DO UPDATE SET
                location_kind = excluded.location_kind,
                locator_json = excluded.locator_json,
                percent = excluded.percent,
                last_read_at = excluded.last_read_at
            "#,
        )
        .bind(input.book_file_id.to_string())
        .bind(location_kind)
        .bind(&locator_json)
        .bind(input.percent)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Save progress failed: {}", e)))?;

        Ok(ReadingProgress {
            book_file_id: input.book_file_id,
            location_kind: location_kind.to_string(),
            locator_json,
            percent: input.percent,
            last_read_at: now,
        })
    }

    pub async fn list_annotations(
        pool: &SqlitePool,
        book_file_id: Uuid,
    ) -> Result<Vec<Annotation>, AppError> {
        let rows = sqlx::query(
            "SELECT id, book_file_id, locator_json, annotation_kind, quote, note, color, created_at, updated_at FROM annotations WHERE book_file_id = ? ORDER BY created_at, id"
        )
        .bind(book_file_id.to_string())
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("List annotations failed: {}", e)))?;

        let mut annotations = Vec::new();
        for row in rows {
            let id_str: String = row.get("id");
            let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
            let locator_json: String = row.get("locator_json");
            let quote: Option<String> = row.get("quote");
            let note: Option<String> = row.get("note");
            let color: Option<String> = row.get("color");
            let created_str: String = row.get("created_at");
            let updated_str: String = row.get("updated_at");

            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());
            let updated_at = DateTime::parse_from_rfc3339(&updated_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            annotations.push(Annotation {
                id,
                book_file_id,
                locator_json,
                annotation_kind: row.get("annotation_kind"),
                quote,
                note,
                color,
                created_at,
                updated_at,
            });
        }

        Ok(annotations)
    }

    pub async fn upsert_annotation(
        pool: &SqlitePool,
        input: UpsertAnnotationInput,
    ) -> Result<Annotation, AppError> {
        let id = input.id.unwrap_or_else(Uuid::new_v4);
        let now = Utc::now();
        let now_str = now.to_rfc3339();
        let locator_json = serde_json::to_string(&input.location)
            .map_err(|e| AppError::Validation(format!("Invalid location: {}", e)))?;

        let saved: Option<(String, Option<String>)> = sqlx::query_as(
            r#"
            INSERT INTO annotations (id, book_file_id, locator_json, annotation_kind, quote, note, color, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                locator_json = excluded.locator_json,
                annotation_kind = COALESCE(excluded.annotation_kind, annotations.annotation_kind),
                quote = excluded.quote,
                note = excluded.note,
                color = excluded.color,
                updated_at = excluded.updated_at
            WHERE annotations.book_file_id = excluded.book_file_id
            RETURNING created_at, annotation_kind
            "#,
        )
        .bind(id.to_string())
        .bind(input.book_file_id.to_string())
        .bind(&locator_json)
        .bind(&input.annotation_kind)
        .bind(&input.quote)
        .bind(&input.note)
        .bind(&input.color)
        .bind(&now_str)
        .bind(&now_str)
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Upsert annotation failed: {}", e)))?;
        let (created_at, annotation_kind) = saved
            .ok_or_else(|| AppError::Validation("Annotation does not belong to this file".into()))?;

        Ok(Annotation {
            id,
            book_file_id: input.book_file_id,
            locator_json,
            annotation_kind,
            quote: input.quote,
            note: input.note,
            color: input.color,
            created_at: DateTime::parse_from_rfc3339(&created_at)
                .map(|date| date.with_timezone(&Utc))
                .unwrap_or(now),
            updated_at: now,
        })
    }

    pub async fn delete_annotation(
        pool: &SqlitePool,
        book_file_id: Uuid,
        id: Uuid,
    ) -> Result<(), AppError> {
        sqlx::query("DELETE FROM annotations WHERE book_file_id = ? AND id = ?")
            .bind(book_file_id.to_string())
            .bind(id.to_string())
            .execute(pool)
            .await
            .map_err(|error| AppError::Storage(format!("Delete annotation failed: {error}")))?;
        Ok(())
    }
}
