pub mod client;
pub mod models;
pub mod opds1;
pub mod opds2;

pub use client::OpdsClient;
pub use models::{OpdsEntry, OpdsFeed, OpdsLink};
pub use opds1::parse_opds1_feed;
pub use opds2::parse_opds2_feed;

use book_domain::errors::AppError;

pub struct OpdsService {
    client: OpdsClient,
}

impl Default for OpdsService {
    fn default() -> Self {
        Self::new()
    }
}

impl OpdsService {
    pub fn new() -> Self {
        Self {
            client: OpdsClient::new(),
        }
    }

    pub async fn fetch_feed(
        &self,
        url: &str,
        username: Option<&str>,
        password: Option<&str>,
        auth_origin: Option<&str>,
    ) -> Result<OpdsFeed, AppError> {
        self.client.fetch_feed(url, username, password, auth_origin).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_opds1_xml() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>urn:catalog</id>
  <title>Standard Ebooks</title>
  <updated>2026-10-17T00:00:00Z</updated>
  <link rel="self" href="https://standardebooks.org/opds/all"/>
  <link rel="next" href="https://standardebooks.org/opds/all?page=2"/>
  <entry>
    <id>urn:book:1</id>
    <title>The Great Gatsby</title>
    <author><name>F. Scott Fitzgerald</name></author>
    <summary>A story of jazz age America.</summary>
    <link rel="http://opds-spec.org/acquisition" href="https://standardebooks.org/ebooks/f-scott-fitzgerald/the-great-gatsby/dist/epub" type="application/epub+zip"/>
    <link rel="http://opds-spec.org/image" href="https://standardebooks.org/ebooks/f-scott-fitzgerald/the-great-gatsby/cover.jpg" type="image/jpeg"/>
  </entry>
</feed>"#;

        let feed = parse_opds1_feed(xml, "https://standardebooks.org/opds/all").unwrap();
        assert_eq!(feed.title, "Standard Ebooks");
        assert_eq!(feed.opds_version, "opds1");
        assert_eq!(feed.entries.len(), 1);
        let entry = &feed.entries[0];
        assert_eq!(entry.title, "The Great Gatsby");
        assert_eq!(entry.authors, vec!["F. Scott Fitzgerald"]);
        assert_eq!(entry.acquisition_links.len(), 1);
        assert_eq!(entry.image_url, Some("https://standardebooks.org/ebooks/f-scott-fitzgerald/the-great-gatsby/cover.jpg".to_string()));
        assert_eq!(feed.next_page_url, Some("https://standardebooks.org/opds/all?page=2".to_string()));
    }

    #[test]
    fn test_parse_opds2_json() {
        let json = r#"{
  "metadata": {
    "title": "Open Library OPDS 2",
    "identifier": "urn:openlibrary"
  },
  "links": [
    { "rel": "self", "href": "https://example.com/opds2" },
    { "rel": "next", "href": "https://example.com/opds2?page=2" }
  ],
  "publications": [
    {
      "metadata": {
        "title": "Pride and Prejudice",
        "author": "Jane Austen",
        "description": "Romantic classic"
      },
      "links": [
        { "rel": "http://opds-spec.org/acquisition", "href": "https://example.com/books/pride.epub", "type": "application/epub+zip" }
      ],
      "images": [
        { "href": "https://example.com/books/pride.jpg", "type": "image/jpeg" }
      ]
    }
  ]
}"#;

        let feed = parse_opds2_feed(json, "https://example.com/opds2").unwrap();
        assert_eq!(feed.title, "Open Library OPDS 2");
        assert_eq!(feed.opds_version, "opds2");
        assert_eq!(feed.entries.len(), 1);
        assert_eq!(feed.entries[0].title, "Pride and Prejudice");
        assert_eq!(feed.entries[0].authors, vec!["Jane Austen"]);
        assert_eq!(feed.entries[0].acquisition_links.len(), 1);
        assert_eq!(feed.entries[0].image_url, Some("https://example.com/books/pride.jpg".to_string()));
        assert_eq!(feed.next_page_url, Some("https://example.com/opds2?page=2".to_string()));
    }
}
