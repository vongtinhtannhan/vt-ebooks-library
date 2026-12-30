use book_domain::errors::AppError;
use book_domain::models::{BookWithDetails, CreateSourceInput, ImportJob, LibrarySource, LibraryStats, UpdateBookInput, UpdateSourceInput};
use file_scanner::{FileScanner, ScanOptions};
use storage_sqlite::repositories::{BookRepository, JobRepository, SourceRepository};
use storage_sqlite::DbPool;
use std::path::PathBuf;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

pub struct LibraryService {
    pool: DbPool,
    covers_dir: PathBuf,
    scan_cancellations: Arc<Mutex<HashMap<Uuid, Arc<AtomicBool>>>>,
}

impl LibraryService {
    pub fn new(pool: DbPool, covers_dir: PathBuf) -> Self {
        Self { pool, covers_dir, scan_cancellations: Arc::new(Mutex::new(HashMap::new())) }
    }

    pub fn pool(&self) -> &DbPool {
        &self.pool
    }

    pub async fn add_source(&self, input: CreateSourceInput) -> Result<LibrarySource, AppError> {
        SourceRepository::create(&self.pool, input).await
    }

    pub async fn list_sources(&self) -> Result<Vec<LibrarySource>, AppError> {
        SourceRepository::list(&self.pool).await
    }

    pub async fn check_source(&self, source_id: Uuid) -> Result<LibrarySource, AppError> {
        let source = SourceRepository::get_by_id(&self.pool, source_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Source {} not found", source_id)))?;

        let availability = storage_sources::SourceStorage::check_availability(&source.root_path);
        SourceRepository::update_availability(&self.pool, source_id, availability).await?;

        let mut updated = source;
        updated.availability = availability;
        Ok(updated)
    }

    pub async fn update_source(&self, source_id: Uuid, input: UpdateSourceInput) -> Result<LibrarySource, AppError> {
        SourceRepository::update(&self.pool, source_id, input).await
    }

    pub async fn remove_source(&self, source_id: Uuid, keep_catalog: bool) -> Result<(), AppError> {
        SourceRepository::remove(&self.pool, source_id, keep_catalog).await
    }

    pub async fn start_scan(&self, source_id: Uuid) -> Result<ImportJob, AppError> {
        let job = JobRepository::create_import_job(&self.pool, source_id).await?;

        let scanner = FileScanner::new(self.pool.clone());
        let pool = self.pool.clone();
        let job_id = job.id;
        let covers_dir = self.covers_dir.clone();
        let cancellation = scanner.cancel_handle();
        self.scan_cancellations.lock()
            .map_err(|_| AppError::Internal("Scan cancellation registry is unavailable".into()))?
            .insert(job_id, cancellation);
        let cancellation_registry = self.scan_cancellations.clone();

        tokio::spawn(async move {
            let options = ScanOptions {
                calculate_hash: false,
                covers_dir,
            };
            if let Err(e) = scanner.scan_source(job_id, source_id, options, None).await {
                tracing::error!("Scan job {} failed: {}", job_id, e);
                if let Ok(Some(job)) = JobRepository::get_job(&pool, job_id).await {
                    if !matches!(job.state, book_domain::models::JobState::Completed | book_domain::models::JobState::Failed | book_domain::models::JobState::Cancelled) {
                        if let Err(update_error) = JobRepository::update_job_progress(
                            &pool,
                            job_id,
                            book_domain::models::JobState::Failed,
                            job.processed_files,
                            job.total_files,
                            job.error_count.saturating_add(1),
                            Some(&format!("Scan failed: {e}")),
                        ).await {
                            tracing::error!("Could not mark scan job {} as failed: {}", job_id, update_error);
                        }
                    }
                }
            }
            if let Ok(mut active) = cancellation_registry.lock() {
                active.remove(&job_id);
            }
        });

        Ok(job)
    }

    pub async fn get_job(&self, job_id: Uuid) -> Result<Option<ImportJob>, AppError> {
        JobRepository::get_job(&self.pool, job_id).await
    }

    pub fn cancel_scan(&self, job_id: Uuid) -> Result<bool, AppError> {
        let active = self.scan_cancellations.lock()
            .map_err(|_| AppError::Internal("Scan cancellation registry is unavailable".into()))?;
        if let Some(token) = active.get(&job_id) {
            token.store(true, Ordering::Relaxed);
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub async fn list_books(&self, limit: i64, offset: i64, search: Option<&str>, sort_by: Option<&str>, format: Option<&str>, reading_status: Option<&str>) -> Result<Vec<BookWithDetails>, AppError> {
        BookRepository::list_books(&self.pool, limit, offset, search, sort_by, format, reading_status).await
    }

    pub async fn get_stats(&self) -> Result<LibraryStats, AppError> {
        BookRepository::get_library_stats(&self.pool).await
    }

    pub async fn get_book(&self, book_id: Uuid) -> Result<Option<BookWithDetails>, AppError> {
        BookRepository::get_book(&self.pool, book_id).await
    }

    pub async fn update_book(&self, book_id: Uuid, patch: UpdateBookInput) -> Result<BookWithDetails, AppError> {
        BookRepository::update_book(&self.pool, book_id, patch).await
    }
}
