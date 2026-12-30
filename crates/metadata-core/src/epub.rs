use std::fs::File;
use std::io::{Read, Seek};
use std::path::Path;
use book_domain::errors::AppError;
use quick_xml::events::Event;
use quick_xml::Reader;
use zip::ZipArchive;

#[derive(Debug, Clone, Default)]
pub struct ExtractedMetadata {
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub description: Option<String>,
    pub language: Option<String>,
    pub publisher: Option<String>,
    pub published_at: Option<String>,
    pub identifiers: Vec<(String, String)>,
    pub cover_image_bytes: Option<Vec<u8>>,
    pub cover_mime_type: Option<String>,
}

pub struct EpubParser;

impl EpubParser {
    const MAX_ARCHIVE_ENTRIES: usize = 10_000;
    const MAX_ENTRY_BYTES: u64 = 128 * 1024 * 1024;
    const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
    const MAX_METADATA_BYTES: u64 = 16 * 1024 * 1024;

    pub fn parse_file<P: AsRef<Path>>(path: P) -> Result<ExtractedMetadata, AppError> {
        let metadata = std::fs::metadata(path.as_ref()).map_err(|e| AppError::Storage(format!("Could not inspect EPUB: {e}")))?;
        if metadata.len() > Self::MAX_TOTAL_BYTES {
            return Err(AppError::Validation("EPUB exceeds the 512 MiB file limit".into()));
        }
        let file = File::open(path.as_ref())
            .map_err(|e| AppError::Parser(format!("Failed to open EPUB: {}", e)))?;
        Self::parse_reader(file)
    }

    pub fn parse_reader<R: Read + Seek>(reader: R) -> Result<ExtractedMetadata, AppError> {
        let mut archive = ZipArchive::new(reader)
            .map_err(|e| AppError::Parser(format!("Failed to open EPUB archive: {}", e)))?;
        if archive.len() > Self::MAX_ARCHIVE_ENTRIES {
            return Err(AppError::Validation("EPUB contains too many archive entries".into()));
        }
        let mut expanded_total = 0_u64;
        for index in 0..archive.len() {
            let entry = archive.by_index(index).map_err(|e| AppError::Parser(format!("Invalid EPUB entry: {e}")))?;
            if entry.enclosed_name().is_none() || entry.size() > Self::MAX_ENTRY_BYTES {
                return Err(AppError::Security("EPUB contains an unsafe or oversized archive entry".into()));
            }
            if (entry.compressed_size() == 0 && entry.size() > 0)
                || (entry.compressed_size() > 0 && entry.size() / entry.compressed_size() > 200)
            {
                return Err(AppError::Validation("EPUB entry compression ratio exceeds the safe limit".into()));
            }
            expanded_total = expanded_total.saturating_add(entry.size());
            if expanded_total > Self::MAX_TOTAL_BYTES {
                return Err(AppError::Validation("EPUB expands beyond the 512 MiB processing limit".into()));
            }
        }

        // 1. Read META-INF/container.xml
        let opf_path = Self::find_opf_path(&mut archive)?;

        // 2. Read OPF content
        let mut opf_file = archive.by_name(&opf_path)
            .map_err(|e| AppError::Parser(format!("Failed to read OPF file at '{}': {}", opf_path, e)))?;
        if opf_file.size() > Self::MAX_METADATA_BYTES {
            return Err(AppError::Validation("OPF metadata exceeds the 16 MiB limit".into()));
        }
        let mut opf_content = String::new();
        opf_file.read_to_string(&mut opf_content)
            .map_err(|e| AppError::Parser(format!("Failed to read OPF content: {}", e)))?;
        drop(opf_file);

        // 3. Parse OPF XML
        let (mut meta, cover_href) = Self::parse_opf(&opf_content)?;

        // 4. Try extracting cover image if found
        if let Some(href) = cover_href {
            let full_cover_path = Self::resolve_relative_path(&opf_path, &href);
            if let Ok(mut cover_file) = archive.by_name(&full_cover_path) {
                if cover_file.size() > Self::MAX_METADATA_BYTES {
                    return Err(AppError::Validation("EPUB cover exceeds the 16 MiB limit".into()));
                }
                let mut buf = Vec::new();
                if cover_file.read_to_end(&mut buf).is_ok() {
                    meta.cover_image_bytes = Some(buf);
                    meta.cover_mime_type = Some(Self::guess_mime(&full_cover_path));
                }
            }
        }

        Ok(meta)
    }

    fn find_opf_path<R: Read + Seek>(archive: &mut ZipArchive<R>) -> Result<String, AppError> {
        let mut container_file = archive.by_name("META-INF/container.xml")
            .map_err(|_| AppError::Parser("EPUB missing META-INF/container.xml".into()))?;
        if container_file.size() > Self::MAX_METADATA_BYTES {
            return Err(AppError::Validation("container.xml exceeds the 16 MiB limit".into()));
        }
        let mut content = String::new();
        container_file.read_to_string(&mut content)
            .map_err(|e| AppError::Parser(format!("Failed to read container.xml: {}", e)))?;

        let mut reader = Reader::from_str(&content);
        reader.config_mut().trim_text(true);

        let mut buf = Vec::new();
        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Empty(ref e)) | Ok(Event::Start(ref e)) => {
                    if e.name().into_inner() == b"rootfile" {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"full-path" {
                                if let Ok(val) = std::str::from_utf8(&attr.value) {
                                    return Ok(val.to_string());
                                }
                            }
                        }
                    }
                }
                Ok(Event::Eof) => break,
                Err(e) => return Err(AppError::Parser(format!("XML error in container.xml: {}", e))),
                _ => {}
            }
            buf.clear();
        }

        Err(AppError::Parser("No rootfile full-path found in container.xml".into()))
    }

    fn parse_opf(opf_content: &str) -> Result<(ExtractedMetadata, Option<String>), AppError> {
        let mut reader = Reader::from_str(opf_content);
        reader.config_mut().trim_text(true);

        let mut meta = ExtractedMetadata::default();
        let mut cover_id: Option<String> = None;
        let mut cover_href: Option<String> = None;
        let mut manifest_items: Vec<(String, String)> = Vec::new(); // (id, href)

        let mut current_tag = Vec::new();
        let mut buf = Vec::new();

        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Start(ref e)) => {
                    current_tag = e.name().into_inner().to_vec();
                    if e.name().into_inner() == b"item" {
                        Self::process_manifest_item(e, &mut cover_id, &mut cover_href, &mut manifest_items);
                    }
                }
                Ok(Event::Empty(ref e)) => {
                    if e.name().into_inner() == b"item" {
                        Self::process_manifest_item(e, &mut cover_id, &mut cover_href, &mut manifest_items);
                    } else if e.name().into_inner() == b"meta" {
                        // Check for <meta name="cover" content="cover-image-id"/>
                        let mut is_cover_meta = false;
                        let mut content_val = None;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"name" && attr.value.as_ref() == b"cover" {
                                is_cover_meta = true;
                            }
                            if attr.key.as_ref() == b"content" {
                                if let Ok(s) = std::str::from_utf8(&attr.value) {
                                    content_val = Some(s.to_string());
                                }
                            }
                        }
                        if is_cover_meta {
                            cover_id = content_val;
                        }
                    }
                }
                Ok(Event::Text(ref e)) => {
                    if let Ok(text) = e.unescape() {
                        let text_str = text.trim();
                        if !text_str.is_empty() {
                            match current_tag.as_slice() {
                                b"dc:title" | b"title" => {
                                    if meta.title.is_none() {
                                        meta.title = Some(text_str.to_string());
                                    }
                                }
                                b"dc:creator" | b"creator" => {
                                    meta.authors.push(text_str.to_string());
                                }
                                b"dc:description" | b"description" => {
                                    meta.description = Some(text_str.to_string());
                                }
                                b"dc:language" | b"language" => {
                                    meta.language = Some(text_str.to_string());
                                }
                                b"dc:publisher" | b"publisher" => {
                                    meta.publisher = Some(text_str.to_string());
                                }
                                b"dc:date" | b"date" => {
                                    meta.published_at = Some(text_str.to_string());
                                }
                                b"dc:identifier" | b"identifier" => {
                                    meta.identifiers.push(("dc:identifier".into(), text_str.to_string()));
                                }
                                _ => {}
                            }
                        }
                    }
                }
                Ok(Event::End(_)) => {
                    current_tag.clear();
                }
                Ok(Event::Eof) => break,
                Err(e) => return Err(AppError::Parser(format!("Error parsing OPF XML: {}", e))),
                _ => {}
            }
            buf.clear();
        }

        // If cover_href wasn't found by properties="cover-image", look up cover_id in manifest
        if cover_href.is_none() {
            if let Some(ref cid) = cover_id {
                if let Some((_, href)) = manifest_items.iter().find(|(id, _)| id == cid) {
                    cover_href = Some(href.clone());
                }
            }
        }

        Ok((meta, cover_href))
    }

    fn process_manifest_item(
        e: &quick_xml::events::BytesStart,
        cover_id: &mut Option<String>,
        cover_href: &mut Option<String>,
        manifest: &mut Vec<(String, String)>,
    ) {
        let mut id = None;
        let mut href = None;
        let mut properties = None;

        for attr in e.attributes().flatten() {
            match attr.key.as_ref() {
                b"id" => id = std::str::from_utf8(&attr.value).ok().map(|s| s.to_string()),
                b"href" => href = std::str::from_utf8(&attr.value).ok().map(|s| s.to_string()),
                b"properties" => properties = std::str::from_utf8(&attr.value).ok().map(|s| s.to_string()),
                _ => {}
            }
        }

        if let (Some(id_val), Some(href_val)) = (id, href) {
            if let Some(props) = properties {
                if props.contains("cover-image") {
                    *cover_href = Some(href_val.clone());
                }
            }
            if id_val.to_lowercase().contains("cover") && cover_id.is_none() {
                *cover_id = Some(id_val.clone());
            }
            manifest.push((id_val, href_val));
        }
    }

    fn resolve_relative_path(base_file: &str, relative_target: &str) -> String {
        let parent = Path::new(base_file).parent().unwrap_or(Path::new(""));
        let joined = parent.join(relative_target);
        joined.to_string_lossy().replace('\\', "/")
    }

    fn guess_mime(path: &str) -> String {
        let lower = path.to_lowercase();
        if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
            "image/jpeg".into()
        } else if lower.ends_with(".png") {
            "image/png".into()
        } else if lower.ends_with(".webp") {
            "image/webp".into()
        } else if lower.ends_with(".gif") {
            "image/gif".into()
        } else {
            "application/octet-stream".into()
        }
    }
}
