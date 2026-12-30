-- Trash, favourites, ratings, manual read state, series and reading time.
ALTER TABLE books ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN read_override TEXT;
ALTER TABLE books ADD COLUMN deleted_at TEXT;
CREATE INDEX idx_books_deleted ON books(deleted_at);

ALTER TABLE conversion_jobs ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;

CREATE TABLE series (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);

CREATE TABLE reading_time (
    day TEXT NOT NULL,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, book_id)
);

-- Reading a book again takes precedence over an earlier manual mark.
CREATE TRIGGER read_override_cleared_insert AFTER INSERT ON reading_progress
BEGIN
    UPDATE books SET read_override = NULL WHERE id = (SELECT book_id FROM book_files WHERE id = NEW.book_file_id);
END;
CREATE TRIGGER read_override_cleared_update AFTER UPDATE ON reading_progress
BEGIN
    UPDATE books SET read_override = NULL WHERE id = (SELECT book_id FROM book_files WHERE id = NEW.book_file_id);
END;
