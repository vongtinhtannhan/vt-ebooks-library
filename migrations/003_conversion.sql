-- 003_conversion.sql
-- Conversion jobs table

CREATE TABLE IF NOT EXISTS conversion_jobs (
    id TEXT PRIMARY KEY,
    source_file_id TEXT NOT NULL REFERENCES book_files(id) ON DELETE CASCADE,
    target_format TEXT NOT NULL,
    options_json TEXT,
    status TEXT NOT NULL DEFAULT 'queued', -- 'queued', 'running', 'completed', 'failed', 'cancelled'
    output_path TEXT,
    converter_version TEXT,
    logs TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_conversion_jobs_file ON conversion_jobs(source_file_id);
CREATE INDEX IF NOT EXISTS idx_conversion_jobs_status ON conversion_jobs(status);
