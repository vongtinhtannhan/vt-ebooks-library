-- Keep file identity, progress and annotations when a source is detached.
ALTER TABLE library_sources ADD COLUMN detached INTEGER NOT NULL DEFAULT 0;
UPDATE remote_catalogs SET auth_ref = NULL WHERE auth_ref IS NOT NULL;
UPDATE library_sources SET mode = 'reference' WHERE mode = 'managed';
CREATE INDEX IF NOT EXISTS idx_library_sources_detached ON library_sources(detached);
