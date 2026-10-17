use std::time::Duration;
use book_domain::errors::AppError;
use reqwest::{Client, StatusCode};
use url::Url;
use crate::models::OpdsFeed;
use crate::opds1::parse_opds1_feed;
use crate::opds2::parse_opds2_feed;

pub struct OpdsClient {
    client: Client,
}

impl Default for OpdsClient {
    fn default() -> Self {
        Self::new()
    }
}

impl OpdsClient {
    pub fn new() -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("Failed to build HTTP client");
        Self { client }
    }

    pub async fn fetch_feed(&self, feed_url: &str) -> Result<OpdsFeed, AppError> {
        let parsed_url = Url::parse(feed_url)
            .map_err(|e| AppError::Validation(format!("Invalid OPDS URL: {}", e)))?;

        // Basic SSRF check: ensure scheme is http or https
        if parsed_url.scheme() != "http" && parsed_url.scheme() != "https" {
            return Err(AppError::Security("Only HTTP and HTTPS URLs are allowed".into()));
        }

        let resp = self
            .client
            .get(feed_url)
            .header("User-Agent", "VT-Book-Library/1.0 (OPDS Client)")
            .header("Accept", "application/atom+xml,application/xml,application/opds+json,application/json,*/*")
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Network error requesting OPDS feed: {}", e)))?;

        if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
            return Err(AppError::Unauthorized(format!("Authentication required for feed: {}", resp.status())));
        }

        if !resp.status().is_success() {
            return Err(AppError::Internal(format!("HTTP error fetching feed: {}", resp.status())));
        }

        let content_type = resp
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .unwrap_or("")
            .to_string();

        let text = resp
            .text()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to read response body: {}", e)))?;

        // Auto-detect format by MIME or content inspection
        if content_type.contains("json") || text.trim_start().starts_with('{') {
            parse_opds2_feed(&text, feed_url)
        } else {
            parse_opds1_feed(&text, feed_url)
        }
    }
}
