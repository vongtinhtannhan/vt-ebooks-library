use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use book_domain::errors::AppError;
use futures::StreamExt;
use quick_xml::{events::Event, Reader};
use reqwest::Client;
use storage_sqlite::DbPool;
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tracing::info;
use uuid::Uuid;

pub struct DownloadManager {
    pool: DbPool,
    client: Client,
    cancellations: std::sync::Mutex<std::collections::HashMap<Uuid, Arc<AtomicBool>>>,
}

impl DownloadManager {
    pub fn new(pool: DbPool) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("Failed to build HTTP client for download manager");

        Self { pool, client, cancellations: Default::default() }
    }

    /// Flag to hand to `start_download` so that `cancel` can reach it.
    pub fn register(&self, job_id: Uuid) -> Arc<AtomicBool> {
        self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).entry(job_id).or_default().clone()
    }

    pub fn cancel(&self, job_id: Uuid) -> bool {
        match self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).get(&job_id) {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }

    pub async fn start_download(
        &self,
        job_id: Uuid,
        url: String,
        destination_path: PathBuf,
        cancelled: Arc<AtomicBool>,
        credentials: Option<(String, String)>,
        progress_cb: Option<Box<dyn Fn(i64, Option<i64>) + Send + Sync>>,
    ) -> Result<PathBuf, AppError> {
        let part_path = destination_path.with_file_name(format!(".{}.{}.part", destination_path.file_name().and_then(|n| n.to_str()).unwrap_or("download"), job_id));

        if let Some(parent) = destination_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| AppError::Storage(format!("Failed to create destination dir: {}", e)))?;
        }

        let _ = sqlx::query("UPDATE download_jobs SET state = 'running', updated_at = ? WHERE id = ?")
            .bind(chrono::Utc::now().to_rfc3339()).bind(job_id.to_string()).execute(&self.pool).await;
        let result = async {
        let mut request = self.client.get(&url)
            .header("User-Agent", "VT-Book-Library/1.0 (Download Manager)")
            ;
        if let Some((username, password)) = credentials.as_ref() {
            request = request.basic_auth(username, Some(password));
        }
        let resp = request.send()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to request download: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Internal(format!(
                "Download server returned status: {}",
                resp.status()
            )));
        }

        let total_bytes = resp.content_length().map(|l| l as i64);
        const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
        if total_bytes.is_some_and(|bytes| bytes as u64 > MAX_DOWNLOAD_BYTES) {
            return Err(AppError::Validation("Download exceeds the 512 MiB limit".into()));
        }
        let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(&part_path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to create part file: {}", e)))?;

        let mut downloaded: i64 = 0;
        let mut last_db_update = 0_i64;
        let extension = destination_path.extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase();
        let prefix_limit = if extension == "fb2" { 65_536 } else { 8 };
        let mut signature = Vec::with_capacity(prefix_limit);
        let mut stream = resp.bytes_stream();

        while let Some(chunk_res) = stream.next().await {
            if cancelled.load(Ordering::Relaxed) {
                drop(file);
                fs::remove_file(&part_path).await.ok();
                return Err(AppError::Job("Download cancelled by user".into()));
            }

            let chunk = chunk_res
                .map_err(|e| AppError::Internal(format!("Error while streaming download: {}", e)))?;
            if signature.len() < prefix_limit {
                signature.extend_from_slice(&chunk[..chunk.len().min(prefix_limit - signature.len())]);
            }

            if downloaded as u64 + chunk.len() as u64 > MAX_DOWNLOAD_BYTES {
                drop(file);
                let _ = fs::remove_file(&part_path).await;
                return Err(AppError::Validation("Download exceeds the 512 MiB limit".into()));
            }

            file.write_all(&chunk)
                .await
                .map_err(|e| AppError::Storage(format!("Error writing to disk: {}", e)))?;

            downloaded += chunk.len() as i64;

            if let Some(ref cb) = progress_cb {
                cb(downloaded, total_bytes);
            }
            if downloaded - last_db_update >= 1024 * 1024 {
                last_db_update = downloaded;
                sqlx::query("UPDATE download_jobs SET bytes_done = ?, total_bytes = ?, updated_at = ? WHERE id = ?")
                    .bind(downloaded).bind(total_bytes).bind(chrono::Utc::now().to_rfc3339())
                    .bind(job_id.to_string()).execute(&self.pool).await.ok();
            }
        }

        file.flush()
            .await
            .map_err(|e| AppError::Storage(format!("Failed to flush file: {}", e)))?;
        drop(file);

        let signature_valid = match extension.as_str() {
            "pdf" => signature.starts_with(b"%PDF-"),
            "epub" | "cbz" => signature.starts_with(b"PK\x03\x04"),
            "fb2" => fb2_signature(&signature),
            _ => false,
        };
        if !signature_valid {
            let _ = fs::remove_file(&part_path).await;
            return Err(AppError::Validation(format!("Downloaded file signature does not match {extension}")));
        }

        // Atomic rename from .part to target path
        if destination_path.exists() {
            let _ = fs::remove_file(&part_path).await;
            return Err(AppError::Conflict("A file with this name already exists".into()));
        }
        fs::rename(&part_path, &destination_path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to finalize downloaded file: {}", e)))?;

        info!("Download completed successfully for: {:?}", destination_path);

        Ok(destination_path)
        }.await;
        self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).remove(&job_id);
        if let Err(ref error) = result {
            let _ = fs::remove_file(&part_path).await;
            let _ = sqlx::query("UPDATE download_jobs SET state = 'failed', updated_at = ? WHERE id = ?")
                .bind(chrono::Utc::now().to_rfc3339()).bind(job_id.to_string()).execute(&self.pool).await;
            tracing::warn!("Download job {} failed: {}", job_id, error);
        }
        result
    }
}

fn fb2_signature(prefix: &[u8]) -> bool {
    let decoded;
    let bytes = if prefix.starts_with(&[0xff, 0xfe]) || prefix.starts_with(&[0xfe, 0xff]) {
        let little_endian = prefix[0] == 0xff;
        decoded = String::from_utf16_lossy(&prefix[2..].chunks_exact(2).map(|pair| {
            if little_endian { u16::from_le_bytes([pair[0], pair[1]]) }
            else { u16::from_be_bytes([pair[0], pair[1]]) }
        }).collect::<Vec<_>>());
        decoded.as_bytes()
    } else {
        prefix.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(prefix)
    };
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().trim_text(true);
    loop {
        match reader.read_event() {
            Ok(Event::Start(tag) | Event::Empty(tag)) => return tag.local_name().as_ref() == b"FictionBook",
            Ok(Event::Comment(_) | Event::Decl(_) | Event::PI(_)) => {}
            _ => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fb2_signature;

    #[test]
    fn fictionbook_download_requires_an_fb2_root() {
        let xml = "<?xml version=\"1.0\"?>\n<!-- catalog -->\n<FictionBook><body/></FictionBook>";
        assert!(fb2_signature(xml.as_bytes()));
        let mut utf16 = vec![0xff, 0xfe];
        utf16.extend(xml.encode_utf16().flat_map(u16::to_le_bytes));
        assert!(fb2_signature(&utf16));
        assert!(!fb2_signature(b"<!doctype html><html>403</html>"));
    }
}
