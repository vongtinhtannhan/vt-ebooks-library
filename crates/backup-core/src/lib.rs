use std::path::{Path, PathBuf};
use std::fs;
use book_domain::errors::AppError;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use storage_sqlite::DbPool;
use uuid::Uuid;
use tokio::io::AsyncReadExt;

mod reading_sync;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudSyncConfig {
    pub provider: String, // "webdav" | "local_folder"
    pub endpoint_url: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub target_folder: Option<String>,
    pub auto_sync_on_exit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub success: bool,
    pub bytes_synced: u64,
    pub message: String,
    pub timestamp: String,
}

pub struct BackupService {
    app_data_dir: PathBuf,
    reading_sync_lock: tokio::sync::Mutex<()>,
}

impl BackupService {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self { app_data_dir, reading_sync_lock: tokio::sync::Mutex::new(()) }
    }

    /// Backup local database to a target folder (for OneDrive, Google Drive sync folder or local external backup)
    pub async fn backup_to_folder(&self, pool: &DbPool, destination_folder: &Path) -> Result<SyncResult, AppError> {
        let db_path = self.app_data_dir.join("library.db");
        if !db_path.exists() {
            return Err(AppError::NotFound("Database file not found".into()));
        }

        if !destination_folder.exists() {
            fs::create_dir_all(destination_folder).map_err(|e| {
                AppError::Storage(format!("Failed to create backup target directory: {}", e))
            })?;
        }

        let snapshot = self.create_snapshot(pool).await?;
        let target_file = destination_folder.join("vt_library_backup.db");
        let staged = destination_folder.join(format!(".vt_library_backup.{}.tmp", Uuid::new_v4()));
        let copy_result = fs::copy(&snapshot, &staged)
            .map_err(|e| AppError::Storage(format!("Failed to stage database snapshot: {e}")))
            .and_then(|_| atomic_replace(&staged, &target_file));
        let _ = fs::remove_file(&snapshot);
        copy_result?;

        let metadata = fs::metadata(&target_file).map_err(|e| AppError::Storage(e.to_string()))?;

        Ok(SyncResult {
            success: true,
            bytes_synced: metadata.len(),
            message: format!("Đã đồng bộ sao lưu thành công vào: {}", target_file.display()),
            timestamp: chrono::Utc::now().to_rfc3339(),
        })
    }

    /// Restore local database from a backup file (Google Drive / OneDrive / Local)
    pub async fn restore_from_file(&self, pool: &DbPool, backup_file: &Path) -> Result<SyncResult, AppError> {
        if !backup_file.exists() {
            return Err(AppError::NotFound(format!("Backup file not found at: {}", backup_file.display())));
        }

        validate_database(backup_file).await?;
        let metadata = fs::metadata(backup_file).map_err(|e| AppError::Storage(e.to_string()))?;
        let current_snapshot = self.create_snapshot(pool).await?;
        let rollback_path = self.app_data_dir.join(format!("library.pre-restore-{}.db", chrono::Utc::now().format("%Y%m%dT%H%M%SZ")));
        fs::rename(&current_snapshot, &rollback_path)
            .map_err(|e| AppError::Storage(format!("Could not preserve the current database: {e}")))?;
        let pending = self.app_data_dir.join("library.db.restore-pending");
        let staged = self.app_data_dir.join(format!("library.db.restore-{}.tmp", Uuid::new_v4()));
        fs::copy(backup_file, &staged).map_err(|e| AppError::Storage(format!("Could not stage restore file: {e}")))?;
        fs::rename(&staged, &pending).map_err(|e| {
            let _ = fs::remove_file(&staged);
            AppError::Storage(format!("Could not schedule database restore: {e}"))
        })?;

        Ok(SyncResult {
            success: true,
            bytes_synced: metadata.len(),
            message: format!("Đã xác thực và lên lịch khôi phục. Hãy khởi động lại ứng dụng để áp dụng; bản hiện tại được giữ tại {}", rollback_path.display()),
            timestamp: chrono::Utc::now().to_rfc3339(),
        })
    }

    /// Upload database to WebDAV server (e.g. Nextcloud, Koofr, Box)
    pub async fn sync_webdav(
        &self,
        pool: &DbPool,
        endpoint_url: &str,
        username: &str,
        password: &str,
    ) -> Result<SyncResult, AppError> {
        let db_path = self.app_data_dir.join("library.db");
        if !db_path.exists() {
            return Err(AppError::NotFound("Database file not found".into()));
        }

        let parsed = reqwest::Url::parse(endpoint_url).map_err(|e| AppError::Validation(format!("Invalid WebDAV URL: {e}")))?;
        if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
            return Err(AppError::Security("WebDAV requires an HTTPS URL without embedded credentials".into()));
        }
        let snapshot = self.create_snapshot(pool).await?;
        let snapshot_size = fs::metadata(&snapshot).map_err(|e| AppError::Storage(e.to_string()))?.len();
        let snapshot_file = tokio::fs::File::open(&snapshot).await.map_err(|e| AppError::Storage(e.to_string()))?;
        let stream = futures::stream::try_unfold(snapshot_file, |mut file| async move {
            let mut buffer = vec![0_u8; 64 * 1024];
            let count = file.read(&mut buffer).await?;
            if count == 0 { return Ok::<Option<(Vec<u8>, tokio::fs::File)>, std::io::Error>(None); }
            buffer.truncate(count);
            Ok(Some((buffer, file)))
        });

        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| AppError::Internal(format!("Could not configure WebDAV client: {e}")))?;
        let target_url = if endpoint_url.ends_with('/') {
            format!("{}library_backup.db", endpoint_url)
        } else {
            format!("{}/library_backup.db", endpoint_url)
        };

        let response = client
            .put(&target_url)
            .basic_auth(username, Some(password))
            .header(reqwest::header::CONTENT_LENGTH, snapshot_size)
            .body(reqwest::Body::wrap_stream(stream))
            .send()
            .await;
        let _ = fs::remove_file(&snapshot);
        let response = response.map_err(|e| AppError::Storage(format!("WebDAV connection failed: {}", e)))?;

        if response.status().is_success() {
            Ok(SyncResult {
                success: true,
                bytes_synced: snapshot_size,
                message: "Đã tải snapshot cơ sở dữ liệu lên WebDAV an toàn.".into(),
                timestamp: chrono::Utc::now().to_rfc3339(),
            })
        } else {
            Err(AppError::Storage(format!(
                "WebDAV upload error, HTTP status: {}",
                response.status()
            )))
        }
    }

    fn backups_dir(&self) -> PathBuf {
        self.app_data_dir.join("backups")
    }

    /// Names of the automatic backups, newest first.
    pub fn list_backups(&self) -> Result<Vec<String>, AppError> {
        let Ok(entries) = fs::read_dir(self.backups_dir()) else { return Ok(Vec::new()) };
        let mut names: Vec<String> = entries.flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| name.starts_with("library-") && name.ends_with(".db"))
            .collect();
        names.sort_by(|a, b| b.cmp(a));
        Ok(names)
    }

    pub fn backup_path(&self, name: &str) -> Result<PathBuf, AppError> {
        if !self.list_backups()?.iter().any(|known| known == name) {
            return Err(AppError::NotFound("No such backup".into()));
        }
        Ok(self.backups_dir().join(name))
    }

    /// Takes a snapshot unless one younger than `min_age` exists, then keeps the `keep` newest.
    pub async fn auto_backup(&self, pool: &DbPool, keep: usize, min_age: std::time::Duration) -> Result<Option<PathBuf>, AppError> {
        let directory = self.backups_dir();
        fs::create_dir_all(&directory).map_err(|e| AppError::Storage(format!("Cannot create the backup folder: {e}")))?;
        if let Some(newest) = self.list_backups()?.first() {
            let age = fs::metadata(directory.join(newest)).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
            if age.is_some_and(|age| age < min_age) {
                return Ok(None);
            }
        }
        let snapshot = self.create_snapshot(pool).await?;
        let target = directory.join(format!("library-{}.db", chrono::Utc::now().format("%Y%m%d-%H%M%S%.3f")));
        fs::rename(&snapshot, &target).map_err(|e| AppError::Storage(format!("Cannot store the backup: {e}")))?;
        for old in self.list_backups()?.into_iter().skip(keep.max(1)) {
            let _ = fs::remove_file(directory.join(old));
        }
        Ok(Some(target))
    }

    async fn create_snapshot(&self, pool: &DbPool) -> Result<PathBuf, AppError> {
        let snapshot = self.app_data_dir.join(format!("library.snapshot.{}.db", Uuid::new_v4()));
        sqlx::query("VACUUM INTO ?")
            .bind(snapshot.to_string_lossy().to_string())
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Could not create consistent SQLite snapshot: {e}")))?;
        validate_database(&snapshot).await?;
        Ok(snapshot)
    }

    pub async fn recover_staged_restore(app_data_dir: &Path) -> Result<(), AppError> {
        let pending = app_data_dir.join("library.db.restore-pending");
        if !pending.exists() { return Ok(()); }
        validate_database(&pending).await?;
        let database = app_data_dir.join("library.db");
        let rollback = app_data_dir.join(format!("library.pre-restore-{}.db", chrono::Utc::now().format("%Y%m%dT%H%M%SZ")));
        if database.exists() {
            fs::rename(&database, &rollback).map_err(|e| AppError::Storage(format!("Could not preserve database before restore: {e}")))?;
        }
        let wal = app_data_dir.join("library.db-wal");
        let shm = app_data_dir.join("library.db-shm");
        let _ = fs::remove_file(wal);
        let _ = fs::remove_file(shm);
        if let Err(error) = fs::rename(&pending, &database) {
            if rollback.exists() { let _ = fs::rename(&rollback, &database); }
            return Err(AppError::Storage(format!("Could not apply staged restore: {error}")));
        }
        Ok(())
    }
}

async fn validate_database(path: &Path) -> Result<(), AppError> {
    let options = SqliteConnectOptions::new().filename(path).read_only(true).create_if_missing(false);
    let pool = SqlitePoolOptions::new().max_connections(1).connect_with(options).await
        .map_err(|e| AppError::Validation(format!("Backup is not a readable SQLite database: {e}")))?;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check").fetch_one(&pool).await
        .map_err(|e| AppError::Validation(format!("Backup integrity check failed: {e}")))?;
    if integrity != "ok" {
        pool.close().await;
        return Err(AppError::Validation(format!("Backup database integrity check returned: {integrity}")));
    }
    let has_library_schema: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='library_sources'")
        .fetch_one(&pool).await.map_err(|e| AppError::Validation(format!("Backup schema validation failed: {e}")))?;
    pool.close().await;
    if has_library_schema != 1 { return Err(AppError::Validation("Backup does not contain the library schema".into())); }
    Ok(())
}

fn atomic_replace(staged: &Path, target: &Path) -> Result<(), AppError> {
    let rollback = target.with_extension(format!("backup-{}.old", Uuid::new_v4()));
    let had_target = target.exists();
    if had_target {
        fs::rename(target, &rollback).map_err(|e| AppError::Storage(format!("Could not preserve existing backup: {e}")))?;
    }
    if let Err(error) = fs::rename(staged, target) {
        if had_target { let _ = fs::rename(&rollback, target); }
        return Err(AppError::Storage(format!("Could not install new backup: {error}")));
    }
    if had_target { let _ = fs::remove_file(rollback); }
    Ok(())
}

#[cfg(test)]
mod auto_backup_tests {
    use super::BackupService;
    use std::time::Duration;

    #[tokio::test]
    async fn automatic_backups_are_spaced_out_and_only_the_newest_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let pool = storage_sqlite::init_db(dir.path().join("library.db")).await.unwrap();
        let service = BackupService::new(dir.path().to_path_buf());

        assert!(service.auto_backup(&pool, 2, Duration::from_secs(3600)).await.unwrap().is_some());
        assert!(service.auto_backup(&pool, 2, Duration::from_secs(3600)).await.unwrap().is_none(), "too soon");
        for _ in 0..3 {
            service.auto_backup(&pool, 2, Duration::ZERO).await.unwrap();
        }

        let names = service.list_backups().unwrap();
        assert_eq!(names.len(), 2);
        assert!(names[0] > names[1], "newest first");
        assert!(service.backup_path(&names[0]).unwrap().is_file());
        assert!(service.backup_path("../library.db").is_err());
    }
}
