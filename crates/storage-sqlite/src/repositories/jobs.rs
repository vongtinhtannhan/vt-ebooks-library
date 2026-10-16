use std::str::FromStr;
use book_domain::errors::AppError;
use book_domain::models::{ImportJob, JobState};
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct JobRepository;

impl JobRepository {
    pub async fn create_import_job(
        pool: &SqlitePool,
        source_id: Uuid,
    ) -> Result<ImportJob, AppError> {
        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query(
            r#"
            INSERT INTO import_jobs (id, source_id, state, total_files, processed_files, error_count, created_at, updated_at)
            VALUES (?, ?, 'queued', 0, 0, 0, ?, ?)
            "#,
        )
        .bind(id.to_string())
        .bind(source_id.to_string())
        .bind(&now_str)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Create import job failed: {}", e)))?;

        Ok(ImportJob {
            id,
            source_id,
            state: JobState::Queued,
            total_files: 0,
            processed_files: 0,
            error_count: 0,
            current_path: None,
            started_at: None,
            completed_at: None,
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn update_job_progress(
        pool: &SqlitePool,
        id: Uuid,
        state: JobState,
        processed: i32,
        total: i32,
        errors: i32,
        current_path: Option<&str>,
    ) -> Result<(), AppError> {
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        let started_at_str = if state == JobState::Running {
            Some(now_str.clone())
        } else {
            None
        };

        let completed_at_str = if state == JobState::Completed || state == JobState::Failed || state == JobState::Cancelled {
            Some(now_str.clone())
        } else {
            None
        };

        sqlx::query(
            r#"
            UPDATE import_jobs
            SET state = ?, processed_files = ?, total_files = ?, error_count = ?, current_path = ?,
                started_at = COALESCE(started_at, ?),
                completed_at = COALESCE(completed_at, ?),
                updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(state.as_str())
        .bind(processed)
        .bind(total)
        .bind(errors)
        .bind(current_path)
        .bind(started_at_str)
        .bind(completed_at_str)
        .bind(&now_str)
        .bind(id.to_string())
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Update job progress failed: {}", e)))?;

        Ok(())
    }

    pub async fn get_job(pool: &SqlitePool, id: Uuid) -> Result<Option<ImportJob>, AppError> {
        let row = sqlx::query(
            "SELECT id, source_id, state, total_files, processed_files, error_count, current_path, started_at, completed_at, created_at, updated_at FROM import_jobs WHERE id = ?"
        )
        .bind(id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get job failed: {}", e)))?;

        let row = match row {
            Some(r) => r,
            None => return Ok(None),
        };

        let id_str: String = row.get("id");
        let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let s_id_str: String = row.get("source_id");
        let source_id = Uuid::parse_str(&s_id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let state_str: String = row.get("state");
        let total_files: i32 = row.get("total_files");
        let processed_files: i32 = row.get("processed_files");
        let error_count: i32 = row.get("error_count");
        let current_path: Option<String> = row.get("current_path");
        let started_str: Option<String> = row.get("started_at");
        let completed_str: Option<String> = row.get("completed_at");
        let created_str: String = row.get("created_at");
        let updated_str: String = row.get("updated_at");

        let state = JobState::from_str(&state_str).unwrap_or(JobState::Queued);
        let started_at = started_str.and_then(|s| DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&Utc)));
        let completed_at = completed_str.and_then(|s| DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&Utc)));
        let created_at = DateTime::parse_from_rfc3339(&created_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());
        let updated_at = DateTime::parse_from_rfc3339(&updated_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        Ok(Some(ImportJob {
            id,
            source_id,
            state,
            total_files,
            processed_files,
            error_count,
            current_path,
            started_at,
            completed_at,
            created_at,
            updated_at,
        }))
    }
}
