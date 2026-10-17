use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use book_domain::errors::AppError;
use serde::{Deserialize, Serialize};
use storage_sqlite::DbPool;
use tokio::process::Command;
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
}

impl ConversionService {
    pub fn new(pool: DbPool) -> Self {
        Self { pool }
    }

    /// Detects if Calibre's ebook-convert tool is installed on the system
    pub async fn detect_calibre() -> CalibreInfo {
        let possible_paths = [
            "ebook-convert",
            r"C:\Program Files\Calibre2\ebook-convert.exe",
            r"C:\Program Files (x86)\Calibre2\ebook-convert.exe",
        ];

        for path in possible_paths {
            let output = Command::new(path)
                .arg("--version")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .await;

            if let Ok(out) = output {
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
        let calibre = Self::detect_calibre().await;
        let exec_path = calibre.executable_path.ok_or_else(|| {
            AppError::NotFound(
                "Calibre (ebook-convert) is not installed on this system. Please install Calibre to convert ebooks.".into(),
            )
        })?;

        if !input_path.exists() {
            return Err(AppError::NotFound(format!("Input file does not exist: {:?}", input_path)));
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
            .ok();

        // Safe process invocation using argument vector (NO shell)
        let child = Command::new(&exec_path)
            .arg(input_path)
            .arg(output_path)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AppError::Internal(format!("Failed to spawn ebook-convert: {}", e)))?;

        // Timeout of 3 minutes
        let timeout_res = tokio::time::timeout(Duration::from_secs(180), child.wait_with_output()).await;

        let output = match timeout_res {
            Ok(Ok(out)) => out,
            Ok(Err(e)) => {
                let err_msg = format!("Failed to read process output: {}", e);
                Self::fail_job(&self.pool, job_id, &err_msg).await;
                return Err(AppError::Internal(err_msg));
            }
            Err(_) => {
                let err_msg = "Conversion timed out after 180 seconds".to_string();
                Self::fail_job(&self.pool, job_id, &err_msg).await;
                return Err(AppError::Job(err_msg));
            }
        };

        let stdout_str = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr_str = String::from_utf8_lossy(&output.stderr).to_string();
        let logs = format!("STDOUT:\n{}\n\nSTDERR:\n{}", stdout_str, stderr_str);

        if !output.status.success() || !output_path.exists() {
            let err_msg = format!("ebook-convert failed with exit code {:?}\n{}", output.status.code(), logs);
            error!("{}", err_msg);
            Self::fail_job(&self.pool, job_id, &err_msg).await;
            return Err(AppError::Job(err_msg));
        }

        // Complete job in DB
        let now_str = chrono::Utc::now().to_rfc3339();
        sqlx::query(
            "UPDATE conversion_jobs SET status = 'completed', output_path = ?, logs = ?, updated_at = ? WHERE id = ?"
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
