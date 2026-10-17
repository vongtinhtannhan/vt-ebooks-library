use book_domain::errors::AppError;
use serde_json::Value;
use crate::models::{OpdsEntry, OpdsFeed, OpdsLink};

pub fn parse_opds2_feed(content: &str, base_url: &str) -> Result<OpdsFeed, AppError> {
    let json: Value = serde_json::from_str(content)
        .map_err(|e| AppError::Parser(format!("JSON error in OPDS 2.0 feed: {}", e)))?;

    let metadata = json.get("metadata");
    let feed_title = metadata
        .and_then(|m| m.get("title"))
        .and_then(|t| t.as_str())
        .unwrap_or("OPDS 2.0 Catalog")
        .to_string();

    let feed_id = metadata
        .and_then(|m| m.get("identifier"))
        .and_then(|id| id.as_str())
        .unwrap_or(base_url)
        .to_string();

    let mut entries = Vec::new();
    let mut navigation_links = Vec::new();
    let mut next_page_url = None;

    // Navigation links in links array
    if let Some(links_arr) = json.get("links").and_then(|l| l.as_array()) {
        for l in links_arr {
            if let Some(link) = parse_json_link(l, base_url) {
                if let Some(ref rel) = link.rel {
                    if rel == "next" {
                        next_page_url = Some(link.href.clone());
                    }
                }
                navigation_links.push(link);
            }
        }
    }

    // Publications array
    if let Some(pubs) = json.get("publications").and_then(|p| p.as_array()) {
        for pub_val in pubs {
            let p_meta = pub_val.get("metadata");
            let id = p_meta
                .and_then(|m| m.get("identifier"))
                .and_then(|i| i.as_str())
                .unwrap_or("")
                .to_string();

            let title = p_meta
                .and_then(|m| m.get("title"))
                .and_then(|t| t.as_str())
                .unwrap_or("Untitled")
                .to_string();

            let mut authors = Vec::new();
            if let Some(author_val) = p_meta.and_then(|m| m.get("author")) {
                if let Some(arr) = author_val.as_array() {
                    for a in arr {
                        if let Some(name) = a.get("name").and_then(|n| n.as_str()) {
                            authors.push(name.to_string());
                        } else if let Some(name) = a.as_str() {
                            authors.push(name.to_string());
                        }
                    }
                } else if let Some(name) = author_val.get("name").and_then(|n| n.as_str()) {
                    authors.push(name.to_string());
                } else if let Some(name) = author_val.as_str() {
                    authors.push(name.to_string());
                }
            }

            let summary = p_meta
                .and_then(|m| m.get("description"))
                .and_then(|d| d.as_str())
                .map(|s| s.to_string());

            let mut links = Vec::new();
            let mut acquisition_links = Vec::new();
            let mut image_url = None;

            if let Some(links_arr) = pub_val.get("links").and_then(|l| l.as_array()) {
                for l in links_arr {
                    if let Some(link) = parse_json_link(l, base_url) {
                        if let Some(ref rel) = link.rel {
                            if rel.contains("acquisition") || rel.ends_with("/acquisition") {
                                acquisition_links.push(link.clone());
                            }
                        }
                        links.push(link);
                    }
                }
            }

            if let Some(images_arr) = pub_val.get("images").and_then(|i| i.as_array()) {
                if let Some(first_img) = images_arr.first() {
                    if let Some(link) = parse_json_link(first_img, base_url) {
                        image_url = Some(link.href);
                    }
                }
            }

            entries.push(OpdsEntry {
                id: if id.is_empty() { format!("pub-{}", entries.len()) } else { id },
                title,
                authors,
                summary,
                updated: None,
                links,
                acquisition_links,
                image_url,
            });
        }
    }

    Ok(OpdsFeed {
        id: feed_id,
        title: feed_title,
        opds_version: "opds2".to_string(),
        entries,
        navigation_links,
        next_page_url,
    })
}

fn parse_json_link(val: &Value, base_url: &str) -> Option<OpdsLink> {
    let href_raw = val.get("href")?.as_str()?;
    let href = resolve_url(base_url, href_raw);
    let rel = val.get("rel").and_then(|r| r.as_str()).map(|s| s.to_string());
    let mime_type = val.get("type").and_then(|t| t.as_str()).map(|s| s.to_string());
    let title = val.get("title").and_then(|t| t.as_str()).map(|s| s.to_string());

    Some(OpdsLink {
        href,
        rel,
        mime_type,
        title,
    })
}

fn resolve_url(base: &str, relative: &str) -> String {
    if relative.starts_with("http://") || relative.starts_with("https://") {
        relative.to_string()
    } else if let Ok(base_parsed) = url::Url::parse(base) {
        if let Ok(joined) = base_parsed.join(relative) {
            joined.to_string()
        } else {
            relative.to_string()
        }
    } else {
        relative.to_string()
    }
}
