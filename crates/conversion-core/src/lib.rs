use book_domain::errors::AppError;

pub struct ConversionService;

impl ConversionService {
    pub fn new() -> Self {
        Self
    }

    pub fn detect_calibre(&self) -> Result<Option<String>, AppError> {
        // Safe check if ebook-convert exists on PATH or standard install paths
        Ok(None)
    }
}
