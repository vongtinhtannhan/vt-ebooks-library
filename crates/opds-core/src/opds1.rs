use book_domain::errors::AppError;
use quick_xml::events::Event;
use quick_xml::Reader;
use crate::models::{OpdsEntry, OpdsFeed, OpdsLink};

pub fn parse_opds1_feed(content: &str, base_url: &str) -> Result<OpdsFeed, AppError> {
    let mut reader = Reader::from_str(content);
    reader.config_mut().trim_text(true);

    let mut feed_title = String::new();
    let mut feed_id = String::new();
    let mut navigation_links = Vec::new();
    let mut entries = Vec::new();
    let mut next_page_url = None;

    let mut current_entry: Option<OpdsEntry> = None;
    let mut current_tag = Vec::new();
    let mut current_author = String::new();
    let mut inside_author = false;

    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let tag = e.name().into_inner().to_vec();
                if tag == b"entry" {
                    current_entry = Some(OpdsEntry {
                        id: String::new(),
                        title: String::new(),
                        authors: Vec::new(),
                        summary: None,
                        updated: None,
                        links: Vec::new(),
                        acquisition_links: Vec::new(),
                        image_url: None,
                    });
                } else if tag == b"author" {
                    inside_author = true;
                    current_author.clear();
                } else if tag == b"link" {
                    let link = parse_link_element(e, base_url);
                    handle_link(
                        link,
                        &mut current_entry,
                        &mut navigation_links,
                        &mut next_page_url,
                    );
                }
                current_tag = tag;
            }
            Ok(Event::Empty(ref e)) => {
                let tag = e.name().into_inner();
                if tag == b"link" {
                    let link = parse_link_element(e, base_url);
                    handle_link(
                        link,
                        &mut current_entry,
                        &mut navigation_links,
                        &mut next_page_url,
                    );
                }
            }
            Ok(Event::Text(ref e)) => {
                if let Ok(text) = e.unescape() {
                    let text = text.trim();
                    if !text.is_empty() {
                        if inside_author {
                            if current_tag == b"name" {
                                current_author = text.to_string();
                            }
                        } else if let Some(ref mut entry) = current_entry {
                            match current_tag.as_slice() {
                                b"id" => entry.id = text.to_string(),
                                b"title" => entry.title = text.to_string(),
                                b"summary" | b"content" => entry.summary = Some(text.to_string()),
                                b"updated" => entry.updated = Some(text.to_string()),
                                _ => {}
                            }
                        } else {
                            match current_tag.as_slice() {
                                b"title" => {
                                    if feed_title.is_empty() {
                                        feed_title = text.to_string();
                                    }
                                }
                                b"id" => {
                                    if feed_id.is_empty() {
                                        feed_id = text.to_string();
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let tag = e.name().into_inner();
                if tag == b"entry" {
                    if let Some(mut entry) = current_entry.take() {
                        if entry.id.is_empty() {
                            entry.id = format!("entry-{}", entries.len());
                        }
                        if entry.title.is_empty() {
                            entry.title = "Untitled".to_string();
                        }
                        entries.push(entry);
                    }
                } else if tag == b"author" {
                    inside_author = false;
                    if !current_author.is_empty() {
                        if let Some(ref mut entry) = current_entry {
                            entry.authors.push(current_author.clone());
                        }
                        current_author.clear();
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(AppError::Parser(format!("XML error parsing OPDS feed: {}", e))),
            _ => {}
        }
        buf.clear();
    }

    Ok(OpdsFeed {
        id: if feed_id.is_empty() { base_url.to_string() } else { feed_id },
        title: if feed_title.is_empty() { "Catalog".to_string() } else { feed_title },
        opds_version: "opds1".to_string(),
        entries,
        navigation_links,
        next_page_url,
    })
}

fn parse_link_element(e: &quick_xml::events::BytesStart, base_url: &str) -> OpdsLink {
    let mut href = String::new();
    let mut rel = None;
    let mut mime = None;
    let mut title = None;

    for attr in e.attributes().flatten() {
        match attr.key.into_inner() {
            b"href" => {
                if let Ok(v) = std::str::from_utf8(&attr.value) {
                    href = resolve_url(base_url, v);
                }
            }
            b"rel" => {
                if let Ok(v) = std::str::from_utf8(&attr.value) {
                    rel = Some(v.to_string());
                }
            }
            b"type" => {
                if let Ok(v) = std::str::from_utf8(&attr.value) {
                    mime = Some(v.to_string());
                }
            }
            b"title" => {
                if let Ok(v) = std::str::from_utf8(&attr.value) {
                    title = Some(v.to_string());
                }
            }
            _ => {}
        }
    }

    OpdsLink {
        href,
        rel,
        mime_type: mime,
        title,
    }
}

fn handle_link(
    link: OpdsLink,
    current_entry: &mut Option<OpdsEntry>,
    navigation_links: &mut Vec<OpdsLink>,
    next_page_url: &mut Option<String>,
) {
    if let Some(ref mut entry) = current_entry {
        if let Some(ref rel) = link.rel {
            if rel.contains("acquisition") || rel.ends_with("/acquisition") {
                entry.acquisition_links.push(link.clone());
            } else if rel.contains("image") || rel.contains("thumbnail") {
                if entry.image_url.is_none() {
                    entry.image_url = Some(link.href.clone());
                }
            }
        }
        entry.links.push(link);
    } else {
        if let Some(ref rel) = link.rel {
            if rel == "next" {
                *next_page_url = Some(link.href.clone());
            }
        }
        navigation_links.push(link);
    }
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
