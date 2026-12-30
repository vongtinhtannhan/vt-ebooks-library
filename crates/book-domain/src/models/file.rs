use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BookFormat {
    Epub,
    Pdf,
    Txt,
    Html,
    Fb2,
    Cbz,
    Cbr,
    Cb7,
    Cbt,
    Djvu,
    Md,
    Rtf,
    Odt,
    Mobi,
    Azw3,
    Docx,
    Chm,
    Other,
}

impl BookFormat {
    pub fn as_str(&self) -> &'static str {
        match self {
            BookFormat::Epub => "epub",
            BookFormat::Pdf => "pdf",
            BookFormat::Txt => "txt",
            BookFormat::Html => "html",
            BookFormat::Fb2 => "fb2",
            BookFormat::Cbz => "cbz",
            BookFormat::Cbr => "cbr",
            BookFormat::Cb7 => "cb7",
            BookFormat::Cbt => "cbt",
            BookFormat::Djvu => "djvu",
            BookFormat::Md => "md",
            BookFormat::Rtf => "rtf",
            BookFormat::Odt => "odt",
            BookFormat::Mobi => "mobi",
            BookFormat::Azw3 => "azw3",
            BookFormat::Docx => "docx",
            BookFormat::Chm => "chm",
            BookFormat::Other => "other",
        }
    }

    /// The format of a file, including the two-part name of zipped FB2.
    pub fn from_path(path: &std::path::Path) -> Self {
        let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default().to_lowercase();
        if name.ends_with(".fb2.zip") {
            return BookFormat::Fb2;
        }
        path.extension().and_then(|ext| ext.to_str()).map_or(BookFormat::Other, Self::from_extension)
    }

    pub fn from_extension(ext: &str) -> Self {
        match ext.to_lowercase().as_str() {
            "epub" => BookFormat::Epub,
            "pdf" => BookFormat::Pdf,
            "txt" => BookFormat::Txt,
            "html" | "htm" | "xhtml" => BookFormat::Html,
            "fb2" | "fbz" => BookFormat::Fb2,
            "cb7" => BookFormat::Cb7,
            "cbt" => BookFormat::Cbt,
            "djvu" | "djv" => BookFormat::Djvu,
            "md" | "markdown" => BookFormat::Md,
            "rtf" => BookFormat::Rtf,
            "odt" => BookFormat::Odt,
            "cbz" => BookFormat::Cbz,
            "cbr" => BookFormat::Cbr,
            "mobi" => BookFormat::Mobi,
            "prc" => BookFormat::Mobi,
            "azw" | "azw3" => BookFormat::Azw3,
            "docx" => BookFormat::Docx,
            "chm" => BookFormat::Chm,
            _ => BookFormat::Other,
        }
    }
}

impl std::str::FromStr for BookFormat {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Ok(Self::from_extension(s))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileStatus {
    Available,
    Missing,
    Corrupted,
    Inaccessible,
}

impl FileStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            FileStatus::Available => "available",
            FileStatus::Missing => "missing",
            FileStatus::Corrupted => "corrupted",
            FileStatus::Inaccessible => "inaccessible",
        }
    }
}

impl std::str::FromStr for FileStatus {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "available" => Ok(FileStatus::Available),
            "missing" => Ok(FileStatus::Missing),
            "corrupted" => Ok(FileStatus::Corrupted),
            "inaccessible" => Ok(FileStatus::Inaccessible),
            _ => Err(format!("Unknown file status: {}", s)),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookFile {
    pub id: Uuid,
    pub book_id: Uuid,
    pub source_id: Uuid,
    pub relative_path: String,
    pub format: BookFormat,
    pub size: i64,
    pub mtime: i64,
    pub hash: Option<String>,
    pub status: FileStatus,
    pub metadata_source: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[cfg(test)]
mod format_tests {
    use super::BookFormat;
    use std::path::Path;

    #[test]
    fn common_ebook_names_are_recognised() {
        for (name, format) in [
            ("a.cb7", "cb7"), ("a.CBT", "cbt"), ("a.cbr", "cbr"), ("a.azw", "azw3"), ("a.md", "md"),
            ("a.rtf", "rtf"), ("a.odt", "odt"), ("a.djvu", "djvu"), ("a.DJV", "djvu"), ("a.fbz", "fb2"), ("a.FB2.zip", "fb2"), ("a.zip", "other"),
        ] {
            assert_eq!(BookFormat::from_path(Path::new(name)).as_str(), format, "{name}");
        }
    }
}
