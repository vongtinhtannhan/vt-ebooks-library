use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpdsLink {
    pub href: String,
    pub rel: Option<String>,
    pub mime_type: Option<String>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpdsEntry {
    pub id: String,
    pub title: String,
    pub authors: Vec<String>,
    pub summary: Option<String>,
    pub updated: Option<String>,
    pub links: Vec<OpdsLink>,
    pub acquisition_links: Vec<OpdsLink>,
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpdsFeed {
    pub id: String,
    pub title: String,
    pub opds_version: String, // "opds1" or "opds2"
    pub entries: Vec<OpdsEntry>,
    pub navigation_links: Vec<OpdsLink>,
    pub next_page_url: Option<String>,
}
