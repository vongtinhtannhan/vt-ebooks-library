CREATE TABLE content_index_files (
    file_id TEXT PRIMARY KEY REFERENCES book_files(id) ON DELETE CASCADE,
    file_version TEXT NOT NULL
);
CREATE VIRTUAL TABLE content_fts USING fts5(
    file_id UNINDEXED, section UNINDEXED, start_offset UNINDEXED, body,
    tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER content_index_file_removed BEFORE DELETE ON book_files
BEGIN
    DELETE FROM content_fts WHERE file_id = OLD.id;
END;
CREATE TRIGGER content_index_source_changed AFTER UPDATE OF detached, root_path ON library_sources
WHEN NEW.detached <> OLD.detached OR NEW.root_path <> OLD.root_path
BEGIN
    DELETE FROM content_fts WHERE file_id IN (SELECT id FROM book_files WHERE source_id = NEW.id);
    DELETE FROM content_index_files WHERE file_id IN (SELECT id FROM book_files WHERE source_id = NEW.id);
END;
