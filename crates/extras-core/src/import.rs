//! Copies dropped or picked books into the app's import folder.
use std::fs;
use std::path::{Path, PathBuf};

use book_domain::errors::AppError;

pub const BOOK_EXTENSIONS: [&str; 20] = [
    "epub", "pdf", "mobi", "azw3", "azw", "prc", "txt", "cbz", "cbr", "cb7", "cbt", "fb2", "fbz", "djvu", "djv", "docx", "odt", "rtf", "md", "chm",
];
/// Stops a dropped drive root from being walked for ever.
const MAX_FILES: usize = 5_000;
const MAX_DEPTH: usize = 12;

pub fn is_book(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BOOK_EXTENSIONS.iter().any(|known| e.eq_ignore_ascii_case(known)))
}

fn collect(path: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    if found.len() >= MAX_FILES {
        return;
    }
    let Ok(meta) = fs::symlink_metadata(path) else { return };
    if meta.is_file() {
        if is_book(path) {
            found.push(path.to_path_buf());
        }
    } else if meta.is_dir() && depth < MAX_DEPTH {
        let Ok(entries) = fs::read_dir(path) else { return };
        for entry in entries.flatten() {
            collect(&entry.path(), depth + 1, found);
        }
    }
}

fn same_content(a: &Path, b: &Path) -> bool {
    matches!((fs::metadata(a), fs::metadata(b)), (Ok(x), Ok(y)) if x.len() == y.len())
        && matches!((fs::read(a), fs::read(b)), (Ok(x), Ok(y)) if x == y)
}

/// Returns how many books were added to `destination`. Originals are never moved.
pub fn copy_books(paths: &[PathBuf], destination: &Path) -> Result<usize, AppError> {
    fs::create_dir_all(destination).map_err(|e| AppError::Storage(format!("Cannot create the import folder: {e}")))?;
    let mut found = Vec::new();
    for path in paths {
        collect(path, 0, &mut found);
    }
    let mut copied = 0;
    for source in found {
        let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("book");
        let extension = source.extension().and_then(|s| s.to_str()).unwrap_or("").to_string();
        let mut target = destination.join(source.file_name().unwrap_or_default());
        let mut number = 2;
        while target.exists() && !same_content(&source, &target) {
            target = destination.join(format!("{stem} ({number}).{extension}"));
            number += 1;
        }
        if target.exists() {
            continue;
        }
        fs::copy(&source, &target).map_err(|e| AppError::Storage(format!("Cannot copy {}: {e}", source.display())))?;
        copied += 1;
    }
    Ok(copied)
}

/// Sends files to the Recycle Bin so that a deletion can still be undone.
pub fn recycle(path: &Path) -> Result<(), AppError> {
    trash::delete(path).map_err(|e| AppError::Storage(format!("Cannot move {} to the Recycle Bin: {e}", path.display())))
}
