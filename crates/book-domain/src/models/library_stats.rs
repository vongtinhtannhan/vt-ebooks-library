use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryStats {
    pub total_books: i64,
    pub total_files: i64,
    pub available_files: i64,
    pub total_sources: i64,
    pub reading_status: ReadingStatusCounts,
    pub formats: Vec<FormatStats>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadingStatusCounts {
    pub unread: i64,
    pub reading: i64,
    pub completed: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormatStats {
    pub format: String,
    pub books: i64,
    pub files: i64,
}
