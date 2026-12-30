//! Raw content of the text formats the reader renders itself.

use book_domain::errors::AppError;
use std::{fs::File, io::Read, path::Path};
use zip::ZipArchive;

const MAX_BYTES: u64 = 64 * 1024 * 1024;
/// Separates the pages of a decompiled CHM file.
pub const PAGE_MARK: &str = "<!--vt-page-->";

fn failed(error: impl std::fmt::Display) -> AppError {
    AppError::Parser(format!("Không đọc được tài liệu: {error}"))
}

fn limited(reader: impl Read) -> Result<Vec<u8>, AppError> {
    let mut bytes = Vec::new();
    reader.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(failed)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(AppError::Validation("Tài liệu vượt giới hạn 64 MiB.".into()));
    }
    Ok(bytes)
}

/// DOCX, ODT and zipped FB2 give their text entry, CHM its HTML pages, other files their bytes.
pub fn read(path: &Path) -> Result<Vec<u8>, AppError> {
    let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default().to_lowercase();
    let wanted: fn(&str) -> bool = if name.ends_with(".docx") {
        |entry| entry == "word/document.xml"
    } else if name.ends_with(".odt") {
        |entry| entry == "content.xml"
    } else if name.ends_with(".fbz") || name.ends_with(".fb2.zip") {
        |entry| entry.to_lowercase().ends_with(".fb2")
    } else if name.ends_with(".chm") {
        return read_chm(path);
    } else {
        return limited(File::open(path).map_err(failed)?);
    };
    let mut archive = ZipArchive::new(File::open(path).map_err(failed)?).map_err(failed)?;
    let entry = archive.file_names().find(|entry| wanted(entry)).map(str::to_owned)
        .ok_or_else(|| AppError::Parser("Tệp không chứa nội dung đọc được.".into()))?;
    let content = limited(archive.by_name(&entry).map_err(failed)?)?;
    Ok(content)
}

/// Decompiles with Windows' own HTML Help, which needs a plain path for input and output.
fn read_chm(path: &Path) -> Result<Vec<u8>, AppError> {
    let system = std::env::var_os("SystemRoot").ok_or_else(|| failed("CHM chỉ đọc được trên Windows"))?;
    let work = std::env::temp_dir().join(format!("vt-chm-{}-{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(work.join("out")).map_err(failed)?;
    let result = (|| {
        std::fs::copy(path, work.join("book.chm")).map_err(failed)?;
        std::process::Command::new(Path::new(&system).join("hh.exe"))
            .current_dir(&work).args(["-decompile", "out", "book.chm"]).status().map_err(failed)?;

        let mut files = Vec::new();
        let mut folders = vec![work.join("out")];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).map_err(failed)?.flatten() {
                let found = entry.path();
                if found.is_dir() { folders.push(found) } else { files.push(found) }
            }
        }
        files.sort();
        let ends = |file: &Path, ext: &[&str]| file.extension().and_then(|e| e.to_str()).is_some_and(|e| ext.iter().any(|x| e.eq_ignore_ascii_case(x)));

        // The table of contents gives the reading order; pages it does not list follow.
        let mut ordered = Vec::new();
        if let Some(contents) = files.iter().find(|file| ends(file, &["hhc"])) {
            let text = String::from_utf8_lossy(&std::fs::read(contents).map_err(failed)?).into_owned();
            for part in text.split("name=\"Local\" value=\"").skip(1) {
                let target = part.split(['"', '#']).next().unwrap_or_default().replace('\\', "/");
                let wanted = work.join("out").join(target).to_string_lossy().replace('\\', "/").to_lowercase();
                if let Some(file) = files.iter().find(|file| file.to_string_lossy().replace('\\', "/").to_lowercase() == wanted) {
                    if !ordered.contains(file) { ordered.push(file.clone()) }
                }
            }
        }
        for file in &files {
            if ends(file, &["htm", "html"]) && !ordered.contains(file) { ordered.push(file.clone()) }
        }
        if ordered.is_empty() {
            return Err(AppError::Parser("Không giải nén được trang nào từ tệp CHM.".into()));
        }
        let mut content = Vec::new();
        for file in ordered {
            content.extend_from_slice(PAGE_MARK.as_bytes());
            content.extend(limited(File::open(file).map_err(failed)?)?);
            if content.len() as u64 > MAX_BYTES {
                return Err(AppError::Validation("Tài liệu vượt giới hạn 64 MiB.".into()));
            }
        }
        Ok(content)
    })();
    let _ = std::fs::remove_dir_all(&work);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, path::PathBuf};
    use zip::write::SimpleFileOptions;

    fn zipped(name: &str, entries: &[(&str, &str)]) -> PathBuf {
        let path = std::env::temp_dir().join(format!("vt-doc-{}-{name}", std::process::id()));
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        for (entry, content) in entries {
            writer.start_file(*entry, SimpleFileOptions::default()).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
        path
    }

    #[test]
    fn zipped_formats_return_their_text_entry() {
        for (name, entry) in [("a.docx", "word/document.xml"), ("a.odt", "content.xml"), ("a.fb2.zip", "Sách.FB2"), ("a.fbz", "b.fb2")] {
            let path = zipped(name, &[("other.xml", "no"), (entry, "nội dung")]);
            assert_eq!(read(&path).unwrap(), "nội dung".as_bytes(), "{name}");
            std::fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn plain_documents_are_returned_unchanged() {
        let path = std::env::temp_dir().join(format!("vt-doc-{}.md", std::process::id()));
        std::fs::write(&path, "# Tiêu đề").unwrap();
        assert_eq!(read(&path).unwrap(), "# Tiêu đề".as_bytes());
        std::fs::remove_file(path).unwrap();
    }

    /// Uses the help file that ships with 7-Zip, when it is installed.
    #[cfg(windows)]
    #[test]
    fn chm_pages_are_extracted() {
        let path = Path::new(r"C:\Program Files\7-Zip\7-zip.chm");
        if !path.exists() {
            return;
        }
        let text = String::from_utf8_lossy(&read(path).unwrap()).into_owned();
        assert!(text.matches(PAGE_MARK).count() > 3);
        assert!(text.contains("7-Zip"));
    }
}
