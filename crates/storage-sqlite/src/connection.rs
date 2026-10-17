use std::path::Path;
use std::str::FromStr;
use std::time::Duration;
use book_domain::errors::AppError;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Pool, Sqlite};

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
        .connect_with(options)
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
        .connect_with(options)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to connect to in-memory SQLite: {}", e)))?;

    run_migrations(&pool).await?;

    Ok(pool)
}

pub async fn run_migrations(pool: &DbPool) -> Result<(), AppError> {
    let init_sql = include_str!("../../../migrations/001_init.sql");
    sqlx::raw_sql(init_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 001_init.sql migration: {}", e)))?;

    let search_sql = include_str!("../../../migrations/002_search.sql");
    sqlx::raw_sql(search_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 002_search.sql migration: {}", e)))?;

    let conv_sql = include_str!("../../../migrations/003_conversion.sql");
    sqlx::raw_sql(conv_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 003_conversion.sql migration: {}", e)))?;

    let opds_sql = include_str!("../../../migrations/004_remote_catalogs.sql");
    sqlx::raw_sql(opds_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 004_remote_catalogs.sql migration: {}", e)))?;

    let studio_sql = include_str!("../../../migrations/005_epub_studio.sql");
    sqlx::raw_sql(studio_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 005_epub_studio.sql migration: {}", e)))?;

    let backup_sql = include_str!("../../../migrations/006_backup.sql");
    sqlx::raw_sql(backup_sql)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to run 006_backup.sql migration: {}", e)))?;

    Ok(())
}
