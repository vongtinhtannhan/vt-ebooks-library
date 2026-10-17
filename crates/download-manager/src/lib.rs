use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use book_domain::errors::AppError;
use futures::StreamExt;
use reqwest::Client;
use storage_sqlite::DbPool;
use tokio::fs::{self, File};
use tokio::io::AsyncWriteExt;
use tracing::info;
use uuid::Uuid;

pub struct DownloadManager {
    pool: DbPool,
    client: Client,
}

impl DownloadManager {
    pub fn new(pool: DbPool) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .expect("Failed to build HTTP client for download manager");

        Self { pool, client }
    }

    pub async fn start_download(
        &self,
        job_id: Uuid,
        url: String,
        destination_path: PathBuf,
        cancelled: Arc<AtomicBool>,
        progress_cb: Option<Box<dyn Fn(i64, Option<i64>) + Send + Sync>>,
    ) -> Result<PathBuf, AppError> {
        let part_path = PathBuf::from(format!("{}.part", destination_path.to_string_lossy()));

        if let Some(parent) = destination_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| AppError::Storage(format!("Failed to create destination dir: {}", e)))?;
        }

        let resp = self
            .client
            .get(&url)
            .header("User-Agent", "VT-Book-Library/1.0 (Download Manager)")
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to request download: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Internal(format!(
                "Download server returned status: {}",
                resp.status()
            )));
        }

        let total_bytes = resp.content_length().map(|l| l as i64);
        let mut file = File::create(&part_path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to create part file: {}", e)))?;

        let mut downloaded: i64 = 0;
        let mut stream = resp.bytes_stream();

        while let Some(chunk_res) = stream.next().await {
            if cancelled.load(Ordering::Relaxed) {
                drop(file);
                fs::remove_file(&part_path).await.ok();
                return Err(AppError::Job("Download cancelled by user".into()));
            }

            let chunk = chunk_res
                .map_err(|e| AppError::Internal(format!("Error while streaming download: {}", e)))?;

            file.write_all(&chunk)
                .await
                .map_err(|e| AppError::Storage(format!("Error writing to disk: {}", e)))?;

            downloaded += chunk.len() as i64;

            if let Some(ref cb) = progress_cb {
                cb(downloaded, total_bytes);
            }
        }

        file.flush()
            .await
            .map_err(|e| AppError::Storage(format!("Failed to flush file: {}", e)))?;
        drop(file);

        // Atomic rename from .part to target path
        fs::rename(&part_path, &destination_path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to finalize downloaded file: {}", e)))?;

        info!("Download completed successfully for: {:?}", destination_path);

        // Update download_jobs in DB
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            "UPDATE download_jobs SET state = 'completed', bytes_done = ?, total_bytes = ?, updated_at = ? WHERE id = ?"
        )
        .bind(downloaded)
        .bind(total_bytes)
        .bind(now_str)
        .bind(job_id.to_string())
        .execute(&self.pool)
        .await
        .ok();

        Ok(destination_path)
    }
}
