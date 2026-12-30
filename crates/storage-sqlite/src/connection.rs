use std::path::Path;
use std::str::FromStr;
use std::time::Duration;
use book_domain::errors::AppError;
use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Pool, Sqlite};
use unicode_normalization::UnicodeNormalization;

pub(crate) fn unicode_key(value: &str) -> String {
    value.trim().nfc().collect::<String>().to_lowercase().nfc().collect()
}

fn unicode_options(options: SqliteConnectOptions) -> SqliteConnectOptions {
    // Register on every pooled connection; existing rows need no destructive migration.
    options.collation("UNICODE_NOCASE", |left, right| unicode_key(left).cmp(&unicode_key(right)))
}

pub type DbPool = Pool<Sqlite>;

pub async fn init_db<P: AsRef<Path>>(db_path: P) -> Result<DbPool, AppError> {
    let path = db_path.as_ref();
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            std::fs::create_dir_all(parent)
                .map_err(|e| AppError::Storage(format!("Failed to create DB directory: {}", e)))?;
        }
    }

    let connection_string = format!("sqlite://{}", path.to_string_lossy());
    let options = SqliteConnectOptions::from_str(&connection_string)
        .map_err(|e| AppError::Storage(format!("Invalid SQLite path: {}", e)))?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(Duration::from_secs(5))
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(10))
        .connect_with(unicode_options(options))
        .await
        .map_err(|e| AppError::Storage(format!("Failed to connect to SQLite: {}", e)))?;

    run_migrations(&pool).await?;

    Ok(pool)
}

pub async fn init_in_memory_db() -> Result<DbPool, AppError> {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")
        .map_err(|e| AppError::Storage(format!("Invalid SQLite in-memory path: {}", e)))?
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(unicode_options(options))
        .await
        .map_err(|e| AppError::Storage(format!("Failed to connect to in-memory SQLite: {}", e)))?;

    run_migrations(&pool).await?;

    Ok(pool)
}

pub async fn run_migrations(pool: &DbPool) -> Result<(), AppError> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)",
    )
    .execute(pool)
    .await
    .map_err(|e| AppError::Storage(format!("Failed to initialize migration history: {e}")))?;

    let migrations: &[(i64, &str, &str)] = &[
        (1, "001_init.sql", include_str!("../../../migrations/001_init.sql")),
        (2, "002_search.sql", include_str!("../../../migrations/002_search.sql")),
        (3, "003_conversion.sql", include_str!("../../../migrations/003_conversion.sql")),
        (4, "004_remote_catalogs.sql", include_str!("../../../migrations/004_remote_catalogs.sql")),
        (5, "005_epub_studio.sql", include_str!("../../../migrations/005_epub_studio.sql")),
        (6, "006_backup.sql", include_str!("../../../migrations/006_backup.sql")),
        (7, "007_reliability.sql", include_str!("../../../migrations/007_reliability.sql")),
        (8, "008_external_reader_state.sql", include_str!("../../../migrations/008_external_reader_state.sql")),
        (9, "009_epub_annotations.sql", include_str!("../../../migrations/009_epub_annotations.sql")),
        (10, "010_content_index.sql", include_str!("../../../migrations/010_content_index.sql")),
        (11, "011_reading_sync.sql", include_str!("../../../migrations/011_reading_sync.sql")),
        (12, "012_curation.sql", include_str!("../../../migrations/012_curation.sql")),
    ];

    for (version, name, sql) in migrations {
        let checksum = format!("{:x}", Sha256::digest(sql.as_bytes()));
        let mut tx = pool.begin().await.map_err(|e| AppError::Storage(format!("Failed to begin {name}: {e}")))?;
        let applied: Option<String> = sqlx::query_scalar("SELECT checksum FROM schema_migrations WHERE version = ?")
            .bind(version)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to inspect {name}: {e}")))?;

        if let Some(applied_checksum) = applied {
            if applied_checksum != checksum {
                return Err(AppError::Storage(format!("Migration checksum mismatch for {name}")));
            }
            tx.rollback().await.ok();
            continue;
        }

        sqlx::raw_sql(sql)
            .execute(&mut *tx)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to run {name}: {e}")))?;
        sqlx::query("INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, ?, ?)")
            .bind(version)
            .bind(checksum)
            .bind(chrono::Utc::now().to_rfc3339())
            .execute(&mut *tx)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to record {name}: {e}")))?;
        tx.commit().await.map_err(|e| AppError::Storage(format!("Failed to commit {name}: {e}")))?;
    }

    Ok(())
}
