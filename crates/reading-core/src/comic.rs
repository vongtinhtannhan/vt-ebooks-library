use book_domain::errors::AppError;
use std::{cmp::Ordering, fs::File, io::Read, path::Path};
use zip::ZipArchive;

const MAX_PAGE_BYTES: u64 = 32 * 1024 * 1024;

fn natural_order(left: &str, right: &str) -> Ordering {
    fn runs(value: &str) -> impl Iterator<Item = &str> {
        let mut rest = value;
        std::iter::from_fn(move || {
            let first = rest.as_bytes().first()?.is_ascii_digit();
            let end = rest
                .bytes()
                .position(|byte| byte.is_ascii_digit() != first)
                .unwrap_or(rest.len());
            let (run, remaining) = rest.split_at(end);
            rest = remaining;
            Some(run)
        })
    }
    let mut a = runs(left);
    let mut b = runs(right);
    loop {
        match (a.next(), b.next()) {
            (Some(a), Some(b)) => {
                let order = if a.as_bytes()[0].is_ascii_digit() && b.as_bytes()[0].is_ascii_digit()
                {
                    let digits_a = a.trim_start_matches('0');
                    let digits_b = b.trim_start_matches('0');
                    digits_a
                        .len()
                        .cmp(&digits_b.len())
                        .then_with(|| digits_a.cmp(digits_b))
                } else {
                    a.cmp(b)
                };
                if order != Ordering::Equal {
                    return order;
                }
            }
            (None, None) => return left.cmp(right),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
        }
    }
}

fn open(path: &Path) -> Result<(ZipArchive<File>, Vec<usize>), AppError> {
    let file = File::open(path).map_err(parser_error)?;
    let mut archive = ZipArchive::new(file).map_err(parser_error)?;
    if archive.len() > 10_000 {
        return Err(AppError::Validation("CBZ vượt giới hạn 10.000 mục.".into()));
    }
    let mut pages = Vec::new();
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(parser_error)?;
        let Some(path) = entry.enclosed_name() else {
            continue;
        };
        let ext = path
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if entry.is_file()
            && !entry.is_symlink()
            && matches!(
                ext.as_str(),
                "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif" | "bmp"
            )
            && !path.components().any(|part| part.as_os_str() == "__MACOSX")
        {
            if entry.size() > MAX_PAGE_BYTES {
                return Err(AppError::Validation(
                    "Một trang CBZ vượt giới hạn 32 MiB.".into(),
                ));
            }
            pages.push((entry.name().to_lowercase(), index));
        }
    }
    pages.sort_by(|a, b| natural_order(&a.0, &b.0).then_with(|| a.1.cmp(&b.1)));
    if pages.is_empty() {
        return Err(AppError::Parser("CBZ không chứa ảnh được hỗ trợ.".into()));
    }
    Ok((archive, pages.into_iter().map(|(_, index)| index).collect()))
}

const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn is_zip(path: &Path) -> Result<bool, AppError> {
    let mut magic = [0; 2];
    File::open(path).and_then(|mut file| file.read_exact(&mut magic)).map_err(parser_error)?;
    Ok(&magic == b"PK")
}

/// libarchive's tar, shipped with Windows 10 and later; it reads RAR, 7z and tar.
fn archive_tool() -> std::path::PathBuf {
    match std::env::var_os("SystemRoot") {
        Some(root) => Path::new(&root).join("System32").join("tar.exe"),
        None => "bsdtar".into(),
    }
}

/// The archive goes in on stdin and the output folder is the working directory, because
/// tar.exe cannot open paths outside the system code page (Vietnamese names, for one).
fn run_tool(arguments: &[&str], archive: &Path, folder: Option<&Path>) -> Result<Vec<u8>, AppError> {
    let mut command = std::process::Command::new(archive_tool());
    command.args(arguments).stdin(File::open(archive).map_err(parser_error)?);
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
    let output = command.output().map_err(parser_error)?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::Parser(format!("Không giải nén được tệp truyện: {}", detail.trim())));
    }
    Ok(output.stdout)
}

/// Unpacks a RAR, 7z or tar comic once and returns its pages in reading order.
fn unpacked_pages(path: &Path) -> Result<Vec<std::path::PathBuf>, AppError> {
    use std::hash::{Hash, Hasher};
    let metadata = path.metadata().map_err(parser_error)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (path, metadata.len(), metadata.modified().ok()).hash(&mut hasher);
    let cache = std::env::temp_dir().join("vt-book-library-comics");
    let target = cache.join(format!("{:016x}", hasher.finish()));

    if !target.is_dir() {
        let listing = run_tool(&["-tvf", "-"], path, None)?;
        let mut entries = 0;
        let mut total = 0u64;
        for line in String::from_utf8_lossy(&listing).lines() {
            entries += 1;
            total = total.saturating_add(line.split_whitespace().nth(4).and_then(|size| size.parse().ok()).unwrap_or(0));
        }
        if entries > 10_000 || total > MAX_UNPACKED_BYTES {
            return Err(AppError::Validation("Tệp truyện vượt giới hạn 10.000 mục hoặc 2 GiB.".into()));
        }
        let partial = cache.join(format!("{:016x}-{}", hasher.finish(), std::process::id()));
        std::fs::create_dir_all(&partial).map_err(parser_error)?;
        // Without -P, tar refuses absolute paths and ".." entries.
        let result = run_tool(&["-xf", "-"], path, Some(&partial));
        if result.is_err() || std::fs::rename(&partial, &target).is_err() {
            let _ = std::fs::remove_dir_all(&partial);
        }
        result?;
    }

    let mut pages = Vec::new();
    let mut folders = vec![target.clone()];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).map_err(parser_error)? {
            let entry = entry.map_err(parser_error)?;
            // file_type does not follow links, so links inside the archive are ignored.
            let kind = entry.file_type().map_err(parser_error)?;
            let found = entry.path();
            if kind.is_dir() && entry.file_name() != "__MACOSX" {
                folders.push(found);
            } else if kind.is_file() && is_image(&found) {
                let name = found.strip_prefix(&target).unwrap_or(&found).to_string_lossy().replace('\\', "/").to_lowercase();
                pages.push((name, found));
            }
        }
    }
    pages.sort_by(|a, b| natural_order(&a.0, &b.0));
    if pages.is_empty() {
        return Err(AppError::Parser("Tệp truyện không chứa ảnh được hỗ trợ.".into()));
    }
    Ok(pages.into_iter().map(|(_, path)| path).collect())
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif" | "bmp"))
}

pub fn page_count(path: &Path) -> Result<usize, AppError> {
    // Many ".cbr" files are really ZIP, so the content decides.
    if is_zip(path)? {
        open(path).map(|(_, pages)| pages.len())
    } else {
        unpacked_pages(path).map(|pages| pages.len())
    }
}

pub fn read_page(path: &Path, page: usize) -> Result<Vec<u8>, AppError> {
    let missing = || AppError::NotFound("Không tìm thấy trang truyện.".into());
    let too_big = || AppError::Validation("Một trang truyện vượt giới hạn 32 MiB.".into());
    if !is_zip(path)? {
        let file = unpacked_pages(path)?.into_iter().nth(page).ok_or_else(missing)?;
        if file.metadata().map_err(parser_error)?.len() > MAX_PAGE_BYTES {
            return Err(too_big());
        }
        return std::fs::read(file).map_err(parser_error);
    }
    let (mut archive, pages) = open(path)?;
    let index = pages.get(page).ok_or_else(missing)?;
    let entry = archive.by_index(*index).map_err(parser_error)?;
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry.take(MAX_PAGE_BYTES + 1).read_to_end(&mut bytes).map_err(parser_error)?;
    if bytes.len() as u64 > MAX_PAGE_BYTES {
        return Err(too_big());
    }
    Ok(bytes)
}

fn parser_error(error: impl std::fmt::Display) -> AppError {
    AppError::Parser(format!("CBZ: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_follow_numeric_order_even_for_large_numbers() {
        let mut names = [
            "chapter/10.jpg",
            "chapter/2.jpg",
            "chapter/10000000000000000.jpg",
            "chapter/1.jpg",
        ];
        names.sort_by(|left, right| natural_order(left, right));
        assert_eq!(
            names,
            [
                "chapter/1.jpg",
                "chapter/2.jpg",
                "chapter/10.jpg",
                "chapter/10000000000000000.jpg"
            ]
        );
    }
}

#[cfg(test)]
mod archive_tests {
    use super::*;
    use std::{path::PathBuf, process::Command};

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("vt-comic-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(folder.join("trang")).unwrap();
        folder
    }

    fn crc32(data: &[u8]) -> u32 {
        !data.iter().fold(!0u32, |mut crc, byte| {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = (crc >> 1) ^ (0xedb8_8320 & (0u32.wrapping_sub(crc & 1)));
            }
            crc
        })
    }

    /// A RAR 4 archive with stored (uncompressed) entries.
    fn rar(entries: &[(&str, &[u8])]) -> Vec<u8> {
        fn block(out: &mut Vec<u8>, kind: u8, flags: u16, body: &[u8]) {
            let mut header = vec![kind];
            header.extend(flags.to_le_bytes());
            header.extend((7 + body.len() as u16).to_le_bytes());
            header.extend(body);
            out.extend((crc32(&header) as u16).to_le_bytes());
            out.extend(header);
        }
        let mut out = b"Rar!\x1a\x07\x00".to_vec();
        block(&mut out, 0x73, 0, &[0; 6]);
        for (name, data) in entries {
            let mut body = Vec::new();
            body.extend((data.len() as u32).to_le_bytes());
            body.extend((data.len() as u32).to_le_bytes());
            body.push(2);
            body.extend(crc32(data).to_le_bytes());
            body.extend(0x5a21_0000u32.to_le_bytes());
            body.push(20);
            body.push(0x30);
            body.extend((name.len() as u16).to_le_bytes());
            body.extend(0x20u32.to_le_bytes());
            body.extend(name.as_bytes());
            block(&mut out, 0x74, 0x8000, &body);
            out.extend_from_slice(data);
        }
        block(&mut out, 0x7b, 0x4000, &[]);
        out
    }

    #[test]
    fn rar_comic_pages_are_read_in_order() {
        let dir = folder("rar");
        let path = dir.join("Truyện mẫu.cbr");
        std::fs::write(&path, rar(&[("10.png", b"muoi"), ("2.png", b"hai"), ("readme.txt", b"x")])).unwrap();
        assert_eq!(page_count(&path).unwrap(), 2);
        assert_eq!(read_page(&path, 0).unwrap(), b"hai");
        assert_eq!(read_page(&path, 1).unwrap(), b"muoi");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn seven_zip_and_tar_comics_are_read() {
        let dir = folder("7z");
        std::fs::write(dir.join("trang/Trang 2 - bìa.jpg"), b"hai").unwrap();
        std::fs::write(dir.join("trang/Trang 10.jpg"), b"muoi").unwrap();
        for (name, format) in [("a.cb7", "7zip"), ("a.cbt", "ustar")] {
            let path = dir.join(name);
            let status = Command::new(archive_tool()).arg("--format").arg(format).arg("-cf").arg(&path)
                .arg("-C").arg(&dir).arg("trang").status().unwrap();
            assert!(status.success());
            assert_eq!(page_count(&path).unwrap(), 2, "{name}");
            assert_eq!(read_page(&path, 0).unwrap(), b"hai", "{name}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
