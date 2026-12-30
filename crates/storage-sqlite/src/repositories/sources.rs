use std::str::FromStr;
use book_domain::errors::AppError;
use book_domain::models::{
    CreateSourceInput, LibrarySource, SourceAvailability, SourceKind, SourceMode, UpdateSourceInput,
};
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct SourceRepository;

impl SourceRepository {
    pub async fn create(
        pool: &SqlitePool,
        input: CreateSourceInput,
    ) -> Result<LibrarySource, AppError> {
        if matches!(input.mode.as_ref(), Some(SourceMode::Managed)) {
            return Err(AppError::Validation("Managed source mode is not supported yet; use reference mode".into()));
        }
        if let Some(row) = sqlx::query("SELECT id FROM library_sources WHERE root_path = ? AND detached = 1")
            .bind(&input.root_path)
            .fetch_optional(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to find detached source: {e}")))?
        {
            let existing_id: String = row.get("id");
            let existing_id = Uuid::parse_str(&existing_id).map_err(|e| AppError::Storage(e.to_string()))?;
            let now_str = Utc::now().to_rfc3339();
            sqlx::query("UPDATE library_sources SET detached = 0, name = ?, updated_at = ? WHERE id = ?")
                .bind(&input.name)
                .bind(now_str)
                .bind(existing_id.to_string())
                .execute(pool)
                .await
                .map_err(|e| AppError::Storage(format!("Failed to reattach source: {e}")))?;
            return Self::get_by_id(pool, existing_id).await?
                .ok_or_else(|| AppError::Internal("Reattached source could not be loaded".into()));
        }
        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        let kind = input.kind.unwrap_or_else(|| {
            if input.root_path.starts_with(r"\\") {
                SourceKind::Smb
            } else {
                SourceKind::Local
            }
        });
        let mode = input.mode.unwrap_or(SourceMode::Reference);
        let availability = SourceAvailability::Online;

        sqlx::query(
            r#"
            INSERT INTO library_sources (id, name, root_path, kind, mode, availability, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(id.to_string())
        .bind(&input.name)
        .bind(&input.root_path)
        .bind(kind.as_str())
        .bind(mode.as_str())
        .bind(availability.as_str())
        .bind(&now_str)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| {
            if let sqlx::Error::Database(ref db_err) = e {
                if db_err.is_unique_violation() {
                    return AppError::Conflict(format!("Source with path '{}' already exists", input.root_path));
                }
            }
            AppError::Storage(format!("Failed to insert source: {}", e))
        })?;

        Ok(LibrarySource {
            id,
            name: input.name,
            root_path: input.root_path,
            kind,
            mode,
            availability,
            last_scan_at: None,
            scan_policy: None,
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn list(pool: &SqlitePool) -> Result<Vec<LibrarySource>, AppError> {
        let rows = sqlx::query(
            r#"
            SELECT id, name, root_path, kind, mode, availability, last_scan_at, scan_policy, created_at, updated_at
            FROM library_sources
            WHERE detached = 0
            ORDER BY name ASC
            "#,
        )
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to list sources: {}", e)))?;

        let mut sources = Vec::new();
        for row in rows {
            let id_str: String = row.get("id");
            let id = Uuid::parse_str(&id_str)
                .map_err(|e| AppError::Storage(format!("Invalid UUID in DB: {}", e)))?;
            let name: String = row.get("name");
            let root_path: String = row.get("root_path");
            let kind_str: String = row.get("kind");
            let mode_str: String = row.get("mode");
            let avail_str: String = row.get("availability");
            let last_scan_str: Option<String> = row.get("last_scan_at");
            let scan_policy: Option<String> = row.get("scan_policy");
            let created_str: String = row.get("created_at");
            let updated_str: String = row.get("updated_at");

            let kind = SourceKind::from_str(&kind_str).unwrap_or(SourceKind::Local);
            let mode = SourceMode::from_str(&mode_str).unwrap_or(SourceMode::Reference);
            let availability =
                SourceAvailability::from_str(&avail_str).unwrap_or(SourceAvailability::Online);

            let last_scan_at = last_scan_str.and_then(|s| DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&Utc)));
            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());
            let updated_at = DateTime::parse_from_rfc3339(&updated_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            sources.push(LibrarySource {
                id,
                name,
                root_path,
                kind,
                mode,
                availability,
                last_scan_at,
                scan_policy,
                created_at,
                updated_at,
            });
        }

        Ok(sources)
    }

    pub async fn get_by_id(pool: &SqlitePool, id: Uuid) -> Result<Option<LibrarySource>, AppError> {
        let row = sqlx::query(
            r#"
            SELECT id, name, root_path, kind, mode, availability, last_scan_at, scan_policy, created_at, updated_at
            FROM library_sources
            WHERE id = ?
            "#,
        )
        .bind(id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to get source: {}", e)))?;

        let row = match row {
            Some(r) => r,
            None => return Ok(None),
        };

        let id_str: String = row.get("id");
        let id = Uuid::parse_str(&id_str)
            .map_err(|e| AppError::Storage(format!("Invalid UUID: {}", e)))?;
        let name: String = row.get("name");
        let root_path: String = row.get("root_path");
        let kind_str: String = row.get("kind");
        let mode_str: String = row.get("mode");
        let avail_str: String = row.get("availability");
        let last_scan_str: Option<String> = row.get("last_scan_at");
        let scan_policy: Option<String> = row.get("scan_policy");
        let created_str: String = row.get("created_at");
        let updated_str: String = row.get("updated_at");

        let kind = SourceKind::from_str(&kind_str).unwrap_or(SourceKind::Local);
        let mode = SourceMode::from_str(&mode_str).unwrap_or(SourceMode::Reference);
        let availability =
            SourceAvailability::from_str(&avail_str).unwrap_or(SourceAvailability::Online);

        let last_scan_at = last_scan_str.and_then(|s| DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&Utc)));
        let created_at = DateTime::parse_from_rfc3339(&created_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());
        let updated_at = DateTime::parse_from_rfc3339(&updated_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        Ok(Some(LibrarySource {
            id,
            name,
            root_path,
            kind,
            mode,
            availability,
            last_scan_at,
            scan_policy,
            created_at,
            updated_at,
        }))
    }

    pub async fn update_availability(
        pool: &SqlitePool,
        id: Uuid,
        availability: SourceAvailability,
    ) -> Result<(), AppError> {
        let now_str = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            UPDATE library_sources
            SET availability = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(availability.as_str())
        .bind(now_str)
        .bind(id.to_string())
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to update source availability: {}", e)))?;

        Ok(())
    }

    pub async fn update_last_scan(
        pool: &SqlitePool,
        id: Uuid,
        last_scan: DateTime<Utc>,
    ) -> Result<(), AppError> {
        let last_scan_str = last_scan.to_rfc3339();
        let now_str = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            UPDATE library_sources
            SET last_scan_at = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(last_scan_str)
        .bind(now_str)
        .bind(id.to_string())
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to update source last scan: {}", e)))?;

        Ok(())
    }

    pub async fn update(
        pool: &SqlitePool,
        id: Uuid,
        input: UpdateSourceInput,
    ) -> Result<LibrarySource, AppError> {
        if matches!(input.mode.as_ref(), Some(SourceMode::Managed)) {
            return Err(AppError::Validation("Managed source mode is not supported yet; use reference mode".into()));
        }
        let current = Self::get_by_id(pool, id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Source {} not found", id)))?;

        let name = input.name.unwrap_or(current.name);
        let mode = input.mode.unwrap_or(current.mode);
        let scan_policy = input.scan_policy.or(current.scan_policy);
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query(
            r#"
            UPDATE library_sources
            SET name = ?, mode = ?, scan_policy = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(&name)
        .bind(mode.as_str())
        .bind(&scan_policy)
        .bind(&now_str)
        .bind(id.to_string())
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to update source: {}", e)))?;

        Ok(LibrarySource {
            id,
            name,
            root_path: current.root_path,
            kind: current.kind,
            mode,
            availability: current.availability,
            last_scan_at: current.last_scan_at,
            scan_policy,
            created_at: current.created_at,
            updated_at: now,
        })
    }

    pub async fn remove(
        pool: &SqlitePool,
        id: Uuid,
        keep_catalog: bool,
    ) -> Result<(), AppError> {
        let id_str = id.to_string();
        if !keep_catalog {
            // Delete associated books and files if not keeping catalog
            let mut tx = pool.begin().await.map_err(|e| AppError::Storage(format!("Begin source removal failed: {e}")))?;
            sqlx::query("DELETE FROM library_sources WHERE id = ?")
                .bind(&id_str)
                .execute(&mut *tx)
                .await
                .map_err(|e| AppError::Storage(format!("Failed to remove source: {}", e)))?;
            sqlx::query("DELETE FROM books WHERE NOT EXISTS (SELECT 1 FROM book_files WHERE book_files.book_id = books.id)")
                .execute(&mut *tx).await
                .map_err(|e| AppError::Storage(format!("Failed to remove empty book records: {e}")))?;
            tx.commit().await.map_err(|e| AppError::Storage(format!("Commit source removal failed: {e}")))?;
        } else {
            let mut tx = pool.begin().await.map_err(|e| AppError::Storage(format!("Begin source detach failed: {e}")))?;
            sqlx::query("UPDATE library_sources SET detached = 1, availability = 'offline', updated_at = ? WHERE id = ?")
                .bind(Utc::now().to_rfc3339())
                .bind(&id_str)
                .execute(&mut *tx)
                .await
                .map_err(|e| AppError::Storage(format!("Failed to remove source: {}", e)))?;
            sqlx::query("UPDATE book_files SET status = 'inaccessible', updated_at = ? WHERE source_id = ?")
                .bind(Utc::now().to_rfc3339()).bind(&id_str).execute(&mut *tx).await
                .map_err(|e| AppError::Storage(format!("Failed to detach source files: {e}")))?;
            tx.commit().await.map_err(|e| AppError::Storage(format!("Commit source detach failed: {e}")))?;
        }
        Ok(())
    }
}
