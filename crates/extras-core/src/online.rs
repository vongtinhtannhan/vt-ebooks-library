//! Parsers for the public services the app can ask, after the user agrees.
use book_domain::errors::AppError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
pub struct MetadataCandidate {
    pub title: String,
    pub authors: Vec<String>,
    pub publisher: Option<String>,
    pub year: Option<i32>,
    pub language: Option<String>,
    pub subjects: Vec<String>,
    pub cover_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Definition {
    pub language: String,
    pub part_of_speech: String,
    pub meanings: Vec<String>,
}

#[derive(Deserialize)]
struct OpenLibraryResponse {
    docs: Vec<OpenLibraryDoc>,
}

#[derive(Deserialize)]
struct OpenLibraryDoc {
    title: Option<String>,
    #[serde(default)]
    author_name: Vec<String>,
    #[serde(default)]
    publisher: Vec<String>,
    first_publish_year: Option<i32>,
    #[serde(default)]
    language: Vec<String>,
    #[serde(default)]
    subject: Vec<String>,
    cover_i: Option<i64>,
}

fn unreadable(error: serde_json::Error) -> AppError {
    AppError::Internal(format!("Unreadable answer from the online service: {error}"))
}

pub fn parse_open_library(body: &str) -> Result<Vec<MetadataCandidate>, AppError> {
    let response: OpenLibraryResponse = serde_json::from_str(body).map_err(unreadable)?;
    Ok(response.docs.into_iter().filter_map(|doc| Some(MetadataCandidate {
        title: doc.title?,
        authors: doc.author_name,
        publisher: doc.publisher.into_iter().next(),
        year: doc.first_publish_year,
        language: doc.language.into_iter().next(),
        subjects: doc.subject.into_iter().take(8).collect(),
        cover_id: doc.cover_i,
    })).take(10).collect())
}

fn plain_text(html: &str) -> String {
    let mut text = String::new();
    let mut tag = false;
    for c in html.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => tag = false,
            c if !tag => text.push(c),
            _ => {}
        }
    }
    text.replace("&quot;", "\"").replace("&#39;", "'").replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").trim().to_string()
}

pub fn parse_wiktionary(body: &str) -> Result<Vec<Definition>, AppError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Entry {
        #[serde(default)]
        part_of_speech: String,
        #[serde(default)]
        language: String,
        #[serde(default)]
        definitions: Vec<Meaning>,
    }
    #[derive(Deserialize)]
    struct Meaning {
        #[serde(default)]
        definition: String,
    }
    let response: std::collections::BTreeMap<String, Vec<Entry>> = serde_json::from_str(body).map_err(unreadable)?;
    Ok(response.into_values().flatten().filter_map(|entry| {
        let meanings: Vec<String> = entry.definitions.iter().map(|d| plain_text(&d.definition)).filter(|m| !m.is_empty()).take(5).collect();
        (!meanings.is_empty()).then(|| Definition { language: entry.language, part_of_speech: entry.part_of_speech, meanings })
    }).take(12).collect())
}
