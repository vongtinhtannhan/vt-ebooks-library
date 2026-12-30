CREATE TABLE reading_sync_state (
    endpoint TEXT PRIMARY KEY,
    projection TEXT NOT NULL
);
CREATE TABLE reading_sync_hashes (
    path TEXT PRIMARY KEY,
    stamp TEXT NOT NULL,
    hash TEXT NOT NULL
);
