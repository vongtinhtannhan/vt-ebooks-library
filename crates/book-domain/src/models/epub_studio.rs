use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpubEditSession {
    pub id: Uuid,
    pub book_file_id: Uuid,
    pub working_dir: String,
    pub base_sha256: Option<String>,
    pub state: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpubRevision {
    pub id: Uuid,
    pub session_id: Uuid,
    pub revision_no: i32,
    pub snapshot_path: String,
    pub description: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorExportInput {
    pub session_id: Uuid,
    pub target_path: String,
    pub overwrite: bool,
    pub validate_before_export: bool,
}
