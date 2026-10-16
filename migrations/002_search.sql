-- 002_search.sql
-- FTS5 full-text search table for books

CREATE VIRTUAL TABLE IF NOT EXISTS book_fts USING fts5(
    book_id UNINDEXED,
    title,
    authors,
    description,
    tags,
    tokenize='unicode61 remove_diacritics 2'
);
