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
            BookFormat::Mobi => "mobi",
            BookFormat::Azw3 => "azw3",
            BookFormat::Docx => "docx",
            BookFormat::Chm => "chm",
            BookFormat::Other => "other",
        }
    }

    pub fn from_extension(ext: &str) -> Self {
        match ext.to_lowercase().as_str() {
            "epub" => BookFormat::Epub,
            "pdf" => BookFormat::Pdf,
            "txt" => BookFormat::Txt,
            "html" | "htm" | "xhtml" => BookFormat::Html,
            "fb2" => BookFormat::Fb2,
            "cbz" => BookFormat::Cbz,
            "cbr" => BookFormat::Cbr,
            "mobi" => BookFormat::Mobi,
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
