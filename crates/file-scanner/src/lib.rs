use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use book_domain::errors::AppError;
use book_domain::models::{BookFormat, JobState, SourceAvailability};
use chrono::Utc;
use metadata_core::MetadataExtractor;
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
    last_progress_report: Mutex<Option<Instant>>,
}

impl FileScanner {
    pub fn new(pool: DbPool) -> Self {
        Self {
            pool,
            cancelled: Arc::new(AtomicBool::new(false)),
            last_progress_report: Mutex::new(None),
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

        // Cache existing identities once so repeat scans don't issue one SELECT per file.
        let existing_files = FileRepository::scan_index(&self.pool, source_id).await?;

        // 1. Collect all candidate book files
        let traversal_root = root_path.to_path_buf();
        let cancelled = self.cancelled.clone();
        let (file_entries, traversal_errors, was_cancelled) = tokio::task::spawn_blocking(move || {
            let mut file_entries = Vec::new();
            let mut traversal_errors = 0;
            for entry in WalkDir::new(traversal_root).into_iter() {
                if cancelled.load(Ordering::Relaxed) {
                    return (file_entries, traversal_errors, true);
                }

                let entry = match entry {
                    Ok(entry) => entry,
                    Err(error) => {
                        warn!("Could not enumerate source entry: {error}");
                        traversal_errors += 1;
                        continue;
                    }
                };
                if entry.file_type().is_file() {
                    let path = entry.path();
                    let format = BookFormat::from_path(path);
                    if format != BookFormat::Other {
                        file_entries.push((path.to_path_buf(), format));
                    }
                }
            }
            (file_entries, traversal_errors, false)
        })
        .await
        .map_err(|error| AppError::Internal(format!("Source traversal task failed: {error}")))?;

        if was_cancelled {
            JobRepository::update_job_progress(
                &self.pool,
                job_id,
                JobState::Cancelled,
                0,
                0,
                traversal_errors,
                Some("Scan cancelled by user"),
            )
            .await?;
            return Ok(());
        }

        let total_files = file_entries.len() as i32;
        info!("Found {} book files to process in source '{}'", total_files, source.name);
        JobRepository::update_job_progress(
            &self.pool,
            job_id,
            JobState::Running,
            0,
            total_files,
            traversal_errors,
            None,
        )
        .await?;

        fs::create_dir_all(&options.covers_dir).ok();

        let mut processed = 0;
        let mut errors = traversal_errors;
        let mut seen_relative_paths = Vec::with_capacity(file_entries.len());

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
            seen_relative_paths.push(rel_path.clone());

            if let Some(ref cb) = progress_cb {
                cb(processed, total_files, &rel_path);
            }

            // Extract metadata and file stats
            let metadata = match fs::metadata(&abs_path) {
                Ok(m) => m,
                Err(e) => {
                    warn!("Failed to read metadata for {:?}: {}", abs_path, e);
                    errors += 1;
                    processed += 1;
                    self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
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

            let existing = existing_files.get(&rel_path).copied();
            if existing.is_some_and(|(_, old_size, old_mtime, _)| old_size == size && old_mtime == mtime) {
                if existing.is_some_and(|(_, _, _, status)| status != book_domain::models::FileStatus::Available) {
                    FileRepository::mark_file_status(&self.pool, source_id, &rel_path, book_domain::models::FileStatus::Available).await?;
                }
                processed += 1;
                self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                continue;
            }

            // Extract metadata (a corrupt EPUB is an import failure, not an empty book).
            let parse_path = abs_path.clone();
            let parse_result = tokio::task::spawn_blocking(move || MetadataExtractor::extract(parse_path, format)).await;
            let parse_result = match parse_result {
                Ok(result) => result.map_err(|error| error.to_string()),
                Err(error) => Err(error.to_string()),
            };
            let extracted = match parse_result {
                Ok(metadata) => metadata,
                Err(parse_error) => {
                    warn!("Could not parse {:?}: {}", abs_path, parse_error);
                    errors += 1;
                    if existing.is_some() {
                        let _ = FileRepository::mark_file_status(&self.pool, source_id, &rel_path, book_domain::models::FileStatus::Corrupted).await;
                    }
                    processed += 1;
                    self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                    continue;
                }
            };

            let title = extracted
                .title
                .unwrap_or_else(|| abs_path.file_stem().and_then(|s| s.to_str()).unwrap_or("Untitled").to_string());

            // 1. Create or find logical book
            let book = if let Some((existing_book_id, _, _, _)) = existing {
                match BookRepository::get_book(&self.pool, existing_book_id).await {
                    Ok(Some(details)) => details.book,
                    Ok(None) => match BookRepository::create_or_find_by_title_author(&self.pool, &title, Some(&title), &extracted.authors).await {
                        Ok(book) => book,
                        Err(e) => {
                            error!("Failed to create/find book: {e}");
                            errors += 1;
                            processed += 1;
                            self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                            continue;
                        }
                    },
                    Err(e) => {
                        error!("Failed to reload file's book: {e}");
                        errors += 1;
                        processed += 1;
                        self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                        continue;
                    }
                }
            } else {
                let sibling = if extracted.authors.iter().all(|name| name.trim().is_empty()) {
                    BookRepository::find_authorless_sibling(&self.pool, source_id, &rel_path, hash.as_deref())
                        .await
                        .unwrap_or_else(|e| {
                            warn!("Could not look up a related book: {e}");
                            None
                        })
                } else {
                    None
                };
                let created = match sibling {
                    Some(book) => Ok(book),
                    None => BookRepository::create_or_find_by_title_author(&self.pool, &title, Some(&title), &extracted.authors).await,
                };
                match created {
                Ok(b) => b,
                Err(e) => {
                    error!("Failed to create/find book: {}", e);
                    errors += 1;
                    processed += 1;
                    self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                    continue;
                }
                }
            };

            if extracted.description.is_some()
                || extracted.language.is_some()
                || extracted.publisher.is_some()
                || extracted.published_at.is_some()
                || !extracted.identifiers.is_empty()
            {
                if let Err(e) = BookRepository::fill_missing_metadata(
                    &self.pool,
                    book.id,
                    extracted.description.as_deref(),
                    extracted.language.as_deref(),
                    extracted.publisher.as_deref(),
                    extracted.published_at.as_deref(),
                    &extracted.identifiers,
                )
                .await
                {
                    warn!("Could not store extracted metadata: {e}");
                    errors += 1;
                }
            }

            // 2. Save cover image if present
            if existing.is_none() {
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
            }

            // 3. Upsert BookFile record
            if let Err(e) = FileRepository::upsert(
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
            .await {
                error!("Could not add scanned file record: {e}");
                errors += 1;
                processed += 1;
                self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
                continue;
            }

            processed += 1;
            self.report_progress(job_id, processed, total_files, errors, &rel_path).await;
        }

        if traversal_errors == 0 {
            if let Err(e) = FileRepository::reconcile_source_paths(&self.pool, source_id, &seen_relative_paths).await {
                error!("Could not reconcile source files: {e}");
                errors += 1;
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

    async fn report_progress(&self, job_id: Uuid, processed: i32, total: i32, errors: i32, current_path: &str) {
        // The UI polls twice per second. Persist progress at most every 300 ms,
        // rather than writing one SQLite row for every rapidly scanned file.
        let should_report = match self.last_progress_report.lock() {
            Ok(mut last_report) => {
                let now = Instant::now();
                if last_report
                    .map(|last| now.duration_since(last) >= Duration::from_millis(300))
                    .unwrap_or(true)
                {
                    *last_report = Some(now);
                    true
                } else {
                    false
                }
            }
            Err(_) => true,
        };
        if !should_report {
            return;
        }

        if let Err(error) = JobRepository::update_job_progress(
            &self.pool,
            job_id,
            JobState::Running,
            processed,
            total,
            errors,
            Some(current_path),
        )
        .await
        {
            warn!("Could not publish progress for scan job {job_id}: {error}");
        }
    }
}
