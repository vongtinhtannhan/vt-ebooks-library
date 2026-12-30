use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: Uuid,
    pub name: String,
    pub book_count: i64,
}

/// A note or highlight together with the book it belongs to.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnnotationOverview {
    pub id: String,
    pub book_id: String,
    pub file_id: String,
    pub title: String,
    pub format: String,
    pub locator_json: String,
    pub quote: Option<String>,
    pub note: Option<String>,
    pub color: Option<String>,
    pub created_at: String,
}
