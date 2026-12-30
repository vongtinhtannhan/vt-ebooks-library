use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReaderLocation {
    EpubCfi {
        cfi: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chapter: Option<String>,
    },
    PdfPage {
        page: u32,
        x: Option<f64>,
        y: Option<f64>,
        zoom: Option<f64>,
    },
    TextOffset {
        offset: u64,
    },
    ComicPage {
        page: u32,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadingProgress {
    pub book_file_id: Uuid,
    pub location_kind: String,
    pub locator_json: String,
    pub percent: f64,
    pub last_read_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveProgressInput {
    pub book_file_id: Uuid,
    pub location: ReaderLocation,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Annotation {
    pub id: Uuid,
    pub book_file_id: Uuid,
    pub locator_json: String,
    pub annotation_kind: Option<String>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpsertAnnotationInput {
    pub id: Option<Uuid>,
    pub book_file_id: Uuid,
    pub location: ReaderLocation,
    pub annotation_kind: Option<String>,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
}
