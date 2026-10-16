use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use book_domain::errors::AppError;
use book_domain::models::{BookFormat, JobState, SourceAvailability};
use chrono::Utc;
use metadata_core::{ExtractedMetadata, MetadataExtractor};
use sha2::{Digest, Sha256};
use storage_sqlite::repositories::{BookRepository, FileRepository, JobRepository, SourceRepository};
use storage_sqlite::DbPool;
use tracing::{error, info, warn};
use uuid::Uuid;
use walkdir::WalkDir;

pub struct ScanOptions {
    pub calculate_hash: bool,
    pub covers_dir: PathBuf,
}

pub struct FileScanner {
    pool: DbPool,
    cancelled: Arc<AtomicBool>,
}

impl FileScanner {
    pub fn new(pool: DbPool) -> Self {
        Self {
            pool,
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn cancel_handle(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub async fn scan_source(
        &self,
        job_id: Uuid,
        source_id: Uuid,
        options: ScanOptions,
        progress_cb: Option<Box<dyn Fn(i32, i32, &str) + Send + Sync>>,
    ) -> Result<(), AppError> {
        let source = SourceRepository::get_by_id(&self.pool, source_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Source {} not found", source_id)))?;

        let root_path = Path::new(&source.root_path);
        if !root_path.exists() || !root_path.is_dir() {
            SourceRepository::update_availability(&self.pool, source_id, SourceAvailability::Offline).await?;
            JobRepository::update_job_progress(
                &self.pool,
                job_id,
                JobState::Failed,
                0,
                0,
                1,
                Some("Source root path is inaccessible or offline"),
            )
            .await?;
            return Err(AppError::SourceInaccessible(format!(
                "Source path '{}' is inaccessible",
                source.root_path
            )));
        }

        SourceRepository::update_availability(&self.pool, source_id, SourceAvailability::Online).await?;
        JobRepository::update_job_progress(&self.pool, job_id, JobState::Running, 0, 0, 0, None).await?;

        // 1. Collect all candidate book files
        let mut file_entries = Vec::new();
        for entry in WalkDir::new(root_path).into_iter().filter_map(|e| e.ok()) {
            if self.cancelled.load(Ordering::Relaxed) {
                JobRepository::update_job_progress(
                    &self.pool,
                    job_id,
                    JobState::Cancelled,
                    0,
                    0,
                    0,
                    Some("Scan cancelled by user"),
                )
                .await?;
                return Ok(());
            }

            if entry.file_type().is_file() {
                let path = entry.path();
                if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                    let format = BookFormat::from_extension(ext);
                    if format != BookFormat::Other {
                        file_entries.push((path.to_path_buf(), format));
                    }
                }
            }
        }

        let total_files = file_entries.len() as i32;
        info!("Found {} book files to process in source '{}'", total_files, source.name);

        fs::create_dir_all(&options.covers_dir).ok();

        let mut processed = 0;
        let mut errors = 0;

        for (abs_path, format) in file_entries {
            if self.cancelled.load(Ordering::Relaxed) {
                JobRepository::update_job_progress(
                    &self.pool,
                    job_id,
                    JobState::Cancelled,
                    processed,
                    total_files,
                    errors,
                    Some("Scan cancelled"),
                )
                .await?;
                return Ok(());
            }

            let rel_path = match abs_path.strip_prefix(root_path) {
                Ok(p) => p.to_string_lossy().replace('\\', "/"),
                Err(_) => abs_path.to_string_lossy().replace('\\', "/"),
            };

            if let Some(ref cb) = progress_cb {
                cb(processed, total_files, &rel_path);
            }

            // Extract metadata and file stats
            let metadata = match fs::metadata(&abs_path) {
                Ok(m) => m,
                Err(e) => {
                    warn!("Failed to read metadata for {:?}: {}", abs_path, e);
                    errors += 1;
                    continue;
                }
            };

            let size = metadata.len() as i64;
            let mtime = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);

            let hash = if options.calculate_hash {
                Self::calculate_file_hash(&abs_path).ok()
            } else {
                None
            };

            // Extract book metadata (title, author, cover)
            let extracted = MetadataExtractor::extract(&abs_path, format)
                .unwrap_or_else(|_| ExtractedMetadata::default());

            let title = extracted
                .title
                .unwrap_or_else(|| abs_path.file_stem().and_then(|s| s.to_str()).unwrap_or("Untitled").to_string());

            // 1. Create or find logical book
            let book = match BookRepository::create_or_find_by_title_author(
                &self.pool,
                &title,
                Some(&title),
                &extracted.authors,
            )
            .await
            {
                Ok(b) => b,
                Err(e) => {
                    error!("Failed to create/find book: {}", e);
                    errors += 1;
                    continue;
                }
            };

            // 2. Save cover image if present
            if let Some(cover_bytes) = extracted.cover_image_bytes {
                let cover_ext = match extracted.cover_mime_type.as_deref() {
                    Some("image/png") => "png",
                    Some("image/webp") => "webp",
                    _ => "jpg",
                };
                let cover_filename = format!("{}.{}", book.id, cover_ext);
                let cover_path = options.covers_dir.join(&cover_filename);
                if fs::write(&cover_path, cover_bytes).is_ok() {
                    let _ = BookRepository::upsert_cover(
                        &self.pool,
                        book.id,
                        &cover_path.to_string_lossy(),
                        "extracted",
                    )
                    .await;
                }
            }

            // 3. Upsert BookFile record
            let _ = FileRepository::upsert(
                &self.pool,
                book.id,
                source_id,
                &rel_path,
                format,
                size,
                mtime,
                hash.as_deref(),
                Some("scanner"),
            )
            .await;

            processed += 1;

            if processed % 10 == 0 || processed == total_files {
                JobRepository::update_job_progress(
                    &self.pool,
                    job_id,
                    JobState::Running,
                    processed,
                    total_files,
                    errors,
                    Some(&rel_path),
                )
                .await
                .ok();
            }
        }

        // Finalize job
        JobRepository::update_job_progress(
            &self.pool,
            job_id,
            JobState::Completed,
            processed,
            total_files,
            errors,
            Some("Scan completed"),
        )
        .await?;

        SourceRepository::update_last_scan(&self.pool, source_id, Utc::now()).await?;

        Ok(())
    }

    fn calculate_file_hash(path: &Path) -> Result<String, AppError> {
        let mut file = fs::File::open(path)
            .map_err(|e| AppError::Storage(format!("Open file for hash failed: {}", e)))?;
        let mut hasher = Sha256::new();
        std::io::copy(&mut file, &mut hasher)
            .map_err(|e| AppError::Storage(format!("Hash file failed: {}", e)))?;
        Ok(format!("{:x}", hasher.finalize()))
    }
}
