//! What the reader decides about their books, as opposed to what the scanner finds.
use std::collections::HashMap;

use book_domain::errors::AppError;
use book_domain::models::{AnnotationOverview, Collection};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use super::BookRepository;
use crate::connection::unicode_key;

pub struct CurationRepository;

fn storage(error: sqlx::Error) -> AppError {
    AppError::Storage(format!("Library update failed: {error}"))
}

fn parse(id: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(id).map_err(|e| AppError::Storage(e.to_string()))
}

impl CurationRepository {
    /// Runs one statement per book in a single transaction. `sql` ends with the book id placeholder.
    async fn each(pool: &SqlitePool, ids: &[Uuid], sql: &str, value: Option<&str>) -> Result<(), AppError> {
        let mut tx = pool.begin().await.map_err(storage)?;
        for id in ids {
            let mut query = sqlx::query(sql);
            if sql.matches('?').count() > 1 {
                query = query.bind(value);
            }
            query.bind(id.to_string()).execute(&mut *tx).await.map_err(storage)?;
        }
        tx.commit().await.map_err(storage)
    }

    pub async fn set_trashed(pool: &SqlitePool, ids: &[Uuid], trashed: bool) -> Result<(), AppError> {
        let sql = if trashed {
            "UPDATE books SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
        } else {
            "UPDATE books SET deleted_at = NULL WHERE id = ?"
        };
        Self::each(pool, ids, sql, None).await
    }

    /// Files of books already in the trash, as (book, source root, relative path).
    pub async fn trashed_files(pool: &SqlitePool, ids: &[Uuid]) -> Result<Vec<(Uuid, String, String)>, AppError> {
        let mut files = Vec::new();
        for id in ids {
            let rows: Vec<(String, String)> = sqlx::query_as(
                "SELECT s.root_path, f.relative_path FROM book_files f JOIN library_sources s ON s.id = f.source_id
                 JOIN books b ON b.id = f.book_id WHERE b.id = ? AND b.deleted_at IS NOT NULL",
            )
            .bind(id.to_string()).fetch_all(pool).await.map_err(storage)?;
            files.extend(rows.into_iter().map(|(root, path)| (*id, root, path)));
        }
        Ok(files)
    }

    /// Forgets trashed books. Books outside the trash are left alone.
    pub async fn purge(pool: &SqlitePool, ids: &[Uuid]) -> Result<(), AppError> {
        Self::each(pool, ids, "DELETE FROM book_fts WHERE book_id IN (SELECT id FROM books WHERE id = ? AND deleted_at IS NOT NULL)", None).await?;
        Self::each(pool, ids, "DELETE FROM books WHERE id = ? AND deleted_at IS NOT NULL", None).await
    }

    /// PDF and comic books that still have no cover: (book, file, format).
    pub async fn missing_covers(pool: &SqlitePool) -> Result<Vec<(Uuid, Uuid, String)>, AppError> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT b.id, f.id, f.format FROM books b JOIN book_files f ON f.book_id = b.id \
             WHERE b.deleted_at IS NULL AND f.status = 'available' AND f.format IN ('pdf','djvu','cbz','cbr','cb7','cbt') \
               AND NOT EXISTS (SELECT 1 FROM book_covers c WHERE c.book_id = b.id) \
             GROUP BY b.id ORDER BY b.created_at DESC",
        )
        .fetch_all(pool).await.map_err(|e| AppError::Storage(format!("Find books without cover failed: {e}")))?;
        Ok(rows.into_iter().filter_map(|(book, file, format)| Some((Uuid::parse_str(&book).ok()?, Uuid::parse_str(&file).ok()?, format))).collect())
    }

    pub async fn set_read_state(pool: &SqlitePool, ids: &[Uuid], state: Option<&str>) -> Result<(), AppError> {
        if !matches!(state, None | Some("read") | Some("unread")) {
            return Err(AppError::Validation("Unknown reading state".into()));
        }
        Self::each(pool, ids, "UPDATE books SET read_override = ? WHERE id = ?", state).await
    }

    pub async fn set_favorite(pool: &SqlitePool, ids: &[Uuid], favorite: bool) -> Result<(), AppError> {
        let sql = if favorite { "UPDATE books SET favorite = 1 WHERE id = ?" } else { "UPDATE books SET favorite = 0 WHERE id = ?" };
        Self::each(pool, ids, sql, None).await
    }

    pub async fn set_rating(pool: &SqlitePool, id: Uuid, rating: u8) -> Result<(), AppError> {
        if rating > 5 {
            return Err(AppError::Validation("Rating must be between 0 and 5".into()));
        }
        sqlx::query("UPDATE books SET rating = ? WHERE id = ?")
            .bind(rating as i64).bind(id.to_string()).execute(pool).await.map_err(storage)?;
        Ok(())
    }

    pub async fn add_tags(pool: &SqlitePool, ids: &[Uuid], tags: &[String]) -> Result<(), AppError> {
        for tag in tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
            sqlx::query("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)")
                .bind(Uuid::new_v4().to_string()).bind(tag).execute(pool).await.map_err(storage)?;
            Self::each(pool, ids, "INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT b.id, t.id FROM books b, tags t WHERE t.name = ? AND b.id = ?", Some(tag)).await?;
        }
        for id in ids {
            BookRepository::refresh_search(pool, *id).await?;
        }
        Ok(())
    }

    pub async fn list_tags(pool: &SqlitePool) -> Result<Vec<String>, AppError> {
        sqlx::query_scalar("SELECT DISTINCT t.name FROM tags t JOIN book_tags bt ON bt.tag_id = t.id JOIN books b ON b.id = bt.book_id WHERE b.deleted_at IS NULL ORDER BY t.name COLLATE UNICODE_NOCASE")
            .fetch_all(pool).await.map_err(storage)
    }

    pub async fn list_collections(pool: &SqlitePool) -> Result<Vec<Collection>, AppError> {
        let rows = sqlx::query(
            "SELECT c.id, c.name, COUNT(b.id) AS book_count FROM collections c
             LEFT JOIN collection_books cb ON cb.collection_id = c.id
             LEFT JOIN books b ON b.id = cb.book_id AND b.deleted_at IS NULL
             GROUP BY c.id ORDER BY c.name COLLATE UNICODE_NOCASE",
        )
        .fetch_all(pool).await.map_err(storage)?;
        rows.into_iter()
            .map(|row| Ok(Collection { id: parse(&row.get::<String, _>("id"))?, name: row.get("name"), book_count: row.get("book_count") }))
            .collect()
    }

    pub async fn create_collection(pool: &SqlitePool, name: &str) -> Result<Uuid, AppError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return Err(AppError::Validation("Collection name must be 1 to 100 characters".into()));
        }
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO collections (id, name) VALUES (?, ?)")
            .bind(id.to_string()).bind(name).execute(pool).await.map_err(storage)?;
        Ok(id)
    }

    pub async fn delete_collection(pool: &SqlitePool, id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM collections WHERE id = ?").bind(id.to_string()).execute(pool).await.map_err(storage)?;
        Ok(())
    }

    pub async fn set_in_collection(pool: &SqlitePool, collection: Uuid, ids: &[Uuid], member: bool) -> Result<(), AppError> {
        let sql = if member {
            "INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)"
        } else {
            "DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?"
        };
        Self::each(pool, ids, sql, Some(&collection.to_string())).await
    }

    /// Books that probably are the same: identical file content, or same title and authors.
    pub async fn find_duplicates(pool: &SqlitePool) -> Result<Vec<Vec<Uuid>>, AppError> {
        let rows: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT b.id, b.title,
                (SELECT group_concat(a.name, ',') FROM book_authors ba JOIN authors a ON a.id = ba.author_id WHERE ba.book_id = b.id),
                f.hash
             FROM books b LEFT JOIN book_files f ON f.book_id = b.id WHERE b.deleted_at IS NULL ORDER BY b.created_at, b.id",
        )
        .fetch_all(pool).await.map_err(storage)?;

        fn root(parent: &mut [usize], mut i: usize) -> usize {
            while parent[i] != i {
                parent[i] = parent[parent[i]];
                i = parent[i];
            }
            i
        }
        let mut ids: Vec<String> = Vec::new();
        let mut index: HashMap<String, usize> = HashMap::new();
        let mut parent: Vec<usize> = Vec::new();
        let mut first_with_key: HashMap<String, usize> = HashMap::new();
        for (id, title, authors, hash) in rows {
            let book = *index.entry(id.clone()).or_insert_with(|| {
                ids.push(id.clone());
                parent.push(ids.len() - 1);
                ids.len() - 1
            });
            let by_name = format!("t:{}\u{1}{}", unicode_key(&title), unicode_key(authors.as_deref().unwrap_or("")));
            for key in [Some(by_name), hash.filter(|h| !h.is_empty()).map(|h| format!("h:{h}"))].into_iter().flatten() {
                let other = *first_with_key.entry(key).or_insert(book);
                let (a, b) = (root(&mut parent, book), root(&mut parent, other));
                parent[a.max(b)] = a.min(b);
            }
        }
        let mut groups: Vec<Vec<Uuid>> = vec![Vec::new(); ids.len()];
        for (i, id) in ids.iter().enumerate() {
            let group = root(&mut parent, i);
            groups[group].push(parse(id)?);
        }
        groups.retain(|group| group.len() > 1);
        Ok(groups)
    }

    /// Moves everything belonging to `others` onto `target` and removes `others`.
    pub async fn merge(pool: &SqlitePool, target: Uuid, others: &[Uuid]) -> Result<(), AppError> {
        let target_id = target.to_string();
        let mut tx = pool.begin().await.map_err(storage)?;
        for other in others.iter().filter(|id| **id != target) {
            for sql in [
                "UPDATE book_files SET book_id = ?1 WHERE book_id = ?2",
                "INSERT OR IGNORE INTO book_tags (book_id, tag_id) SELECT ?1, tag_id FROM book_tags WHERE book_id = ?2",
                "INSERT OR IGNORE INTO collection_books (collection_id, book_id, position) SELECT collection_id, ?1, position FROM collection_books WHERE book_id = ?2",
                "INSERT OR IGNORE INTO identifiers (book_id, scheme, value) SELECT ?1, scheme, value FROM identifiers WHERE book_id = ?2",
                "INSERT INTO reading_time (day, book_id, seconds) SELECT day, ?1, seconds FROM reading_time WHERE book_id = ?2 ON CONFLICT(day, book_id) DO UPDATE SET seconds = seconds + excluded.seconds",
                "UPDATE book_covers SET book_id = ?1 WHERE book_id = ?2 AND NOT EXISTS (SELECT 1 FROM book_covers WHERE book_id = ?1)",
                "UPDATE books SET favorite = MAX(favorite, (SELECT favorite FROM books WHERE id = ?2)), rating = MAX(rating, (SELECT rating FROM books WHERE id = ?2)),
                    series_id = COALESCE(series_id, (SELECT series_id FROM books WHERE id = ?2)), description = COALESCE(description, (SELECT description FROM books WHERE id = ?2)) WHERE id = ?1",
                "DELETE FROM book_fts WHERE book_id = ?2 AND ?1 IS NOT NULL",
                "DELETE FROM books WHERE id = ?2 AND ?1 IS NOT NULL",
            ] {
                sqlx::query(sql).bind(&target_id).bind(other.to_string()).execute(&mut *tx).await.map_err(storage)?;
            }
        }
        tx.commit().await.map_err(storage)
    }

    /// Gives one file of a multi-file book its own catalog entry.
    pub async fn split(pool: &SqlitePool, file_id: Uuid) -> Result<Uuid, AppError> {
        let owner: Option<(String, i64)> = sqlx::query_as(
            "SELECT book_id, (SELECT COUNT(*) FROM book_files o WHERE o.book_id = f.book_id) FROM book_files f WHERE f.id = ?",
        )
        .bind(file_id.to_string()).fetch_optional(pool).await.map_err(storage)?;
        let (old, count) = owner.ok_or_else(|| AppError::NotFound("File not found".into()))?;
        if count < 2 {
            return Err(AppError::Validation("A book with a single file cannot be split".into()));
        }
        let new = Uuid::new_v4();
        let mut tx = pool.begin().await.map_err(storage)?;
        for sql in [
            "INSERT INTO books (id, title, sort_title, description, language, publisher, published_at, created_at, updated_at)
                SELECT ?1, title, sort_title, description, language, publisher, published_at, created_at, updated_at FROM books WHERE id = ?2",
            "INSERT INTO book_authors (book_id, author_id, role, position) SELECT ?1, author_id, role, position FROM book_authors WHERE book_id = ?2",
        ] {
            sqlx::query(sql).bind(new.to_string()).bind(&old).execute(&mut *tx).await.map_err(storage)?;
        }
        sqlx::query("UPDATE book_files SET book_id = ? WHERE id = ?")
            .bind(new.to_string()).bind(file_id.to_string()).execute(&mut *tx).await.map_err(storage)?;
        tx.commit().await.map_err(storage)?;
        BookRepository::refresh_search(pool, new).await?;
        Ok(new)
    }

    pub async fn all_annotations(pool: &SqlitePool) -> Result<Vec<AnnotationOverview>, AppError> {
        let rows = sqlx::query(
            "SELECT n.id, b.id AS book_id, f.id AS file_id, b.title, f.format, n.locator_json, n.quote, n.note, n.color, n.created_at
             FROM annotations n JOIN book_files f ON f.id = n.book_file_id JOIN books b ON b.id = f.book_id
             WHERE b.deleted_at IS NULL ORDER BY b.title COLLATE UNICODE_NOCASE, b.id, n.created_at",
        )
        .fetch_all(pool).await.map_err(storage)?;
        Ok(rows.into_iter().map(|row| AnnotationOverview {
            id: row.get("id"),
            book_id: row.get("book_id"),
            file_id: row.get("file_id"),
            title: row.get("title"),
            format: row.get("format"),
            locator_json: row.get("locator_json"),
            quote: row.get("quote"),
            note: row.get("note"),
            color: row.get("color"),
            created_at: row.get("created_at"),
        }).collect())
    }

    pub async fn add_reading_time(pool: &SqlitePool, book: Uuid, day: &str, seconds: i64) -> Result<(), AppError> {
        // A heartbeat never covers more than a few minutes; anything larger is a clock jump.
        let seconds = seconds.clamp(0, 300);
        sqlx::query("INSERT INTO reading_time (day, book_id, seconds) SELECT ?, id, ? FROM books WHERE id = ?
                     ON CONFLICT(day, book_id) DO UPDATE SET seconds = seconds + excluded.seconds")
            .bind(day).bind(seconds).bind(book.to_string()).execute(pool).await.map_err(storage)?;
        Ok(())
    }

    /// Seconds read per day from `since` (inclusive), oldest first.
    pub async fn reading_days(pool: &SqlitePool, since: &str) -> Result<Vec<(String, i64)>, AppError> {
        sqlx::query_as("SELECT day, SUM(seconds) FROM reading_time WHERE day >= ? GROUP BY day ORDER BY day")
            .bind(since).fetch_all(pool).await.map_err(storage)
    }
}
