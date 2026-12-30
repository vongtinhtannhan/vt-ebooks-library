use super::*;
use std::fs;

#[test]
fn import_copies_supported_books_from_files_and_folders() {
    let from = tempfile::tempdir().unwrap();
    let to = tempfile::tempdir().unwrap();
    fs::create_dir(from.path().join("sub")).unwrap();
    fs::write(from.path().join("a.epub"), b"one").unwrap();
    fs::write(from.path().join("sub/b.PDF"), b"two").unwrap();
    fs::write(from.path().join("notes.xlsx"), b"no").unwrap();
    let dropped = [from.path().to_path_buf()];

    assert_eq!(import::copy_books(&dropped, to.path()).unwrap(), 2);
    assert_eq!(import::copy_books(&dropped, to.path()).unwrap(), 0, "identical files are not copied twice");

    fs::write(from.path().join("a.epub"), b"another").unwrap();
    assert_eq!(import::copy_books(&dropped, to.path()).unwrap(), 1, "a different file keeps both");
    assert_eq!(fs::read(to.path().join("a.epub")).unwrap(), b"one");
    assert_eq!(fs::read(to.path().join("a (2).epub")).unwrap(), b"another");
}

#[test]
fn open_library_results_become_candidates() {
    let body = r#"{"docs":[{"title":"Dế Mèn","author_name":["Tô Hoài"],"publisher":["Kim Đồng"],"first_publish_year":1941,"language":["vie"],"cover_i":42,"subject":["Truyện","Thiếu nhi"]},{"author_name":["no title"]}]}"#;
    let found = online::parse_open_library(body).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].title, "Dế Mèn");
    assert_eq!(found[0].authors, ["Tô Hoài"]);
    assert_eq!((found[0].year, found[0].cover_id, found[0].language.as_deref()), (Some(1941), Some(42), Some("vie")));
    assert!(online::parse_open_library("<html>").is_err());
}

#[test]
fn wiktionary_definitions_lose_their_markup() {
    let body = r#"{"en":[{"partOfSpeech":"Noun","language":"English","definitions":[{"definition":"A <a href=\"x\">bound</a> set of &quot;pages&quot;."},{"definition":""}]}]}"#;
    let found = online::parse_wiktionary(body).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!((found[0].language.as_str(), found[0].part_of_speech.as_str()), ("English", "Noun"));
    assert_eq!(found[0].meanings, ["A bound set of \"pages\"."]);
}

#[test]
fn changed_paths_map_to_their_source() {
    let books = std::path::PathBuf::from("/lib/books");
    let other = std::path::PathBuf::from("/lib/booksellers");
    let id = uuid::Uuid::new_v4();
    let roots = [(id, books.clone()), (uuid::Uuid::new_v4(), other)];
    assert_eq!(watch::sources_touched(&roots, &[books.join("x/y.epub"), books.join("z.pdf")]), [id]);
    assert!(watch::sources_touched(&roots, &[books.join("y.epub.part"), books.join("notes.xlsx")]).is_empty());
}

#[cfg(windows)]
#[test]
fn passwords_round_trip_through_the_credential_manager() {
    let key = format!("test:{}", uuid::Uuid::new_v4());
    assert_eq!(secrets::load(&key).unwrap(), None);
    secrets::save(&key, "người dùng", "mật khẩu").unwrap();
    assert_eq!(secrets::load(&key).unwrap(), Some(("người dùng".into(), "mật khẩu".into())));
    secrets::delete(&key).unwrap();
    assert_eq!(secrets::load(&key).unwrap(), None);
    secrets::delete(&key).unwrap();
}

#[cfg(windows)]
#[test]
fn ocr_rejects_bytes_that_are_not_an_image() {
    assert!(ocr::recognize(b"not an image", None).is_err());
}

/// Set OCR_TEST_IMAGE to a picture containing the word HELLO to check real recognition.
#[cfg(windows)]
#[test]
fn ocr_reads_text_from_a_picture() {
    let Ok(path) = std::env::var("OCR_TEST_IMAGE") else { return };
    let text = ocr::recognize(&fs::read(path).unwrap(), None).unwrap();
    assert!(text.to_uppercase().contains("HELLO"), "{text}");
}
