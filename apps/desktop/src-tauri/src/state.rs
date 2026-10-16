use std::path::PathBuf;
use std::sync::Arc;
use library_core::LibraryService;
use reading_core::ReadingService;
use search_core::SearchService;
use storage_sqlite::DbPool;

pub struct AppState {
    pub db: DbPool,
    pub data_dir: PathBuf,
    pub covers_dir: PathBuf,
    pub library: Arc<LibraryService>,
    pub reading: Arc<ReadingService>,
    pub search: Arc<SearchService>,
}

impl AppState {
    pub fn new(db: DbPool, data_dir: PathBuf) -> Self {
        let covers_dir = data_dir.join("covers");
        let library = Arc::new(LibraryService::new(db.clone(), covers_dir.clone()));
        let reading = Arc::new(ReadingService::new(db.clone()));
        let search = Arc::new(SearchService::new(db.clone()));

        Self {
            db,
            data_dir,
            covers_dir,
            library,
            reading,
            search,
        }
    }
}
