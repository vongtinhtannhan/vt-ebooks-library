use std::path::PathBuf;
use book_domain::errors::AppError;
use book_domain::models::{Annotation, BookFile, ReadingProgress, SaveProgressInput, UpsertAnnotationInput};
use storage_sources::SourceStorage;
use storage_sqlite::repositories::{FileRepository, ReadingRepository, SourceRepository};
use storage_sqlite::DbPool;
use uuid::Uuid;

pub mod comic;
pub mod documents;

pub struct ReadingService {
    pool: DbPool,
}

impl ReadingService {
    pub fn new(pool: DbPool) -> Self {
        Self { pool }
    }

    /// Prepares a book file for reading by validating its existence and resolving its absolute path safely.
    pub async fn prepare(&self, book_file_id: Uuid) -> Result<(BookFile, PathBuf), AppError> {
        let file = FileRepository::get_by_id(&self.pool, book_file_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Book file {} not found", book_file_id)))?;

        let source = SourceRepository::get_by_id(&self.pool, file.source_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Source {} not found", file.source_id)))?;

        let full_path = SourceStorage::resolve_safe_path(&source.root_path, &file.relative_path)?;

        if !full_path.exists() {
            return Err(AppError::SourceInaccessible(format!(
                "Book file does not exist at path: {:?}",
                full_path
            )));
        }

        Ok((file, full_path))
    }

    pub async fn get_progress(&self, book_file_id: Uuid) -> Result<Option<ReadingProgress>, AppError> {
        ReadingRepository::get_progress(&self.pool, book_file_id).await
    }

    pub async fn save_progress(&self, input: SaveProgressInput) -> Result<ReadingProgress, AppError> {
        ReadingRepository::save_progress(&self.pool, input).await
    }

    pub async fn list_annotations(&self, book_file_id: Uuid) -> Result<Vec<Annotation>, AppError> {
        ReadingRepository::list_annotations(&self.pool, book_file_id).await
    }

    pub async fn upsert_annotation(&self, input: UpsertAnnotationInput) -> Result<Annotation, AppError> {
        ReadingRepository::upsert_annotation(&self.pool, input).await
    }

    pub async fn delete_annotation(&self, book_file_id: Uuid, id: Uuid) -> Result<(), AppError> {
        ReadingRepository::delete_annotation(&self.pool, book_file_id, id).await
    }
}
