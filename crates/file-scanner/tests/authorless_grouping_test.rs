use std::fs::{self, File};
use std::io::Write;

use book_domain::models::{CreateSourceInput, SourceKind, SourceMode};
use file_scanner::{FileScanner, ScanOptions};
use storage_sqlite::connection::init_in_memory_db;
use storage_sqlite::repositories::{BookRepository, JobRepository, SourceRepository};
use tempfile::tempdir;

fn write_cbz(path: &std::path::Path) {
    let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
    zip.start_file("001.jpg", zip::write::SimpleFileOptions::default()).unwrap();
    zip.write_all(b"not really an image").unwrap();
    zip.finish().unwrap();
}

#[tokio::test]
async fn same_title_without_author_only_groups_files_that_belong_together() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("Books");
    fs::create_dir_all(root.join("a")).unwrap();
    fs::create_dir_all(root.join("b")).unwrap();
    // Two different books that happen to share a file name.
    fs::write(root.join("a/tap-1.txt"), "Truyện thứ nhất").unwrap();
    fs::write(root.join("b/tap-1.txt"), "Truyện thứ hai").unwrap();
    // A second format of the first one, next to it.
    write_cbz(&root.join("a/tap-1.cbz"));

    let pool = init_in_memory_db().await.unwrap();
    let source = SourceRepository::create(
        &pool,
        CreateSourceInput {
            name: "Test".into(),
            root_path: root.to_string_lossy().into(),
            kind: Some(SourceKind::Local),
            mode: Some(SourceMode::Reference),
        },
    )
    .await
    .unwrap();
    let job = JobRepository::create_import_job(&pool, source.id).await.unwrap();
    FileScanner::new(pool.clone())
        .scan_source(job.id, source.id, ScanOptions { calculate_hash: true, covers_dir: temp.path().join("covers") }, None)
        .await
        .unwrap();

    let books = BookRepository::list_books(&pool, 10, 0, None, None, None, None).await.unwrap();
    let mut file_counts: Vec<usize> = books.iter().map(|book| book.files.len()).collect();
    file_counts.sort();
    assert_eq!(file_counts, vec![1, 2]);
}
