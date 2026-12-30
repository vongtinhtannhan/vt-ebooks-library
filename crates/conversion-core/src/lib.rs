use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::process::Stdio;
use std::time::Duration;
use book_domain::errors::AppError;
use serde::{Deserialize, Serialize};
use storage_sqlite::DbPool;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Notify;
use tracing::{error, info};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalibreInfo {
    pub is_installed: bool,
    pub executable_path: Option<String>,
    pub version: Option<String>,
}

pub struct ConversionService {
    pool: DbPool,
    cancellations: Mutex<HashMap<Uuid, Arc<Notify>>>,
}

/// Calibre reports progress as lines that start with a percentage.
pub fn parse_progress(line: &str) -> Option<u8> {
    let (number, _) = line.trim_start().split_once('%')?;
    number.parse::<u8>().ok().filter(|value| *value <= 100)
}

impl ConversionService {
    pub fn new(pool: DbPool) -> Self {
        Self { pool, cancellations: Mutex::new(HashMap::new()) }
    }

    /// Detects if Calibre's ebook-convert tool is installed on the system
    pub async fn detect_calibre() -> CalibreInfo {
        let possible_paths = [
            "ebook-convert",
            r"C:\Program Files\Calibre2\ebook-convert.exe",
            r"C:\Program Files (x86)\Calibre2\ebook-convert.exe",
        ];

        for path in possible_paths {
            let output = tokio::time::timeout(Duration::from_secs(10), Command::new(path)
                .arg("--version")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .output()).await;

            if let Ok(Ok(out)) = output {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    return CalibreInfo {
                        is_installed: true,
                        executable_path: Some(path.to_string()),
                        version: Some(text),
                    };
                }
            }
        }

        CalibreInfo {
            is_installed: false,
            executable_path: None,
            version: None,
        }
    }

    /// Converts an ebook format using Calibre CLI with strict argument vectors
    pub async fn convert_ebook(
        &self,
        job_id: Uuid,
        input_path: &Path,
        output_path: &Path,
    ) -> Result<PathBuf, AppError> {
        let cancel = Arc::new(Notify::new());
        self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).insert(job_id, cancel.clone());
        let result = tokio::select! {
            result = self.convert_ebook_inner(job_id, input_path, output_path) => result,
            // Dropping the conversion kills Calibre (`kill_on_drop`).
            _ = cancel.notified() => {
                tokio::time::sleep(Duration::from_millis(300)).await;
                let _ = std::fs::remove_file(output_path);
                Err(AppError::Job("Conversion cancelled".into()))
            }
        };
        self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).remove(&job_id);
        if let Err(error) = &result {
            Self::fail_job(&self.pool, job_id, &error.to_string()).await;
        }
        result
    }

    /// Returns false when the job is no longer running.
    pub fn cancel(&self, job_id: Uuid) -> bool {
        match self.cancellations.lock().unwrap_or_else(|e| e.into_inner()).get(&job_id) {
            Some(cancel) => {
                cancel.notify_one();
                true
            }
            None => false,
        }
    }

    async fn convert_ebook_inner(
        &self,
        job_id: Uuid,
        input_path: &Path,
        output_path: &Path,
    ) -> Result<PathBuf, AppError> {
        let calibre = Self::detect_calibre().await;
        let exec_path = calibre.executable_path.ok_or_else(|| {
            AppError::NotFound(
                "Calibre (ebook-convert) is not installed on this system. Please install Calibre to convert ebooks.".into(),
            )
        })?;

        if !input_path.exists() {
            return Err(AppError::NotFound(format!("Input file does not exist: {:?}", input_path)));
        }
        if input_path == output_path {
            return Err(AppError::Validation("Conversion output must not overwrite the source file".into()));
        }
        if output_path.exists() {
            return Err(AppError::Conflict(format!("Conversion target already exists: {:?}", output_path)));
        }

        if let Some(parent) = output_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                AppError::Storage(format!("Failed to create output directory: {}", e))
            })?;
        }

        info!("Starting ebook conversion: {:?} -> {:?}", input_path, output_path);

        // Update job to running in DB
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query("UPDATE conversion_jobs SET status = 'running', converter_version = ?, updated_at = ? WHERE id = ?")
            .bind(&calibre.version)
            .bind(&now_str)
            .bind(job_id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| AppError::Storage(format!("Could not mark conversion as running: {e}")))?;

        // Safe process invocation using argument vector (NO shell)
        let mut child = Command::new(&exec_path)
            .arg(input_path)
            .arg(output_path)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| AppError::Internal(format!("Failed to spawn ebook-convert: {}", e)))?;

        let mut stderr_pipe = child.stderr.take();
        let stderr_task = tokio::spawn(async move {
            let mut text = Vec::new();
            if let Some(pipe) = stderr_pipe.as_mut() {
                let _ = pipe.read_to_end(&mut text).await;
            }
            text
        });
        let stdout_pipe = child.stdout.take();
        let pool = self.pool.clone();
        let run = async {
            let mut stdout = String::new();
            if let Some(pipe) = stdout_pipe {
                let mut lines = BufReader::new(pipe).lines();
                let mut last = 0;
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Some(progress) = parse_progress(&line).filter(|value| *value > last) {
                        last = progress;
                        let _ = sqlx::query("UPDATE conversion_jobs SET progress = ? WHERE id = ?")
                            .bind(progress as i64).bind(job_id.to_string()).execute(&pool).await;
                    }
                    if stdout.len() < 200_000 {
                        stdout.push_str(&line);
                        stdout.push('\n');
                    }
                }
            }
            child.wait().await.map(|status| (status, stdout))
        };

        // Large PDFs can take several minutes; the user can cancel at any time.
        let (status, stdout_str) = match tokio::time::timeout(Duration::from_secs(900), run).await {
            Ok(Ok(out)) => out,
            Ok(Err(e)) => {
                let err_msg = format!("Failed to read process output: {}", e);
                Self::fail_job(&self.pool, job_id, &err_msg).await;
                return Err(AppError::Internal(err_msg));
            }
            Err(_) => {
                let err_msg = "Conversion timed out after 15 minutes".to_string();
                Self::fail_job(&self.pool, job_id, &err_msg).await;
                return Err(AppError::Job(err_msg));
            }
        };

        let stderr_str = String::from_utf8_lossy(&stderr_task.await.unwrap_or_default()).to_string();
        let logs = format!("STDOUT:\n{}\n\nSTDERR:\n{}", stdout_str, stderr_str);

        if !status.success() || !output_path.exists() {
            let err_msg = format!("ebook-convert failed with exit code {:?}\n{}", status.code(), logs);
            error!("{}", err_msg);
            Self::fail_job(&self.pool, job_id, &err_msg).await;
            return Err(AppError::Job(err_msg));
        }

        // Persist converter output while keeping the job running until the library
        // command has successfully registered the generated file.
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            "UPDATE conversion_jobs SET output_path = ?, logs = ?, updated_at = ? WHERE id = ?"
        )
        .bind(output_path.to_string_lossy().to_string())
        .bind(&logs)
        .bind(&now_str)
        .bind(job_id.to_string())
        .execute(&self.pool)
        .await
        .ok();

        info!("Conversion completed successfully: {:?}", output_path);
        Ok(output_path.to_path_buf())
    }

    async fn fail_job(pool: &DbPool, job_id: Uuid, logs: &str) {
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query("UPDATE conversion_jobs SET status = 'failed', logs = ?, updated_at = ? WHERE id = ?")
            .bind(logs)
            .bind(&now_str)
            .bind(job_id.to_string())
            .execute(pool)
            .await
            .ok();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn calibre_progress_lines_are_read_as_percentages() {
        assert_eq!(super::parse_progress("34% Converting input to HTML..."), Some(34));
        assert_eq!(super::parse_progress("100% done"), Some(100));
        assert_eq!(super::parse_progress("Line 50% of text"), None);
        assert_eq!(super::parse_progress("InputFormatPlugin: EPUB"), None);
    }
}
