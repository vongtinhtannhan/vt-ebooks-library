use std::path::PathBuf;
use std::sync::Arc;
use backup_core::BackupService;
use conversion_core::ConversionService;
use download_manager::DownloadManager;
use epub_editor_core::EpubEditorService;
use library_core::LibraryService;
use opds_core::OpdsService;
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
    pub opds: Arc<OpdsService>,
    pub conversion: Arc<ConversionService>,
    pub editor: Arc<EpubEditorService>,
    pub download: Arc<DownloadManager>,
    pub backup: Arc<BackupService>,
    /// Present while automatic scanning is on.
    pub watcher: std::sync::Mutex<Option<extras_core::watch::RecommendedWatcher>>,
}

impl AppState {
    pub fn new(db: DbPool, data_dir: PathBuf) -> Self {
        let covers_dir = data_dir.join("covers");
        let temp_dir = data_dir.join("temp");
        std::fs::create_dir_all(&temp_dir).ok();

        let library = Arc::new(LibraryService::new(db.clone(), covers_dir.clone()));
        let reading = Arc::new(ReadingService::new(db.clone()));
        let search = Arc::new(SearchService::new(db.clone()));
        let opds = Arc::new(OpdsService::new());
        let conversion = Arc::new(ConversionService::new(db.clone()));
        let editor = Arc::new(EpubEditorService::new(db.clone(), temp_dir));
        let download = Arc::new(DownloadManager::new(db.clone()));
        let backup = Arc::new(BackupService::new(data_dir.clone()));

        Self {
            db,
            data_dir,
            covers_dir,
            library,
            reading,
            search,
            opds,
            conversion,
            editor,
            download,
            backup,
            watcher: Default::default(),
        }
    }
}
