use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use book_domain::models::{
    CreateSourceInput, ReaderLocation, SaveProgressInput, SourceAvailability, SourceKind,
    SourceMode, UpsertAnnotationInput,
};
use file_scanner::{FileScanner, ScanOptions};
use library_core::LibraryService;
use reading_core::ReadingService;
use sha2::{Digest, Sha256};
use storage_sqlite::connection::init_in_memory_db;
use storage_sqlite::repositories::JobRepository;
use storage_sqlite::SearchRepository;
use tempfile::tempdir;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn create_sample_epub<P: AsRef<Path>>(dest: P, title: &str, author: &str) -> Vec<u8> {
    let file = File::create(dest.as_ref()).expect("Failed to create epub file");
    let mut zip = ZipWriter::new(file);

    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

    // 1. mimetype (must be first and uncompressed)
    zip.start_file("mimetype", options).unwrap();
    zip.write_all(b"application/epub+zip").unwrap();

    // 2. META-INF/container.xml
    zip.start_file("META-INF/container.xml", SimpleFileOptions::default()).unwrap();
    let container = r#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#;
    zip.write_all(container.as_bytes()).unwrap();

    // 3. OEBPS/content.opf
    zip.start_file("OEBPS/content.opf", SimpleFileOptions::default()).unwrap();
    let opf = format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>{}</dc:title>
    <dc:creator>{}</dc:creator>
    <dc:language>vi</dc:language>
    <dc:identifier id="pub-id">urn:uuid:12345678-1234-5678-1234-567812345678</dc:identifier>
  </metadata>
  <manifest>
    <item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="chapter1"/>
  </spine>
</package>"#,
        title, author
    );
    zip.write_all(opf.as_bytes()).unwrap();

    // 4. OEBPS/chapter1.xhtml
    zip.start_file("OEBPS/chapter1.xhtml", SimpleFileOptions::default()).unwrap();
    let chapter = r#"<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chương 1</title></head>
  <body>
    <h1>Chương 1: Khởi đầu mới</h1>
    <p>Chào mừng bạn đến với VT Book Library. Đọc sách là một niềm vui lớn.</p>
  </body>
</html>"#;
    zip.write_all(chapter.as_bytes()).unwrap();

    zip.finish().unwrap();

    // Calculate sha256 of created epub
    let bytes = fs::read(dest.as_ref()).unwrap();
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    hasher.finalize().to_vec()
}

#[tokio::test]
async fn test_m0_vertical_slice_end_to_end() {
    let temp = tempdir().expect("Failed to create tempdir");
    let books_dir = temp.path().join("Books");
    let covers_dir = temp.path().join("Covers");
    fs::create_dir_all(&books_dir).unwrap();
    fs::create_dir_all(&covers_dir).unwrap();

    // 1. Create a fixture EPUB in the books directory
    let epub_path = books_dir.join("truyen_kieu.epub");
    let original_hash = create_sample_epub(&epub_path, "Truyện Kiều", "Nguyễn Du");

    // 2. Initialize Database & Services
    let pool = init_in_memory_db().await.expect("DB init failed");
    let library = LibraryService::new(pool.clone(), covers_dir.clone());
    let reading = ReadingService::new(pool.clone());

    // 3. Register Sources: 1 Local source and 1 Simulated UNC NAS source
    let local_source = library
        .add_source(CreateSourceInput {
            name: "Local Library".to_string(),
            root_path: books_dir.to_string_lossy().to_string(),
            kind: Some(SourceKind::Local),
            mode: Some(SourceMode::Reference),
        })
        .await
        .expect("Add local source failed");

    let nas_source = library
        .add_source(CreateSourceInput {
            name: "Home NAS Ebooks".to_string(),
            root_path: r"\\192.168.1.200\NonExistentShare\Books".to_string(),
            kind: Some(SourceKind::Smb),
            mode: Some(SourceMode::Reference),
        })
        .await
        .expect("Add NAS source failed");

    // Verify source availability check
    let checked_local = library.check_source(local_source.id).await.unwrap();
    assert_eq!(checked_local.availability, SourceAvailability::Online);

    let checked_nas = library.check_source(nas_source.id).await.unwrap();
    assert_eq!(checked_nas.availability, SourceAvailability::Offline);

    // 4. Run Scanner on Local Source
    let job = JobRepository::create_import_job(&pool, local_source.id)
        .await
        .unwrap();

    let scanner = FileScanner::new(pool.clone());
    let scan_opts = ScanOptions {
        calculate_hash: true,
        covers_dir: covers_dir.clone(),
    };

    scanner
        .scan_source(job.id, local_source.id, scan_opts, None)
        .await
        .expect("Scan failed");

    let finished_job = JobRepository::get_job(&pool, job.id).await.unwrap().unwrap();
    assert_eq!(finished_job.state, book_domain::models::JobState::Completed);
    assert_eq!(finished_job.processed_files, 1);
    assert_eq!(finished_job.error_count, 0);

    // 5. Query Books Catalog
    let books = library.list_books(10, 0, None, None, None, None).await.unwrap();
    assert_eq!(books.len(), 1);

    let book_item = &books[0];
    assert_eq!(book_item.book.title, "Truyện Kiều");
    assert_eq!(book_item.authors.len(), 1);
    assert_eq!(book_item.authors[0].name, "Nguyễn Du");
    assert_eq!(book_item.files.len(), 1);
    assert_eq!(book_item.files[0].format, book_domain::models::BookFormat::Epub);

    // 6. Reader: Prepare & Restore Reading Position
    let book_file_id = book_item.files[0].id;
    let (prep_file, prep_path) = reading.prepare(book_file_id).await.unwrap();
    assert_eq!(prep_file.id, book_file_id);
    assert!(prep_path.exists());

    // Save reading position CFI
    let saved = reading
        .save_progress(SaveProgressInput {
            book_file_id,
            location: ReaderLocation::EpubCfi {
                chapter: None,
                cfi: "epubcfi(/6/2[chapter1]!/4/2/10)".to_string(),
            },
            percent: 45.0,
        })
        .await
        .unwrap();
    assert_eq!(saved.percent, 45.0);

    // Reopen and restore position
    let resumed = reading.get_progress(book_file_id).await.unwrap().unwrap();
    assert_eq!(resumed.percent, 45.0);
    assert!(resumed.locator_json.contains("epubcfi(/6/2[chapter1]!/4/2/10)"));

    let annotation = reading
        .upsert_annotation(UpsertAnnotationInput {
            id: None,
            book_file_id,
            location: ReaderLocation::EpubCfi {
                cfi: "epubcfi(/6/2[chapter1]!/4/2,/1:0,/1:10)".into(),
                chapter: Some("chapter1.xhtml".into()),
            },
            annotation_kind: Some("note".into()),
            quote: Some("Truyện Kiều".into()),
            note: Some("Ghi chú tiếng Việt".into()),
            color: Some("#facc15".into()),
        })
        .await
        .unwrap();
    let restored = reading.list_annotations(book_file_id).await.unwrap();
    assert_eq!(restored[0].annotation_kind.as_deref(), Some("note"));
    assert_eq!(restored[0].quote.as_deref(), Some("Truyện Kiều"));
    assert!(restored[0].locator_json.contains("chapter1.xhtml"));
    reading.delete_annotation(uuid::Uuid::new_v4(), annotation.id).await.unwrap();
    assert_eq!(reading.list_annotations(book_file_id).await.unwrap().len(), 1);
    reading.delete_annotation(book_file_id, annotation.id).await.unwrap();
    assert!(reading.list_annotations(book_file_id).await.unwrap().is_empty());

    let pending = SearchRepository::pending_content(&pool, "").await.unwrap();
    assert_eq!(pending.len(), 1);
    let (id, _, version, _) = &pending[0];
    let chunks = [(Some(0), 12, "Châu sa có trong nội dung EPUB.".to_owned())];
    assert!(SearchRepository::replace_content(&pool, id, version, &chunks).await.unwrap());
    let hits = SearchRepository::search_content(&pool, "chau sa").await.unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].4, hits[0].5), (Some(0), 12));
    assert!(hits[0].6.contains("\u{1}Châu sa\u{2}"));
    assert!(!SearchRepository::replace_content(&pool, id, "stale-version", &[]).await.unwrap());
    assert!(SearchRepository::replace_content(&pool, id, version, &[(Some(0), 0, "Nội dung cập nhật.".into())]).await.unwrap());
    assert!(SearchRepository::search_content(&pool, "chau sa").await.unwrap().is_empty());

    // 7. Verify Immutability of Original Book File
    let after_bytes = fs::read(&epub_path).unwrap();
    let mut after_hasher = Sha256::new();
    after_hasher.update(&after_bytes);
    let after_hash = after_hasher.finalize().to_vec();

    assert_eq!(
        original_hash, after_hash,
        "Original file must remain strictly unmutated during scanning and reading"
    );

    // 8. Test Search Query
    let search_results = library.list_books(10, 0, Some("Nguyễn Du"), None, None, None).await.unwrap();
    assert_eq!(search_results.len(), 1);
    assert_eq!(search_results[0].book.title, "Truyện Kiều");

    let no_match = library.list_books(10, 0, Some("Shakespeare"), None, None, None).await.unwrap();
    assert_eq!(no_match.len(), 0);

    library.remove_source(local_source.id, true).await.unwrap();
    assert!(SearchRepository::search_content(&pool, "Nội dung cập nhật").await.unwrap().is_empty());
}

#[test]
fn cbz_reads_only_raster_entries_in_natural_order() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("comic.cbz");
    let mut zip = ZipWriter::new(File::create(&path).unwrap());
    for (file, content) in [
        ("chapter/10.png", b"ten".as_slice()),
        ("chapter/2.JPG", b"two".as_slice()),
        ("chapter/1.webp", b"one".as_slice()),
        ("chapter/0.svg", b"ignored".as_slice()),
        ("__MACOSX/0.jpg", b"ignored".as_slice()),
    ] {
        zip.start_file(file, SimpleFileOptions::default()).unwrap();
        zip.write_all(content).unwrap();
    }
    zip.finish().unwrap();
    assert_eq!(reading_core::comic::page_count(&path).unwrap(), 3);
    assert_eq!(reading_core::comic::read_page(&path, 0).unwrap(), b"one");
    assert_eq!(reading_core::comic::read_page(&path, 1).unwrap(), b"two");
    assert_eq!(reading_core::comic::read_page(&path, 2).unwrap(), b"ten");
    assert!(reading_core::comic::read_page(&path, 3).is_err());
}
