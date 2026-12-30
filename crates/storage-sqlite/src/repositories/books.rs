use book_domain::errors::AppError;
use book_domain::models::{Author, Book, BookCover, BookWithDetails, FormatStats, LibraryStats, ReadingStatusCounts, UpdateBookInput};
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use super::files::FileRepository;
use crate::connection::unicode_key;

/// Reading progress as shown: a manual mark wins over the furthest page reached.
const EFFECTIVE_PERCENT: &str = "(CASE b.read_override WHEN 'read' THEN 100.0 WHEN 'unread' THEN 0.0 ELSE COALESCE((SELECT MAX(rp.percent) FROM book_files rf JOIN reading_progress rp ON rp.book_file_id = rf.id WHERE rf.book_id = b.id), 0.0) END)";

#[derive(Default)]
pub struct ListQuery<'a> {
    pub limit: i64,
    pub offset: i64,
    pub search: Option<&'a str>,
    pub sort: Option<&'a str>,
    pub format: Option<&'a str>,
    pub status: Option<&'a str>,
    pub favorite: bool,
    pub trashed: bool,
    pub collection: Option<&'a str>,
    pub tag: Option<&'a str>,
    pub series: Option<&'a str>,
}

pub struct BookRepository;

impl BookRepository {
    pub async fn get_library_stats(pool: &SqlitePool) -> Result<LibraryStats, AppError> {
        let counts = sqlx::query(
            r#"
            WITH progress_by_book AS (
                SELECT b.id, (CASE b.read_override WHEN 'read' THEN 100.0 WHEN 'unread' THEN 0.0 ELSE COALESCE(MAX(rp.percent), 0) END) AS max_percent
                FROM books b
                LEFT JOIN book_files bf ON bf.book_id = b.id
                LEFT JOIN reading_progress rp ON rp.book_file_id = bf.id
                WHERE b.deleted_at IS NULL
                GROUP BY b.id
            )
            SELECT
                (SELECT COUNT(*) FROM books WHERE deleted_at IS NULL) AS total_books,
                (SELECT COUNT(*) FROM book_files WHERE book_id IN (SELECT id FROM books WHERE deleted_at IS NULL)) AS total_files,
                (SELECT COUNT(*) FROM book_files WHERE status = 'available' AND book_id IN (SELECT id FROM books WHERE deleted_at IS NULL)) AS available_files,
                (SELECT COUNT(*) FROM library_sources WHERE detached = 0) AS total_sources,
                (SELECT COUNT(*) FROM progress_by_book WHERE max_percent <= 0) AS unread_books,
                (SELECT COUNT(*) FROM progress_by_book WHERE max_percent > 0 AND max_percent < 100) AS reading_books,
                (SELECT COUNT(*) FROM progress_by_book WHERE max_percent >= 100) AS completed_books
            "#,
        )
        .fetch_one(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get library statistics failed: {e}")))?;

        let rows = sqlx::query(
            "SELECT lower(trim(format)) AS format, COUNT(DISTINCT book_id) AS books, COUNT(*) AS files FROM book_files WHERE book_id IN (SELECT id FROM books WHERE deleted_at IS NULL) GROUP BY lower(trim(format)) ORDER BY files DESC, format ASC",
        )
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get format statistics failed: {e}")))?;

        let formats = rows.into_iter().map(|row| FormatStats {
            format: row.get("format"),
            books: row.get("books"),
            files: row.get("files"),
        }).collect();

        Ok(LibraryStats {
            total_books: counts.get("total_books"),
            total_files: counts.get("total_files"),
            available_files: counts.get("available_files"),
            total_sources: counts.get("total_sources"),
            reading_status: ReadingStatusCounts {
                unread: counts.get("unread_books"),
                reading: counts.get("reading_books"),
                completed: counts.get("completed_books"),
            },
            formats,
        })
    }

    pub async fn fill_missing_metadata(
        pool: &SqlitePool,
        book_id: Uuid,
        description: Option<&str>,
        language: Option<&str>,
        publisher: Option<&str>,
        published_at: Option<&str>,
        identifiers: &[(String, String)],
    ) -> Result<(), AppError> {
        let mut tx = pool.begin().await.map_err(|e| AppError::Storage(format!("Begin metadata update failed: {e}")))?;
        sqlx::query("UPDATE books SET description = COALESCE(description, ?), language = COALESCE(language, ?), publisher = COALESCE(publisher, ?), published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?")
            .bind(description).bind(language).bind(publisher).bind(published_at).bind(Utc::now().to_rfc3339()).bind(book_id.to_string())
            .execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Fill missing metadata failed: {e}")))?;
        for (scheme, value) in identifiers {
            if !scheme.trim().is_empty() && !value.trim().is_empty() {
                sqlx::query("INSERT OR IGNORE INTO identifiers (book_id, scheme, value) VALUES (?, ?, ?)")
                    .bind(book_id.to_string()).bind(scheme.trim()).bind(value.trim()).execute(&mut *tx).await
                    .map_err(|e| AppError::Storage(format!("Save identifier failed: {e}")))?;
            }
        }
        sqlx::query("DELETE FROM book_fts WHERE book_id = ?")
            .bind(book_id.to_string()).execute(&mut *tx).await
            .map_err(|e| AppError::Storage(format!("Remove stale search index row: {e}")))?;
        sqlx::query(r#"
            INSERT INTO book_fts (book_id, title, authors, description, tags)
            SELECT b.id, b.title,
                COALESCE((SELECT group_concat(a.name, ', ') FROM authors a JOIN book_authors ba ON ba.author_id = a.id WHERE ba.book_id = b.id), ''),
                COALESCE(b.description, ''),
                COALESCE((SELECT group_concat(t.name, ', ') FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = b.id), '')
            FROM books b WHERE b.id = ?
        "#)
            .bind(book_id.to_string()).execute(&mut *tx).await
            .map_err(|e| AppError::Storage(format!("Refresh book search index: {e}")))?;
        tx.commit().await.map_err(|e| AppError::Storage(format!("Commit metadata update failed: {e}")))?;
        Ok(())
    }

    pub async fn create_or_find_by_title_author(
        pool: &SqlitePool,
        title: &str,
        sort_title: Option<&str>,
        author_names: &[String],
    ) -> Result<Book, AppError> {
        let candidates = sqlx::query(
            "SELECT id, title, sort_title, description, language, publisher, published_at, series_id, series_index, created_at, updated_at FROM books WHERE title = ? COLLATE UNICODE_NOCASE AND deleted_at IS NULL ORDER BY created_at"
        )
        .bind(title)
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Query failed: {}", e)))?;

        let mut requested_authors: Vec<String> = author_names.iter().map(|name| unicode_key(name)).filter(|name| !name.is_empty()).collect();
        requested_authors.sort();
        requested_authors.dedup();
        // A shared title alone does not identify a book, so without authors nothing is merged here
        // (the scanner groups such files with find_authorless_sibling instead).
        for row in candidates.into_iter().filter(|_| !requested_authors.is_empty()) {
            let id_str: String = row.get("id");
            let author_rows = sqlx::query("SELECT a.name FROM authors a JOIN book_authors ba ON ba.author_id = a.id WHERE ba.book_id = ? ORDER BY ba.position")
                .bind(&id_str).fetch_all(pool).await
                .map_err(|e| AppError::Storage(format!("Could not compare book authors: {e}")))?;
            let mut existing_authors: Vec<String> = author_rows.into_iter().map(|r| unicode_key(&r.get::<String, _>("name"))).collect();
            existing_authors.sort();
            existing_authors.dedup();
            if existing_authors == requested_authors {
                return Self::row_to_book(row);
            }
        }

        // Otherwise create new book
        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query(
            r#"
            INSERT INTO books (id, title, sort_title, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            "#,
        )
        .bind(id.to_string())
        .bind(title)
        .bind(sort_title)
        .bind(&now_str)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Insert book failed: {}", e)))?;

        // Link authors
        for (i, author_name) in author_names.iter().enumerate() {
            let author = Self::get_or_create_author(pool, author_name).await?;
            sqlx::query(
                r#"
                INSERT OR IGNORE INTO book_authors (book_id, author_id, position)
                VALUES (?, ?, ?)
                "#,
            )
            .bind(id.to_string())
            .bind(author.id.to_string())
            .bind(i as i32)
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Link book author failed: {}", e)))?;
        }

        // Update FTS index
        let authors_str = author_names.join(", ");
        sqlx::query(
            r#"
            INSERT INTO book_fts (book_id, title, authors, description, tags)
            VALUES (?, ?, ?, '', '')
            "#,
        )
        .bind(id.to_string())
        .bind(title)
        .bind(&authors_str)
        .execute(pool)
        .await
        .ok();

        Ok(Book {
            id,
            title: title.to_string(),
            sort_title: sort_title.map(|s| s.to_string()),
            description: None,
            language: None,
            publisher: None,
            published_at: None,
            series_id: None,
            series_index: None,
            created_at: now,
            updated_at: now,
        })
    }

    /// A book without authors that the file at `relative_path` belongs to: identical content,
    /// or the same file name (other extension) in the same folder.
    pub async fn find_authorless_sibling(
        pool: &SqlitePool,
        source_id: Uuid,
        relative_path: &str,
        hash: Option<&str>,
    ) -> Result<Option<Book>, AppError> {
        let stem = match relative_path.rfind('.') {
            Some(dot) => &relative_path[..=dot],
            None => return Ok(None),
        };
        let row = sqlx::query(
            r#"
            SELECT b.id, b.title, b.sort_title, b.description, b.language, b.publisher, b.published_at, b.series_id, b.series_index, b.created_at, b.updated_at
            FROM books b JOIN book_files f ON f.book_id = b.id AND b.deleted_at IS NULL
            WHERE ((f.hash = ?1) OR (
                    f.source_id = ?2 AND substr(f.relative_path, 1, length(?3)) = ?3
                    AND instr(substr(f.relative_path, length(?3) + 1), '.') = 0
                    AND instr(substr(f.relative_path, length(?3) + 1), '/') = 0))
              AND NOT EXISTS (SELECT 1 FROM book_authors ba WHERE ba.book_id = b.id) AND b.deleted_at IS NULL
            ORDER BY b.created_at LIMIT 1
            "#,
        )
        .bind(hash)
        .bind(source_id.to_string())
        .bind(stem)
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Lookup sibling book failed: {e}")))?;
        row.map(Self::row_to_book).transpose()
    }

    pub async fn get_or_create_author(pool: &SqlitePool, name: &str) -> Result<Author, AppError> {
        let existing = sqlx::query("SELECT id, name, sort_name, created_at FROM authors WHERE name = ? COLLATE UNICODE_NOCASE ORDER BY created_at, id LIMIT 1")
            .bind(name)
            .fetch_optional(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Author query failed: {}", e)))?;

        if let Some(row) = existing {
            let id_str: String = row.get("id");
            let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
            let name: String = row.get("name");
            let sort_name: Option<String> = row.get("sort_name");
            let created_str: String = row.get("created_at");
            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            return Ok(Author {
                id,
                name,
                sort_name,
                created_at,
            });
        }

        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        sqlx::query("INSERT INTO authors (id, name, created_at) VALUES (?, ?, ?)")
            .bind(id.to_string())
            .bind(name)
            .bind(&now_str)
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Insert author failed: {}", e)))?;

        Ok(Author {
            id,
            name: name.to_string(),
            sort_name: None,
            created_at: now,
        })
    }

    pub async fn list_books(
        pool: &SqlitePool,
        limit: i64,
        offset: i64,
        search: Option<&str>,
        sort_by: Option<&str>,
        format: Option<&str>,
        reading_status: Option<&str>,
    ) -> Result<Vec<BookWithDetails>, AppError> {
        Self::query_books(pool, ListQuery { limit, offset, search, sort: sort_by, format, status: reading_status, ..Default::default() }).await
    }

    pub async fn query_books(pool: &SqlitePool, request: ListQuery<'_>) -> Result<Vec<BookWithDetails>, AppError> {
        let ListQuery { limit, offset, search, sort: sort_by, format, status: reading_status, favorite, trashed, collection, tag, series } = request;
        let search = search.map(str::trim).filter(|s| !s.is_empty());
        let fts_query = search.map(|value| {
            value.chars().map(|ch| if ch.is_alphanumeric() { ch } else { ' ' }).collect::<String>()
                .split_whitespace().map(|term| format!("\"{}\"*", term.replace('"', ""))).collect::<Vec<_>>().join(" AND ")
        }).filter(|query| !query.is_empty());
        let safe_sort = match sort_by.unwrap_or("newest") {
            "oldest" => "b.created_at ASC, b.id ASC",
            "recent" => "(SELECT MAX(rp.last_read_at) FROM book_files rf JOIN reading_progress rp ON rp.book_file_id = rf.id WHERE rf.book_id = b.id) DESC, b.id DESC",
            "title-asc" => "COALESCE(b.sort_title, b.title) COLLATE UNICODE_NOCASE ASC, b.id ASC",
            "title-desc" => "COALESCE(b.sort_title, b.title) COLLATE UNICODE_NOCASE DESC, b.id ASC",
            "author-asc" => "(SELECT MIN(a.name) FROM book_authors sba JOIN authors a ON a.id = sba.author_id WHERE sba.book_id = b.id) COLLATE UNICODE_NOCASE ASC, COALESCE(b.sort_title, b.title) COLLATE UNICODE_NOCASE ASC",
            "rating" => "b.rating DESC, b.created_at DESC",
            "series" => "(SELECT name FROM series WHERE id = b.series_id) COLLATE UNICODE_NOCASE ASC, b.series_index ASC, b.title ASC",
            _ => "b.created_at DESC, b.id DESC",
        };
        let mut sql = String::from(
            "SELECT DISTINCT b.id, b.title, b.sort_title, b.description, b.language, b.publisher, b.published_at, b.series_id, b.series_index, b.created_at, b.updated_at FROM books b LEFT JOIN book_authors ba ON b.id = ba.book_id LEFT JOIN authors a ON ba.author_id = a.id WHERE 1=1"
        );
        if fts_query.is_some() {
            sql.push_str(" AND (b.id IN (SELECT book_id FROM book_fts WHERE book_fts MATCH ?) OR b.title LIKE ? OR a.name LIKE ?)");
        } else if search.is_some() {
            sql.push_str(" AND (b.title LIKE ? OR a.name LIKE ?)");
        }
        if format.is_some_and(|value| value != "all") {
            sql.push_str(" AND EXISTS (SELECT 1 FROM book_files bf WHERE bf.book_id = b.id AND lower(bf.format) = lower(?))");
        }
        match reading_status.unwrap_or("all") {
            "unread" => sql.push_str(&format!(" AND {EFFECTIVE_PERCENT} <= 0")),
            "reading" => sql.push_str(&format!(" AND {EFFECTIVE_PERCENT} > 0 AND {EFFECTIVE_PERCENT} < 100")),
            "completed" => sql.push_str(&format!(" AND {EFFECTIVE_PERCENT} >= 100")),
            _ => {},
        }
        sql.push_str(if trashed { " AND b.deleted_at IS NOT NULL" } else { " AND b.deleted_at IS NULL" });
        if favorite {
            sql.push_str(" AND b.favorite = 1");
        }
        if collection.is_some() {
            sql.push_str(" AND EXISTS (SELECT 1 FROM collection_books cb WHERE cb.book_id = b.id AND cb.collection_id = ?)");
        }
        if tag.is_some() {
            sql.push_str(" AND EXISTS (SELECT 1 FROM book_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bt.book_id = b.id AND t.name = ?)");
        }
        if series.is_some() {
            sql.push_str(" AND b.series_id = (SELECT id FROM series WHERE name = ?)");
        }
        sql.push_str(" ORDER BY ");
        sql.push_str(safe_sort);
        sql.push_str(" LIMIT ? OFFSET ?");
        let mut query = sqlx::query(&sql);
        if let Some(search) = search {
            let pattern = format!("%{}%", search);
            if let Some(fts) = fts_query {
                query = query.bind(fts).bind(pattern.clone()).bind(pattern);
            } else {
                query = query.bind(pattern.clone()).bind(pattern);
            }
        }
        if let Some(format) = format.filter(|value| *value != "all") {
            query = query.bind(format);
        }
        for value in [collection, tag, series].into_iter().flatten() {
            query = query.bind(value);
        }
        let rows = query.bind(if limit <= 0 { 1_000_000 } else { limit }).bind(offset).fetch_all(pool).await
            .map_err(|e| AppError::Storage(format!("List/search books query failed: {e}")))?;

        let mut books = Vec::new();
        for row in rows {
            books.push(Self::row_to_book(row)?);
        }
        Self::get_book_details_many(pool, books).await
    }

    pub async fn get_book(pool: &SqlitePool, book_id: Uuid) -> Result<Option<BookWithDetails>, AppError> {
        let row = sqlx::query(
            r#"
            SELECT id, title, sort_title, description, language, publisher,
                   published_at, series_id, series_index, created_at, updated_at
            FROM books
            WHERE id = ?
            "#,
        )
        .bind(book_id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get book failed: {}", e)))?;

        let row = match row {
            Some(r) => r,
            None => return Ok(None),
        };

        let book = Self::row_to_book(row)?;
        Ok(Self::get_book_details_many(pool, vec![book]).await?.pop())
    }

    async fn get_book_details_many(pool: &SqlitePool, books: Vec<Book>) -> Result<Vec<BookWithDetails>, AppError> {
        if books.is_empty() {
            return Ok(Vec::new());
        }
        let ids: Vec<Uuid> = books.iter().map(|book| book.id).collect();
        let placeholders = vec!["?"; ids.len()].join(", ");

        let mut authors_by_book: HashMap<Uuid, Vec<Author>> = HashMap::new();
        let sql = format!(
            "SELECT ba.book_id, a.id, a.name, a.sort_name, a.created_at FROM authors a JOIN book_authors ba ON a.id = ba.author_id WHERE ba.book_id IN ({placeholders}) ORDER BY ba.book_id, ba.position"
        );
        let mut query = sqlx::query(&sql);
        for id in &ids { query = query.bind(id.to_string()); }
        for row in query.fetch_all(pool).await.map_err(|e| AppError::Storage(format!("Get book authors failed: {e}")))? {
            let book_id = Uuid::parse_str(&row.get::<String, _>("book_id")).map_err(|e| AppError::Storage(e.to_string()))?;
            let id = Uuid::parse_str(&row.get::<String, _>("id")).map_err(|e| AppError::Storage(e.to_string()))?;
            let created_at = DateTime::parse_from_rfc3339(&row.get::<String, _>("created_at"))
                .map(|dt| dt.with_timezone(&Utc)).unwrap_or_else(|_| Utc::now());
            authors_by_book.entry(book_id).or_default().push(Author {
                id, name: row.get("name"), sort_name: row.get("sort_name"), created_at,
            });
        }

        let mut tags_by_book: HashMap<Uuid, Vec<String>> = HashMap::new();
        let sql = format!(
            "SELECT bt.book_id, t.name FROM tags t JOIN book_tags bt ON t.id = bt.tag_id WHERE bt.book_id IN ({placeholders}) ORDER BY bt.book_id, t.name"
        );
        let mut query = sqlx::query(&sql);
        for id in &ids { query = query.bind(id.to_string()); }
        for row in query.fetch_all(pool).await.map_err(|e| AppError::Storage(format!("Get book tags failed: {e}")))? {
            let book_id = Uuid::parse_str(&row.get::<String, _>("book_id")).map_err(|e| AppError::Storage(e.to_string()))?;
            tags_by_book.entry(book_id).or_default().push(row.get("name"));
        }

        let files_by_book = FileRepository::get_by_book_ids(pool, &ids).await?;

        let mut covers_by_book: HashMap<Uuid, BookCover> = HashMap::new();
        let sql = format!(
            "SELECT id, book_id, file_path_or_cache_key, provenance, width, height, created_at FROM book_covers WHERE book_id IN ({placeholders}) ORDER BY created_at"
        );
        let mut query = sqlx::query(&sql);
        for id in &ids { query = query.bind(id.to_string()); }
        for row in query.fetch_all(pool).await.map_err(|e| AppError::Storage(format!("Get book covers failed: {e}")))? {
            let book_id = Uuid::parse_str(&row.get::<String, _>("book_id")).map_err(|e| AppError::Storage(e.to_string()))?;
            if covers_by_book.contains_key(&book_id) { continue; }
            let cover_id = Uuid::parse_str(&row.get::<String, _>("id")).map_err(|e| AppError::Storage(e.to_string()))?;
            let created_at = DateTime::parse_from_rfc3339(&row.get::<String, _>("created_at"))
                .map(|dt| dt.with_timezone(&Utc)).unwrap_or_else(|_| Utc::now());
            covers_by_book.insert(book_id, BookCover {
                id: cover_id,
                book_id,
                file_path_or_cache_key: row.get("file_path_or_cache_key"),
                provenance: row.get("provenance"),
                width: row.get::<Option<i32>, _>("width").map(|value| value as u32),
                height: row.get::<Option<i32>, _>("height").map(|value| value as u32),
                created_at,
            });
        }

        let mut extras: HashMap<Uuid, (f64, bool, u8, Option<String>)> = HashMap::new();
        let sql = format!(
            "SELECT b.id, {EFFECTIVE_PERCENT} AS percent, b.favorite, b.rating, (SELECT name FROM series WHERE id = b.series_id) AS series_name FROM books b WHERE b.id IN ({placeholders})"
        );
        let mut query = sqlx::query(&sql);
        for id in &ids { query = query.bind(id.to_string()); }
        for row in query.fetch_all(pool).await.map_err(|e| AppError::Storage(format!("Get book state failed: {e}")))? {
            let book_id = Uuid::parse_str(&row.get::<String, _>("id")).map_err(|e| AppError::Storage(e.to_string()))?;
            extras.insert(book_id, (row.get("percent"), row.get::<i64, _>("favorite") != 0, row.get::<i64, _>("rating") as u8, row.get("series_name")));
        }

        Ok(books.into_iter().map(|book| {
            let (max_percent, favorite, rating, series) = extras.remove(&book.id).unwrap_or_default();
            let reading_status = if max_percent >= 100.0 { "completed" } else if max_percent > 0.0 { "reading" } else { "unread" }.to_string();
            BookWithDetails {
                authors: authors_by_book.remove(&book.id).unwrap_or_default(),
                files: files_by_book.get(&book.id).cloned().unwrap_or_default(),
                tags: tags_by_book.remove(&book.id).unwrap_or_default(),
                cover: covers_by_book.remove(&book.id),
                reading_status,
                progress_percent: max_percent,
                favorite,
                rating,
                series,
                book,
            }
        }).collect())
    }

    pub async fn update_book(
        pool: &SqlitePool,
        book_id: Uuid,
        patch: UpdateBookInput,
    ) -> Result<BookWithDetails, AppError> {
        let current = Self::get_book(pool, book_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Book {} not found", book_id)))?;

        let now = Utc::now();
        let now_str = now.to_rfc3339();

        let title = patch.title.clone().unwrap_or_else(|| current.book.title.clone());
        let sort_title = patch.sort_title.clone().or_else(|| patch.title.as_ref().map(|v| v.trim().to_string())).or_else(|| current.book.sort_title.clone());
        let description = patch.description.map(|v| if v.trim().is_empty() { None } else { Some(v) }).unwrap_or(current.book.description.clone());
        let language = patch.language.map(|v| if v.trim().is_empty() { None } else { Some(v) }).unwrap_or(current.book.language.clone());
        let publisher = patch.publisher.map(|v| if v.trim().is_empty() { None } else { Some(v) }).unwrap_or(current.book.publisher.clone());
        let published_at = patch.published_at.map(|v| if v.trim().is_empty() { None } else { Some(v) }).unwrap_or(current.book.published_at.clone());

        let mut tx = pool.begin().await.map_err(|e| AppError::Storage(format!("Begin book update failed: {e}")))?;
        sqlx::query(
            r#"
            UPDATE books
            SET title = ?, sort_title = ?, description = ?, language = ?, publisher = ?, published_at = ?, updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(&title)
        .bind(&sort_title)
        .bind(&description)
        .bind(&language)
        .bind(&publisher)
        .bind(&published_at)
        .bind(&now_str)
        .bind(book_id.to_string())
        .execute(&mut *tx)
        .await
        .map_err(|e| AppError::Storage(format!("Update book failed: {}", e)))?;

        if let Some(author_names) = patch.authors {
            // Replace authors
            sqlx::query("DELETE FROM book_authors WHERE book_id = ?")
                .bind(book_id.to_string())
                .execute(&mut *tx)
                .await
                .map_err(|e| AppError::Storage(format!("Delete book authors failed: {}", e)))?;

            for (i, author_name) in author_names.iter().enumerate() {
                let author = Self::get_or_create_author_tx(&mut *tx, author_name).await?;
                sqlx::query(
                    r#"
                    INSERT INTO book_authors (book_id, author_id, position)
                    VALUES (?, ?, ?)
                    "#,
                )
                .bind(book_id.to_string())
                .bind(author.id.to_string())
                .bind(i as i32)
                .execute(&mut *tx)
                .await
                .map_err(|e| AppError::Storage(format!("Insert book author failed: {}", e)))?;
            }
            if let Some(tags) = patch.tags.as_ref() {
                sqlx::query("DELETE FROM book_tags WHERE book_id = ?").bind(book_id.to_string()).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Clear tags failed: {e}")))?;
                for tag in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
                    sqlx::query("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)").bind(Uuid::new_v4().to_string()).bind(tag).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Insert tag failed: {e}")))?;
                    sqlx::query("INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT ?, id FROM tags WHERE name = ?").bind(book_id.to_string()).bind(tag).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Attach tag failed: {e}")))?;
                }
            }
        } else if let Some(tags) = patch.tags.as_ref() {
            sqlx::query("DELETE FROM book_tags WHERE book_id = ?").bind(book_id.to_string()).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Clear tags failed: {e}")))?;
            for tag in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
                sqlx::query("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)").bind(Uuid::new_v4().to_string()).bind(tag).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Insert tag failed: {e}")))?;
                sqlx::query("INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT ?, id FROM tags WHERE name = ?").bind(book_id.to_string()).bind(tag).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Attach tag failed: {e}")))?;
            }
        }

        if let Some(series) = patch.series.as_deref() {
            let name = series.trim();
            let index = if name.is_empty() { None } else { patch.series_index };
            if !name.is_empty() {
                sqlx::query("INSERT OR IGNORE INTO series (id, name) VALUES (?, ?)").bind(Uuid::new_v4().to_string()).bind(name).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Insert series failed: {e}")))?;
            }
            sqlx::query("UPDATE books SET series_id = (SELECT id FROM series WHERE name = ?), series_index = ? WHERE id = ?")
                .bind(name).bind(index).bind(book_id.to_string()).execute(&mut *tx).await.map_err(|e| AppError::Storage(format!("Set series failed: {e}")))?;
        }

        tx.commit().await.map_err(|e| AppError::Storage(format!("Commit book update failed: {e}")))?;

        let updated = Self::get_book(pool, book_id)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to reload book after update".into()))?;
        Self::refresh_search(pool, book_id).await?;
        Ok(updated)
    }

    /// Rebuilds the full-text search row of one book.
    pub async fn refresh_search(pool: &SqlitePool, book_id: Uuid) -> Result<(), AppError> {
        let failed = |e: sqlx::Error| AppError::Storage(format!("Update search index failed: {e}"));
        sqlx::query("DELETE FROM book_fts WHERE book_id = ?").bind(book_id.to_string()).execute(pool).await.map_err(failed)?;
        sqlx::query(
            "INSERT INTO book_fts (book_id, title, authors, description, tags)
             SELECT b.id, b.title,
                COALESCE((SELECT group_concat(a.name, ', ') FROM authors a JOIN book_authors ba ON ba.author_id = a.id WHERE ba.book_id = b.id), ''),
                COALESCE(b.description, ''),
                COALESCE((SELECT group_concat(t.name, ', ') FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = b.id), '')
             FROM books b WHERE b.id = ?",
        )
        .bind(book_id.to_string()).execute(pool).await.map_err(failed)?;
        Ok(())
    }

    async fn get_or_create_author_tx(
        conn: &mut sqlx::SqliteConnection,
        name: &str,
    ) -> Result<Author, AppError> {
        let row = sqlx::query("SELECT id, name, sort_name, created_at FROM authors WHERE name = ? COLLATE UNICODE_NOCASE ORDER BY created_at, id LIMIT 1")
            .bind(name).fetch_optional(&mut *conn).await
            .map_err(|e| AppError::Storage(format!("Author lookup failed: {e}")))?;
        if let Some(row) = row {
            let id = Uuid::parse_str(&row.get::<String, _>("id")).map_err(|e| AppError::Storage(e.to_string()))?;
            let created_at = DateTime::parse_from_rfc3339(&row.get::<String, _>("created_at"))
                .map(|dt| dt.with_timezone(&Utc)).unwrap_or_else(|_| Utc::now());
            return Ok(Author { id, name: row.get("name"), sort_name: row.get("sort_name"), created_at });
        }
        let id = Uuid::new_v4();
        let now = Utc::now();
        sqlx::query("INSERT INTO authors (id, name, created_at) VALUES (?, ?, ?)")
            .bind(id.to_string()).bind(name).bind(now.to_rfc3339()).execute(&mut *conn).await
            .map_err(|e| AppError::Storage(format!("Insert author failed: {e}")))?;
        Ok(Author { id, name: name.to_string(), sort_name: None, created_at: now })
    }

    pub async fn upsert_cover(
        pool: &SqlitePool,
        book_id: Uuid,
        cover_path_or_key: &str,
        provenance: &str,
    ) -> Result<BookCover, AppError> {
        let id = Uuid::new_v4();
        let now = Utc::now();
        let now_str = now.to_rfc3339();

        if provenance == "extracted" {
            let chosen = sqlx::query("SELECT id, file_path_or_cache_key FROM book_covers WHERE book_id = ? AND provenance = 'user'")
                .bind(book_id.to_string()).fetch_optional(pool).await
                .map_err(|e| AppError::Storage(format!("Read cover failed: {e}")))?;
            if let Some(row) = chosen {
                return Ok(BookCover {
                    id: Uuid::parse_str(&row.get::<String, _>("id")).map_err(|e| AppError::Storage(e.to_string()))?,
                    book_id,
                    file_path_or_cache_key: row.get("file_path_or_cache_key"),
                    provenance: "user".into(),
                    width: None,
                    height: None,
                    created_at: now,
                });
            }
        }

        // Delete existing cover if any
        sqlx::query("DELETE FROM book_covers WHERE book_id = ?")
            .bind(book_id.to_string())
            .execute(pool)
            .await
            .map_err(|e| AppError::Storage(format!("Delete old cover failed: {}", e)))?;

        sqlx::query(
            r#"
            INSERT INTO book_covers (id, book_id, file_path_or_cache_key, provenance, created_at)
            VALUES (?, ?, ?, ?, ?)
            "#,
        )
        .bind(id.to_string())
        .bind(book_id.to_string())
        .bind(cover_path_or_key)
        .bind(provenance)
        .bind(&now_str)
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Insert cover failed: {}", e)))?;

        Ok(BookCover {
            id,
            book_id,
            file_path_or_cache_key: cover_path_or_key.to_string(),
            provenance: provenance.to_string(),
            width: None,
            height: None,
            created_at: now,
        })
    }

    fn row_to_book(row: sqlx::sqlite::SqliteRow) -> Result<Book, AppError> {
        let id_str: String = row.get("id");
        let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
        let title: String = row.get("title");
        let sort_title: Option<String> = row.get("sort_title");
        let description: Option<String> = row.get("description");
        let language: Option<String> = row.get("language");
        let publisher: Option<String> = row.get("publisher");
        let published_at: Option<String> = row.get("published_at");
        let series_id_str: Option<String> = row.get("series_id");
        let series_id = series_id_str.and_then(|s| Uuid::parse_str(&s).ok());
        let series_index: Option<f64> = row.get("series_index");
        let created_str: String = row.get("created_at");
        let updated_str: String = row.get("updated_at");

        let created_at = DateTime::parse_from_rfc3339(&created_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());
        let updated_at = DateTime::parse_from_rfc3339(&updated_str)
            .map(|dt| dt.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());

        Ok(Book {
            id,
            title,
            sort_title,
            description,
            language,
            publisher,
            published_at,
            series_id,
            series_index,
            created_at,
            updated_at,
        })
    }
}
