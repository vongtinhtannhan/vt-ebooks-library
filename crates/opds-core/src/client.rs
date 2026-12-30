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
            // Do not follow a redirect after attaching Basic Auth.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("Failed to build HTTP client");
        Self { client }
    }

    pub async fn fetch_feed(
        &self,
        feed_url: &str,
        username: Option<&str>,
        password: Option<&str>,
        auth_origin: Option<&str>,
    ) -> Result<OpdsFeed, AppError> {
        let parsed_url = Url::parse(feed_url)
            .map_err(|e| AppError::Validation(format!("Invalid OPDS URL: {}", e)))?;

        // Basic SSRF check: ensure scheme is http or https
        if parsed_url.scheme() != "http" && parsed_url.scheme() != "https" {
            return Err(AppError::Security("Only HTTP and HTTPS URLs are allowed".into()));
        }
        if !parsed_url.username().is_empty() || parsed_url.password().is_some() {
            return Err(AppError::Security("Credentials must not be embedded in an OPDS URL".into()));
        }
        if username.is_some_and(|name| !name.is_empty()) {
            let allowed = auth_origin.and_then(|origin| Url::parse(origin).ok())
                .ok_or_else(|| AppError::Security("Credential origin is missing or invalid".into()))?;
            if parsed_url.origin() != allowed.origin() || parsed_url.scheme() != "https" {
                return Err(AppError::Security("OPDS credentials are only sent to the configured HTTPS origin".into()));
            }
        }

        let mut req = self
            .client
            .get(feed_url)
            .header("User-Agent", "VT-Book-Library/1.0 (OPDS Client)")
            .header("Accept", "application/atom+xml,application/xml,application/opds+json,application/json,*/*");

        // 1. If explicit username provided, use basic_auth
        if let Some(user) = username {
            if !user.is_empty() {
                req = req.basic_auth(user, password);
            }
        } else if !parsed_url.username().is_empty() {
            // 2. If credentials embedded in URL: http://user:pass@host/opds
            req = req.basic_auth(parsed_url.username(), parsed_url.password());
        }

        let resp = req
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Network error requesting OPDS feed: {}", e)))?;

        if resp.status() == StatusCode::UNAUTHORIZED || resp.status() == StatusCode::FORBIDDEN {
            return Err(AppError::Unauthorized(format!("Authentication required for feed (HTTP {}): Vui lòng kiểm tra lại tài khoản hoặc mật khẩu.", resp.status())));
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

        const MAX_FEED_BYTES: usize = 8 * 1024 * 1024;
        if resp.content_length().is_some_and(|length| length > MAX_FEED_BYTES as u64) {
            return Err(AppError::Validation("OPDS feed exceeds the 8 MiB limit".into()));
        }
        let mut body = Vec::new();
        let mut response = resp;
        while let Some(chunk) = response.chunk().await
            .map_err(|e| AppError::Internal(format!("Failed to read OPDS response: {e}")))? {
            if body.len().saturating_add(chunk.len()) > MAX_FEED_BYTES {
                return Err(AppError::Validation("OPDS feed exceeds the 8 MiB limit".into()));
            }
            body.extend_from_slice(&chunk);
        }
        let text = String::from_utf8(body)
            .map_err(|e| AppError::Parser(format!("OPDS feed is not valid UTF-8: {e}")))?;

        // Auto-detect format by MIME or content inspection
        if content_type.contains("json") || text.trim_start().starts_with('{') {
            parse_opds2_feed(&text, feed_url)
        } else {
            parse_opds1_feed(&text, feed_url)
        }
    }
}
