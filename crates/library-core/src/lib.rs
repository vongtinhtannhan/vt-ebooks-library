use book_domain::errors::AppError;
use book_domain::models::{BookWithDetails, CreateSourceInput, ImportJob, LibrarySource, UpdateBookInput, UpdateSourceInput};
use file_scanner::{FileScanner, ScanOptions};
use storage_sqlite::repositories::{BookRepository, JobRepository, SourceRepository};
use storage_sqlite::DbPool;
use std::path::PathBuf;
use uuid::Uuid;

pub struct LibraryService {
    pool: DbPool,
    covers_dir: PathBuf,
}

impl LibraryService {
    pub fn new(pool: DbPool, covers_dir: PathBuf) -> Self {
        Self { pool, covers_dir }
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
        let job_id = job.id;
        let covers_dir = self.covers_dir.clone();

        tokio::spawn(async move {
            let options = ScanOptions {
                calculate_hash: false,
                covers_dir,
            };
            if let Err(e) = scanner.scan_source(job_id, source_id, options, None).await {
                tracing::error!("Scan job {} failed: {}", job_id, e);
            }
        });

        Ok(job)
    }

    pub async fn get_job(&self, job_id: Uuid) -> Result<Option<ImportJob>, AppError> {
        JobRepository::get_job(&self.pool, job_id).await
    }

    pub async fn list_books(&self, limit: i64, offset: i64, search: Option<&str>) -> Result<Vec<BookWithDetails>, AppError> {
        BookRepository::list_books(&self.pool, limit, offset, search).await
    }

    pub async fn get_book(&self, book_id: Uuid) -> Result<Option<BookWithDetails>, AppError> {
        BookRepository::get_book(&self.pool, book_id).await
    }

    pub async fn update_book(&self, book_id: Uuid, patch: UpdateBookInput) -> Result<BookWithDetails, AppError> {
        BookRepository::update_book(&self.pool, book_id, patch).await
    }
}
