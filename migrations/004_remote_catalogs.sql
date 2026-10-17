-- 004_remote_catalogs.sql
-- Remote OPDS catalogs, entries, and download jobs

CREATE TABLE IF NOT EXISTS remote_catalogs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    base_url TEXT NOT NULL UNIQUE,
    opds_version TEXT NOT NULL DEFAULT 'unknown', -- 'opds1', 'opds2', 'unknown'
    auth_ref TEXT,
    etag TEXT,
    last_checked_at TEXT,
    status TEXT NOT NULL DEFAULT 'unknown', -- 'active', 'unreachable', 'unknown'
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_remote_catalogs_url ON remote_catalogs(base_url);

CREATE TABLE IF NOT EXISTS remote_entries (
    id TEXT PRIMARY KEY,
    catalog_id TEXT NOT NULL REFERENCES remote_catalogs(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL,
    title TEXT NOT NULL,
    author TEXT,
    acquisition_url TEXT NOT NULL,
    mime TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_remote_entries_catalog ON remote_entries(catalog_id);

CREATE TABLE IF NOT EXISTS download_jobs (
    id TEXT PRIMARY KEY,
    remote_entry_id TEXT REFERENCES remote_entries(id) ON DELETE SET NULL,
    url TEXT NOT NULL,
    destination_source_id TEXT NOT NULL REFERENCES library_sources(id) ON DELETE CASCADE,
    bytes_done INTEGER NOT NULL DEFAULT 0,
    total_bytes INTEGER,
    etag TEXT,
    state TEXT NOT NULL DEFAULT 'queued', -- 'queued', 'running', 'paused', 'completed', 'failed', 'cancelled'
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_download_jobs_state ON download_jobs(state);
