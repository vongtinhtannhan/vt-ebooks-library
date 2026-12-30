CREATE TABLE IF NOT EXISTS external_reading_progress (
    file_path TEXT PRIMARY KEY,
    location_kind TEXT NOT NULL,
    locator_json TEXT NOT NULL,
    percent REAL NOT NULL DEFAULT 0.0,
    last_read_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS external_annotations (
    id TEXT PRIMARY KEY,
    file_path TEXT NOT NULL,
    locator_json TEXT NOT NULL,
    quote TEXT,
    note TEXT,
    color TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_external_annotations_file ON external_annotations(file_path);
