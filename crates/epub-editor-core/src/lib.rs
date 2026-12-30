use std::fs::{self, File};
use std::io::{Read, Write};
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
use quick_xml::events::Event;
use quick_xml::Reader;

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
    const MAX_ARCHIVE_ENTRIES: usize = 10_000;
    const MAX_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
    const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
    const MAX_TEXT_BYTES: u64 = 16 * 1024 * 1024;
    pub fn new(pool: DbPool, temp_dir: PathBuf) -> Self {
        fs::create_dir_all(&temp_dir).ok();
        Self { pool, temp_dir }
    }

    /// Removes working copies left behind by a crash or a forced quit. Call only at startup,
    /// before any editing session exists.
    pub fn cleanup_stale_sessions(&self) {
        let Ok(entries) = fs::read_dir(&self.temp_dir) else { return };
        for entry in entries.filter_map(Result::ok) {
            let is_session = entry.file_name().to_string_lossy()
                .strip_prefix("session_")
                .is_some_and(|id| Uuid::parse_str(id).is_ok());
            if is_session && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                if let Err(error) = fs::remove_dir_all(entry.path()) {
                    tracing::warn!("Could not remove stale editor session: {error}");
                }
            }
        }
    }

    /// Reads any resource (used for images in the preview)
    pub fn read_resource_bytes(&self, working_dir: &str, relative_path: &str) -> Result<Vec<u8>, AppError> {
        let safe_path = Self::resolve_safe_path(working_dir, relative_path)?;
        if fs::metadata(&safe_path).map_err(|e| AppError::Storage(e.to_string()))?.len() > Self::MAX_TEXT_BYTES {
            return Err(AppError::Validation("Resource exceeds the 16 MiB preview limit".into()));
        }
        fs::read(&safe_path).map_err(|e| AppError::Storage(format!("Failed to read resource '{relative_path}': {e}")))
    }

    pub async fn session_working_dir(&self, session_id: Uuid) -> Result<String, AppError> {
        let row = sqlx::query("SELECT working_dir, state FROM epub_edit_sessions WHERE id = ?")
            .bind(session_id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to load editor session: {e}")))?
            .ok_or_else(|| AppError::NotFound("Editor session not found".into()))?;
        let state: String = sqlx::Row::get(&row, "state");
        if state != "open" {
            return Err(AppError::Security("Editor session is closed".into()));
        }
        let stored: String = sqlx::Row::get(&row, "working_dir");
        let expected = self.temp_dir.join(format!("session_{session_id}"));
        let canonical_expected = expected.canonicalize()
            .map_err(|e| AppError::Storage(format!("Editor session directory is unavailable: {e}")))?;
        let canonical_stored = Path::new(&stored).canonicalize()
            .map_err(|e| AppError::Security(format!("Editor session path is invalid: {e}")))?;
        if canonical_stored != canonical_expected || !canonical_stored.starts_with(self.temp_dir.canonicalize().map_err(|e| AppError::Storage(e.to_string()))?) {
            return Err(AppError::Security("Editor session path is outside the application workspace".into()));
        }
        Ok(canonical_stored.to_string_lossy().to_string())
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

        let source_size = fs::metadata(source_epub_path).map_err(|e| AppError::Storage(e.to_string()))?.len();
        if source_size > Self::MAX_TOTAL_BYTES {
            return Err(AppError::Validation("EPUB exceeds the 512 MiB editor limit".into()));
        }
        // Calculate original hash without loading the full archive into memory.
        let mut hasher = Sha256::new();
        let mut source_for_hash = File::open(source_epub_path).map_err(|e| AppError::Storage(e.to_string()))?;
        let mut hash_buffer = [0_u8; 64 * 1024];
        loop {
            let count = source_for_hash.read(&mut hash_buffer).map_err(|e| AppError::Storage(e.to_string()))?;
            if count == 0 { break; }
            hasher.update(&hash_buffer[..count]);
        }
        let base_sha256 = format!("{:x}", hasher.finalize());

        // Unpack EPUB into workdir
        let file = File::open(source_epub_path)
            .map_err(|e| AppError::Parser(format!("Failed to open EPUB archive: {}", e)))?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| AppError::Parser(format!("Failed to parse EPUB zip: {}", e)))?;

        if archive.len() > Self::MAX_ARCHIVE_ENTRIES {
            return Err(AppError::Validation("EPUB contains too many archive entries".into()));
        }
        let mut expanded_size = 0_u64;
        for index in 0..archive.len() {
            let entry = archive.by_index(index).map_err(|e| AppError::Parser(format!("Invalid EPUB entry: {e}")))?;
            if entry.enclosed_name().is_none() || entry.size() > Self::MAX_ENTRY_BYTES
                || entry.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000)
            {
                return Err(AppError::Security("EPUB contains an unsafe, linked, or oversized archive entry".into()));
            }
            if (entry.compressed_size() == 0 && entry.size() > 0)
                || (entry.compressed_size() > 0 && entry.size() / entry.compressed_size() > 200)
            {
                return Err(AppError::Validation("EPUB entry compression ratio exceeds the safe limit".into()));
            }
            expanded_size = expanded_size.saturating_add(entry.size());
            if expanded_size > Self::MAX_TOTAL_BYTES {
                return Err(AppError::Validation("EPUB expands beyond the 512 MiB editor limit".into()));
            }
        }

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
                    if resources.len() > Self::MAX_ARCHIVE_ENTRIES {
                        return Err(AppError::Validation("EPUB session contains too many resources".into()));
                    }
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
        if fs::metadata(&safe_path).map_err(|e| AppError::Storage(e.to_string()))?.len() > Self::MAX_TEXT_BYTES {
            return Err(AppError::Validation("Text resource exceeds the 16 MiB editor limit".into()));
        }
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
        if content.len() as u64 > Self::MAX_TEXT_BYTES {
            return Err(AppError::Validation("Text resource exceeds the 16 MiB editor limit".into()));
        }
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
        } else if fs::read_to_string(&mime_path).map(|value| value.trim() != "application/epub+zip").unwrap_or(true) {
            issues.push(EpubValidationIssue {
                severity: "error".into(), file: "mimetype".into(),
                message: "mimetype must contain application/epub+zip".into(),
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
        } else {
            match Self::read_xml_attributes(&container_path, "rootfile") {
                Ok(elements) => {
                    let opf_relative = elements.iter().find_map(|attrs| attrs.get("full-path")).cloned();
                    match opf_relative {
                        Some(relative) => {
                            match Self::resolve_safe_path(working_dir, &relative) {
                                Ok(opf_path) if opf_path.is_file() => {
                                    match Self::read_xml_attributes(&opf_path, "item") {
                                        Ok(manifest) => {
                                            let mut ids = std::collections::HashSet::new();
                                            for item in &manifest {
                                                if let Some(id) = item.get("id") { ids.insert(id.clone()); }
                                                if let Some(href) = item.get("href") {
                                                    let package_dir = opf_path.parent().unwrap_or(root);
                                                    let item_path = package_dir.join(href.split(['?', '#']).next().unwrap_or(href));
                                                    if !item_path.is_file() {
                                                        issues.push(EpubValidationIssue { severity: "error".into(), file: relative.clone(), message: format!("Manifest resource is missing: {href}") });
                                                    }
                                                }
                                            }
                                            match Self::read_xml_attributes(&opf_path, "itemref") {
                                                Ok(spine) => for itemref in spine {
                                                    if let Some(idref) = itemref.get("idref") {
                                                        if !ids.contains(idref) {
                                                            issues.push(EpubValidationIssue { severity: "error".into(), file: relative.clone(), message: format!("Spine references unknown manifest id: {idref}") });
                                                        }
                                                    }
                                                },
                                                Err(error) => issues.push(EpubValidationIssue { severity: "error".into(), file: relative.clone(), message: format!("Invalid package XML: {error}") }),
                                            }
                                        }
                                        Err(error) => issues.push(EpubValidationIssue { severity: "error".into(), file: relative, message: format!("Invalid package XML: {error}") }),
                                    }
                                }
                                Ok(_) => issues.push(EpubValidationIssue { severity: "error".into(), file: relative, message: "Package document is not a file".into() }),
                                Err(_) => issues.push(EpubValidationIssue { severity: "error".into(), file: "META-INF/container.xml".into(), message: format!("Package document path is unsafe or missing: {relative}") }),
                            }
                        }
                        None => issues.push(EpubValidationIssue { severity: "error".into(), file: "META-INF/container.xml".into(), message: "No rootfile full-path found".into() }),
                    }
                }
                Err(error) => issues.push(EpubValidationIssue { severity: "error".into(), file: "META-INF/container.xml".into(), message: format!("Invalid container XML: {error}") }),
            }
        }

        for entry in WalkDir::new(root).into_iter().filter_map(Result::ok).filter(|entry| entry.file_type().is_file()) {
            let ext = entry.path().extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase();
            if matches!(ext.as_str(), "xml" | "opf" | "xhtml" | "html" | "ncx" | "svg") {
                if let Err(error) = Self::validate_xml_file(entry.path()) {
                    issues.push(EpubValidationIssue { severity: "error".into(), file: entry.path().strip_prefix(root).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/"), message: format!("XML is not well-formed: {error}") });
                }
            }
        }

        Ok(issues)
    }

    fn validate_xml_file(path: &Path) -> Result<(), String> {
        let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
        if metadata.len() > Self::MAX_TEXT_BYTES { return Err("file exceeds the 16 MiB validation limit".into()); }
        let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
        let mut reader = Reader::from_str(&content);
        let mut buffer = Vec::new();
        loop {
            match reader.read_event_into(&mut buffer) {
                Ok(Event::Eof) => return Ok(()),
                Ok(_) => {},
                Err(error) => return Err(error.to_string()),
            }
            buffer.clear();
        }
    }

    fn read_xml_attributes(path: &Path, element_name: &str) -> Result<Vec<std::collections::HashMap<String, String>>, String> {
        let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
        if metadata.len() > Self::MAX_TEXT_BYTES { return Err("XML file exceeds the 16 MiB validation limit".into()); }
        let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
        let mut reader = Reader::from_str(&content);
        let mut buffer = Vec::new();
        let mut result = Vec::new();
        loop {
            let event = reader.read_event_into(&mut buffer).map_err(|e| e.to_string())?;
            let element = match &event { Event::Start(value) | Event::Empty(value) => Some(value), Event::Eof => break, _ => None };
            if let Some(element) = element {
                let full_name = String::from_utf8_lossy(element.name().as_ref()).to_string();
                if full_name.rsplit(':').next() == Some(element_name) {
                    let mut attributes = std::collections::HashMap::new();
                    for attribute in element.attributes() {
                        let attribute = attribute.map_err(|e| e.to_string())?;
                        let name = String::from_utf8_lossy(attribute.key.as_ref()).to_string();
                        let value = attribute.unescape_value().map_err(|e| e.to_string())?.into_owned();
                        attributes.insert(name, value);
                    }
                    result.push(attributes);
                }
            }
            buffer.clear();
        }
        Ok(result)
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
        let target_parent = target_path.parent().ok_or_else(|| AppError::Validation("Export path must have a parent directory".into()))?;
        fs::create_dir_all(target_parent).map_err(|e| AppError::Storage(format!("Failed to create export directory: {e}")))?;
        let temp_export_path = target_parent.join(format!(".epub-export-{}.tmp", Uuid::new_v4()));
        let file = fs::OpenOptions::new().write(true).create_new(true).open(&temp_export_path).map_err(|e| {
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

        let mut export_entries = 0_usize;
        let mut export_size = 0_u64;
        for entry in WalkDir::new(root).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                let path = entry.path();
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if rel_str == "mimetype" {
                        continue; // Already written first
                    }
                    export_entries += 1;
                    let size = entry.metadata().map_err(|e| AppError::Storage(e.to_string()))?.len();
                    export_size = export_size.saturating_add(size);
                    if export_entries > Self::MAX_ARCHIVE_ENTRIES || size > Self::MAX_ENTRY_BYTES || export_size > Self::MAX_TOTAL_BYTES {
                        return Err(AppError::Validation("Edited EPUB exceeds the safe export size limits".into()));
                    }

                    zip.start_file(&rel_str, deflate_options).map_err(|e| {
                        AppError::Parser(format!("Failed to write '{rel_str}' to zip: {e}"))
                    })?;

                    let mut input = File::open(path).map_err(|e| AppError::Storage(format!("Failed to read file '{rel_str}': {e}")))?;
                    std::io::copy(&mut input, &mut zip).map_err(|e| {
                        AppError::Storage(format!("Failed to write bytes for '{rel_str}': {e}"))
                    })?;
                }
            }
        }

        zip.finish().map_err(|e| {
            AppError::Parser(format!("Failed to finalize EPUB archive: {}", e))
        })?;

        // Install the completed archive with a recoverable same-filesystem rename.
        if target_path.exists() {
            if !overwrite {
                let _ = fs::remove_file(&temp_export_path);
                return Err(AppError::Conflict(format!("Target file already exists: {:?}", target_path)));
            }
            let backup_path = target_path.with_extension(format!("replace-{}.bak", Uuid::new_v4()));
            fs::rename(target_path, &backup_path).map_err(|e| AppError::Storage(format!("Could not preserve existing EPUB: {e}")))?;
            if let Err(error) = fs::rename(&temp_export_path, target_path) {
                let _ = fs::rename(&backup_path, target_path);
                let _ = fs::remove_file(&temp_export_path);
                return Err(AppError::Storage(format!("Could not install exported EPUB: {error}")));
            }
            let _ = fs::remove_file(backup_path);
        } else {
            fs::rename(&temp_export_path, target_path).map_err(|e| AppError::Storage(format!("Could not install exported EPUB: {e}")))?;
        }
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
            if !matches!(comp, std::path::Component::Normal(_)) {
                return Err(AppError::Security("Resource path must be a relative path without traversal".into()));
            }
        }
        let root = base_path.canonicalize().map_err(|e| AppError::Storage(format!("Invalid editor root: {e}")))?;
        let candidate = root.join(rel_path);
        let resolved = if candidate.exists() {
            candidate.canonicalize().map_err(|e| AppError::Storage(e.to_string()))?
        } else {
            let parent = candidate.parent().ok_or_else(|| AppError::Security("Invalid resource path".into()))?;
            let canonical_parent = parent.canonicalize().map_err(|e| AppError::Storage(format!("Invalid resource directory: {e}")))?;
            canonical_parent.join(candidate.file_name().ok_or_else(|| AppError::Security("Invalid resource name".into()))?)
        };
        if !resolved.starts_with(&root) {
            return Err(AppError::Security("Resource path escapes the editor session".into()));
        }
        Ok(resolved)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn leftover_session_folders_are_removed_and_other_files_kept() {
        let temp = tempfile::tempdir().unwrap();
        let leftover = temp.path().join(format!("session_{}", Uuid::new_v4()));
        fs::create_dir_all(leftover.join("OEBPS")).unwrap();
        fs::write(temp.path().join("keep.txt"), "x").unwrap();
        let pool = storage_sqlite::connection::init_in_memory_db().await.unwrap();

        EpubEditorService::new(pool, temp.path().to_path_buf()).cleanup_stale_sessions();

        assert!(!leftover.exists());
        assert!(temp.path().join("keep.txt").exists());
    }
}
