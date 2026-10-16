use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteCatalog {
    pub id: Uuid,
    pub title: String,
    pub base_url: String,
    pub opds_version: String,
    pub auth_ref: Option<String>,
    pub etag: Option<String>,
    pub last_checked_at: Option<DateTime<Utc>>,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteEntry {
    pub id: Uuid,
    pub catalog_id: Uuid,
    pub remote_id: String,
    pub title: String,
    pub author: Option<String>,
    pub acquisition_url: String,
    pub mime_type: Option<String>,
    pub metadata_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadJob {
    pub id: Uuid,
    pub remote_entry_id: Uuid,
    pub url: String,
    pub destination_source_id: Uuid,
    pub bytes_done: i64,
    pub total_bytes: Option<i64>,
    pub etag: Option<String>,
    pub state: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}
