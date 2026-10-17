-- 005_epub_studio.sql
-- EPUB Studio editing sessions and snapshot revisions

CREATE TABLE IF NOT EXISTS epub_edit_sessions (
    id TEXT PRIMARY KEY,
    book_file_id TEXT NOT NULL REFERENCES book_files(id) ON DELETE CASCADE,
    working_dir TEXT NOT NULL,
    base_sha256 TEXT,
    state TEXT NOT NULL DEFAULT 'open', -- 'open', 'saved', 'exported', 'closed'
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_epub_edit_sessions_file ON epub_edit_sessions(book_file_id);

CREATE TABLE IF NOT EXISTS epub_revisions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES epub_edit_sessions(id) ON DELETE CASCADE,
    revision_no INTEGER NOT NULL,
    snapshot_path TEXT NOT NULL,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_epub_revisions_session ON epub_revisions(session_id);
