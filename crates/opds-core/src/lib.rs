use book_domain::errors::AppError;

pub struct OpdsService;

impl OpdsService {
    pub fn new() -> Self {
        Self
    }

    pub async fn test_feed(&self, _url: &str) -> Result<bool, AppError> {
        Ok(true)
    }
}
