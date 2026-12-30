use book_domain::errors::AppError;
use book_domain::models::RemoteCatalog;
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

pub struct CatalogRepository;

impl CatalogRepository {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<RemoteCatalog>, AppError> {
        let rows = sqlx::query(
            "SELECT id, title, base_url, opds_version, auth_ref, etag, last_checked_at, status, created_at FROM remote_catalogs ORDER BY title ASC"
        )
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("List catalogs failed: {}", e)))?;

        let mut list = Vec::new();
        for row in rows {
            let id_str: String = row.get("id");
            let id = Uuid::parse_str(&id_str)
                .map_err(|e| AppError::Storage(format!("Invalid UUID: {}", e)))?;
            let title: String = row.get("title");
            let base_url: String = row.get("base_url");
            let opds_version: String = row.get("opds_version");
            let auth_ref: Option<String> = row.get("auth_ref");
            let etag: Option<String> = row.get("etag");
            let last_checked_str: Option<String> = row.get("last_checked_at");
            let status: String = row.get("status");
            let created_str: String = row.get("created_at");

            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());
            let last_checked_at = last_checked_str.and_then(|s| {
                DateTime::parse_from_rfc3339(&s)
                    .ok()
                    .map(|dt| dt.with_timezone(&Utc))
            });

            list.push(RemoteCatalog {
                id,
                title,
                base_url,
                opds_version,
                auth_ref,
                etag,
                last_checked_at,
                status,
                created_at,
            });
        }

        Ok(list)
    }

    pub async fn create(
        pool: &SqlitePool,
        title: &str,
        base_url: &str,
        opds_version: &str,
        auth_ref: Option<&str>,
    ) -> Result<RemoteCatalog, AppError> {
        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query(
            r#"
            INSERT INTO remote_catalogs (id, title, base_url, opds_version, auth_ref, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?)
            "#,
        )
        .bind(id.to_string())
        .bind(title)
        .bind(base_url)
        .bind(opds_version)
        .bind(auth_ref)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Insert catalog failed: {}", e)))?;

        Ok(RemoteCatalog {
            id,
            title: title.to_string(),
            base_url: base_url.to_string(),
            opds_version: opds_version.to_string(),
            auth_ref: auth_ref.map(|s| s.to_string()),
            etag: None,
            last_checked_at: Some(now),
            status: "active".into(),
            created_at: now,
        })
    }

    pub async fn remove(pool: &SqlitePool, catalog_id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM remote_catalogs WHERE id = ?")
            .bind(catalog_id.to_string())
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Remove catalog failed: {}", e)))?;

        Ok(())
    }
}
