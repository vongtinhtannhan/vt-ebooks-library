pub mod epub;

use std::path::Path;
use book_domain::errors::AppError;
use book_domain::models::BookFormat;
pub use epub::{EpubParser, ExtractedMetadata};

pub struct MetadataExtractor;

impl MetadataExtractor {
    pub fn extract<P: AsRef<Path>>(
        path: P,
        format: BookFormat,
    ) -> Result<ExtractedMetadata, AppError> {
        match format {
            BookFormat::Epub => EpubParser::parse_file(path),
            _ => {
                // Fallback: derive title from file stem
                let file_stem = path
                    .as_ref()
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Untitled Book")
                    .to_string();

                Ok(ExtractedMetadata {
                    title: Some(file_stem),
                    authors: Vec::new(),
                    description: None,
                    language: None,
                    publisher: None,
                    published_at: None,
                    identifiers: Vec::new(),
                    cover_image_bytes: None,
                    cover_mime_type: None,
                })
            }
        }
    }
}
