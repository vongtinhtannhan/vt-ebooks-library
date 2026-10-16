use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppErrorDto {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retryable: Option<bool>,
}

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Source inaccessible: {0}")]
    SourceInaccessible(String),

    #[error("Storage error: {0}")]
    Storage(String),

    #[error("Parser error: {0}")]
    Parser(String),

    #[error("Job error: {0}")]
    Job(String),

    #[error("Reader error: {0}")]
    Reader(String),

    #[error("Conflict: {0}")]
    Conflict(String),

    #[error("Unauthorized: {0}")]
    Unauthorized(String),

    #[error("Security violation: {0}")]
    Security(String),

    #[error("Internal error: {0}")]
    Internal(String),
}

impl AppError {
    pub fn to_dto(&self) -> AppErrorDto {
        match self {
            AppError::NotFound(msg) => AppErrorDto {
                code: "NOT_FOUND".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Validation(msg) => AppErrorDto {
                code: "VALIDATION_FAILED".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::SourceInaccessible(msg) => AppErrorDto {
                code: "SOURCE_INACCESSIBLE".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(true),
            },
            AppError::Storage(msg) => AppErrorDto {
                code: "STORAGE_ERROR".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Parser(msg) => AppErrorDto {
                code: "PARSER_ERROR".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Job(msg) => AppErrorDto {
                code: "JOB_ERROR".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(true),
            },
            AppError::Reader(msg) => AppErrorDto {
                code: "READER_ERROR".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Conflict(msg) => AppErrorDto {
                code: "CONFLICT".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Unauthorized(msg) => AppErrorDto {
                code: "UNAUTHORIZED".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Security(msg) => AppErrorDto {
                code: "SECURITY_VIOLATION".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
            AppError::Internal(msg) => AppErrorDto {
                code: "INTERNAL_ERROR".into(),
                message: msg.clone(),
                details: None,
                retryable: Some(false),
            },
        }
    }
}
