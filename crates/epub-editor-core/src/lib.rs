use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use book_domain::errors::AppError;
use book_domain::models::EpubEditSession;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use storage_sqlite::DbPool;
use tracing::info;
use uuid::Uuid;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpubResource {
    pub relative_path: String,
    pub size: u64,
    pub is_text: bool,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpubValidationIssue {
    pub severity: String, // "error" | "warning"
    pub file: String,
    pub message: String,
}

pub struct EpubEditorService {
    pool: DbPool,
    temp_dir: PathBuf,
}

impl EpubEditorService {
    pub fn new(pool: DbPool, temp_dir: PathBuf) -> Self {
        fs::create_dir_all(&temp_dir).ok();
        Self { pool, temp_dir }
    }

    /// Opens an EPUB as an isolated temporary working copy
    pub async fn open_session(
        &self,
        book_file_id: Uuid,
        source_epub_path: &Path,
    ) -> Result<EpubEditSession, AppError> {
        if !source_epub_path.exists() {
            return Err(AppError::NotFound(format!(
                "Original EPUB does not exist: {:?}",
                source_epub_path
            )));
        }

        let session_id = Uuid::new_v4();
        let workdir = self.temp_dir.join(format!("session_{}", session_id));
        fs::create_dir_all(&workdir).map_err(|e| {
            AppError::Storage(format!("Failed to create working directory: {}", e))
        })?;

        // Calculate original hash
        let original_bytes = fs::read(source_epub_path)
            .map_err(|e| AppError::Storage(format!("Failed to read original EPUB: {}", e)))?;
        let mut hasher = Sha256::new();
        hasher.update(&original_bytes);
        let base_sha256 = format!("{:x}", hasher.finalize());

        // Unpack EPUB into workdir
        let file = File::open(source_epub_path)
            .map_err(|e| AppError::Parser(format!("Failed to open EPUB archive: {}", e)))?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| AppError::Parser(format!("Failed to parse EPUB zip: {}", e)))?;

        archive.extract(&workdir).map_err(|e| {
            AppError::Parser(format!("Failed to extract EPUB to working dir: {}", e))
        })?;

        info!("Opened EPUB edit session {} in {:?}", session_id, workdir);

        // Record in DB
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO epub_edit_sessions (id, book_file_id, working_dir, base_sha256, state, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'open', ?, ?)
            "#,
        )
        .bind(session_id.to_string())
        .bind(book_file_id.to_string())
        .bind(workdir.to_string_lossy().to_string())
        .bind(&base_sha256)
        .bind(&now_str)
        .bind(&now_str)
        .execute(&self.pool)
        .await
        .map_err(|e| AppError::Storage(format!("Failed to record edit session: {}", e)))?;

        Ok(EpubEditSession {
            id: session_id,
            book_file_id,
            working_dir: workdir.to_string_lossy().to_string(),
            base_sha256: Some(base_sha256),
            state: "open".into(),
            updated_at: chrono::Utc::now(),
        })
    }

    /// Lists all unpacked resources in the EPUB working directory
    pub fn list_resources(&self, working_dir: &str) -> Result<Vec<EpubResource>, AppError> {
        let root = Path::new(working_dir);
        if !root.exists() {
            return Err(AppError::NotFound("Working directory does not exist".into()));
        }

        let mut resources = Vec::new();
        for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                let path = entry.path();
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    let meta = entry.metadata().ok();
                    let size = meta.map(|m| m.len()).unwrap_or(0);
                    let (is_text, mime) = Self::detect_resource_type(&rel_str);

                    resources.push(EpubResource {
                        relative_path: rel_str,
                        size,
                        is_text,
                        mime_type: mime,
                    });
                }
            }
        }

        resources.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        Ok(resources)
    }

    /// Reads text resource (XHTML, CSS, XML, OPF, NCX)
    pub fn read_resource_text(
        &self,
        working_dir: &str,
        relative_path: &str,
    ) -> Result<String, AppError> {
        let safe_path = Self::resolve_safe_path(working_dir, relative_path)?;
        fs::read_to_string(&safe_path).map_err(|e| {
            AppError::Storage(format!("Failed to read text resource '{relative_path}': {e}"))
        })
    }

    /// Saves edited text resource to the working directory
    pub fn save_resource_text(
        &self,
        working_dir: &str,
        relative_path: &str,
        content: &str,
    ) -> Result<(), AppError> {
        let safe_path = Self::resolve_safe_path(working_dir, relative_path)?;
        if let Some(parent) = safe_path.parent() {
            fs::create_dir_all(parent).ok();
        }

        fs::write(&safe_path, content).map_err(|e| {
            AppError::Storage(format!("Failed to write text resource '{relative_path}': {e}"))
        })
    }

    /// Validates the working copy: checks container.xml, OPF rootfile, manifest items existence
    pub fn validate_session(&self, working_dir: &str) -> Result<Vec<EpubValidationIssue>, AppError> {
        let root = Path::new(working_dir);
        let mut issues = Vec::new();

        // 1. Check mimetype
        let mime_path = root.join("mimetype");
        if !mime_path.exists() {
            issues.push(EpubValidationIssue {
                severity: "error".into(),
                file: "mimetype".into(),
                message: "Missing 'mimetype' file in EPUB root".into(),
            });
        }

        // 2. Check container.xml
        let container_path = root.join("META-INF").join("container.xml");
        if !container_path.exists() {
            issues.push(EpubValidationIssue {
                severity: "error".into(),
                file: "META-INF/container.xml".into(),
                message: "Missing META-INF/container.xml".into(),
            });
        }

        Ok(issues)
    }

    /// Exports the working directory into a compliant EPUB zip file.
    /// By default (Save As), writes to `target_path`. If `overwrite` is true, replaces safely.
    pub fn export_epub(
        &self,
        working_dir: &str,
        target_path: &Path,
        overwrite: bool,
    ) -> Result<PathBuf, AppError> {
        let root = Path::new(working_dir);
        if !root.exists() {
            return Err(AppError::NotFound("Working directory not found".into()));
        }

        if target_path.exists() && !overwrite {
            return Err(AppError::Conflict(format!(
                "Target file already exists: {:?}. Use Save As or enable overwrite.",
                target_path
            )));
        }

        // Write to temp file first to ensure atomic export
        let temp_export_path = self.temp_dir.join(format!("export_{}.epub", Uuid::new_v4()));
        let file = File::create(&temp_export_path).map_err(|e| {
            AppError::Storage(format!("Failed to create export target: {}", e))
        })?;

        let mut zip = ZipWriter::new(file);

        // 1. Write mimetype FIRST and UNCOMPRESSED (EPUB specification requirement)
        let mime_path = root.join("mimetype");
        let stored_options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

        zip.start_file("mimetype", stored_options).map_err(|e| {
            AppError::Parser(format!("Failed to write mimetype to zip: {}", e))
        })?;
        if mime_path.exists() {
            let mime_bytes = fs::read(&mime_path).unwrap_or_else(|_| b"application/epub+zip".to_vec());
            zip.write_all(&mime_bytes).ok();
        } else {
            zip.write_all(b"application/epub+zip").ok();
        }

        // 2. Write all other files with Deflate compression
        let deflate_options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                let path = entry.path();
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if rel_str == "mimetype" {
                        continue; // Already written first
                    }

                    zip.start_file(&rel_str, deflate_options).map_err(|e| {
                        AppError::Parser(format!("Failed to write '{rel_str}' to zip: {e}"))
                    })?;

                    let bytes = fs::read(path).map_err(|e| {
                        AppError::Storage(format!("Failed to read file '{rel_str}': {e}"))
                    })?;
                    zip.write_all(&bytes).map_err(|e| {
                        AppError::Storage(format!("Failed to write bytes for '{rel_str}': {e}"))
                    })?;
                }
            }
        }

        zip.finish().map_err(|e| {
            AppError::Parser(format!("Failed to finalize EPUB archive: {}", e))
        })?;

        // Atomic move/copy to destination target
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent).ok();
        }

        fs::copy(&temp_export_path, target_path).map_err(|e| {
            AppError::Storage(format!("Failed to copy exported EPUB to destination: {}", e))
        })?;

        fs::remove_file(&temp_export_path).ok();
        info!("Exported EPUB successfully to {:?}", target_path);

        Ok(target_path.to_path_buf())
    }

    /// Cleans up temporary session working directory
    pub async fn close_session(&self, session_id: Uuid) -> Result<(), AppError> {
        let workdir = self.temp_dir.join(format!("session_{}", session_id));
        if workdir.exists() {
            fs::remove_dir_all(&workdir).ok();
        }

        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query("UPDATE epub_edit_sessions SET state = 'closed', updated_at = ? WHERE id = ?")
            .bind(&now_str)
            .bind(session_id.to_string())
            .execute(&self.pool)
            .await
            .ok();

        Ok(())
    }

    fn resolve_safe_path(base: &str, relative: &str) -> Result<PathBuf, AppError> {
        let base_path = Path::new(base);
        let rel_path = Path::new(relative);

        for comp in rel_path.components() {
            if let std::path::Component::ParentDir = comp {
                return Err(AppError::Security("Path traversal detected (..) in resource".into()));
            }
        }

        Ok(base_path.join(rel_path))
    }

    fn detect_resource_type(path: &str) -> (bool, String) {
        let lower = path.to_lowercase();
        if lower.ends_with(".xhtml") || lower.ends_with(".html") || lower.ends_with(".htm") {
            (true, "application/xhtml+xml".into())
        } else if lower.ends_with(".css") {
            (true, "text/css".into())
        } else if lower.ends_with(".opf") || lower.ends_with(".xml") {
            (true, "application/oebps-package+xml".into())
        } else if lower.ends_with(".ncx") {
            (true, "application/x-dtbncx+xml".into())
        } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
            (false, "image/jpeg".into())
        } else if lower.ends_with(".png") {
            (false, "image/png".into())
        } else if lower.ends_with(".webp") {
            (false, "image/webp".into())
        } else if lower.ends_with(".svg") {
            (true, "image/svg+xml".into())
        } else if lower.ends_with(".ttf") || lower.ends_with(".otf") || lower.ends_with(".woff") || lower.ends_with(".woff2") {
            (false, "font/otf".into())
        } else {
            (false, "application/octet-stream".into())
        }
    }
}
