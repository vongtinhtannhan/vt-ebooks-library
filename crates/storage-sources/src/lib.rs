use std::path::{Component, Path, PathBuf};
use book_domain::errors::AppError;
use book_domain::models::SourceAvailability;

pub struct SourceStorage;

impl SourceStorage {
    /// Checks whether the source root path currently exists and is accessible.
    /// Handles local paths and Windows UNC paths (\\server\share).
    pub fn check_availability(root_path: &str) -> SourceAvailability {
        let path = Path::new(root_path);
        if path.exists() && path.is_dir() {
            SourceAvailability::Online
        } else {
            SourceAvailability::Offline
        }
    }

    /// Resolves a relative path within a source root, preventing path traversal attacks.
    pub fn resolve_safe_path<R: AsRef<Path>, P: AsRef<Path>>(
        root_path: R,
        relative_path: P,
    ) -> Result<PathBuf, AppError> {
        let root = root_path.as_ref();
        let rel = relative_path.as_ref();

        // Check for suspicious components
        for component in rel.components() {
            match component {
                Component::ParentDir => {
                    return Err(AppError::Security(
                        "Path traversal attempt detected (contains '..')".into(),
                    ));
                }
                Component::RootDir | Component::Prefix(_) => {
                    return Err(AppError::Security(
                        "Absolute paths are not allowed as relative paths".into(),
                    ));
                }
                _ => {}
            }
        }

        let combined = root.join(rel);
        if root.exists() {
            let canonical_root = root.canonicalize().map_err(|e| AppError::Storage(format!("Failed to resolve source root: {e}")))?;
            let canonical_target = combined.canonicalize().map_err(|e| AppError::Storage(format!("Failed to resolve source file: {e}")))?;
            if !canonical_target.starts_with(&canonical_root) {
                return Err(AppError::Security("Resolved file escapes the selected source".into()));
            }
            return Ok(canonical_target);
        }
        Ok(combined)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_safe_path() {
        let root = Path::new("C:\\Books");
        let safe = SourceStorage::resolve_safe_path(root, Path::new("Fiction\\book.epub")).unwrap();
        assert_eq!(safe, PathBuf::from("C:\\Books\\Fiction\\book.epub"));

        // Path traversal should fail
        assert!(SourceStorage::resolve_safe_path(root, Path::new("..\\Secret.txt")).is_err());
        assert!(SourceStorage::resolve_safe_path(root, Path::new("/etc/passwd")).is_err());
    }
}
