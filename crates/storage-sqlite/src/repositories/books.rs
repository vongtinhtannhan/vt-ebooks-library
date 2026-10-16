use book_domain::errors::AppError;
use book_domain::models::{Author, Book, BookCover, BookWithDetails, UpdateBookInput};
use chrono::{DateTime, Utc};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use super::files::FileRepository;

pub struct BookRepository;

impl BookRepository {
    pub async fn create_or_find_by_title_author(
        pool: &SqlitePool,
        title: &str,
        sort_title: Option<&str>,
        author_names: &[String],
    ) -> Result<Book, AppError> {
        // Simple heuristic: search if a book with identical title already exists
        let existing = sqlx::query(
            "SELECT id, title, sort_title, description, language, publisher, published_at, series_id, series_index, created_at, updated_at FROM books WHERE LOWER(title) = LOWER(?)"
        )
        .bind(title)
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Query failed: {}", e)))?;

        if let Some(row) = existing {
            return Self::row_to_book(row);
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

    pub async fn get_or_create_author(pool: &SqlitePool, name: &str) -> Result<Author, AppError> {
        let existing = sqlx::query("SELECT id, name, sort_name, created_at FROM authors WHERE LOWER(name) = LOWER(?)")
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
    ) -> Result<Vec<BookWithDetails>, AppError> {
        let rows = if let Some(query) = search {
            if !query.trim().is_empty() {
                // Search with FTS or LIKE
                let pattern = format!("%{}%", query.trim());
                sqlx::query(
                    r#"
                    SELECT DISTINCT b.id, b.title, b.sort_title, b.description, b.language, b.publisher,
                           b.published_at, b.series_id, b.series_index, b.created_at, b.updated_at
                    FROM books b
                    LEFT JOIN book_authors ba ON b.id = ba.book_id
                    LEFT JOIN authors a ON ba.author_id = a.id
                    WHERE b.title LIKE ? OR a.name LIKE ?
                    ORDER BY b.title ASC
                    LIMIT ? OFFSET ?
                    "#,
                )
                .bind(&pattern)
                .bind(&pattern)
                .bind(limit)
                .bind(offset)
                .fetch_all(pool)
                .await
                .map_err(|e| AppError::Storage(format!("Search books query failed: {}", e)))?
            } else {
                Self::fetch_all_books(pool, limit, offset).await?
            }
        } else {
            Self::fetch_all_books(pool, limit, offset).await?
        };

        let mut books = Vec::new();
        for row in rows {
            let book = Self::row_to_book(row)?;
            let details = Self::get_book_details(pool, book).await?;
            books.push(details);
        }

        Ok(books)
    }

    async fn fetch_all_books(pool: &SqlitePool, limit: i64, offset: i64) -> Result<Vec<sqlx::sqlite::SqliteRow>, AppError> {
        sqlx::query(
            r#"
            SELECT id, title, sort_title, description, language, publisher,
                   published_at, series_id, series_index, created_at, updated_at
            FROM books
            ORDER BY title ASC
            LIMIT ? OFFSET ?
            "#,
        )
        .bind(limit)
        .bind(offset)
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("List books query failed: {}", e)))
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
        let details = Self::get_book_details(pool, book).await?;
        Ok(Some(details))
    }

    async fn get_book_details(pool: &SqlitePool, book: Book) -> Result<BookWithDetails, AppError> {
        // Authors
        let author_rows = sqlx::query(
            r#"
            SELECT a.id, a.name, a.sort_name, a.created_at
            FROM authors a
            JOIN book_authors ba ON a.id = ba.author_id
            WHERE ba.book_id = ?
            ORDER BY ba.position ASC
            "#,
        )
        .bind(book.id.to_string())
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get book authors failed: {}", e)))?;

        let mut authors = Vec::new();
        for r in author_rows {
            let id_str: String = r.get("id");
            let id = Uuid::parse_str(&id_str).map_err(|e| AppError::Storage(e.to_string()))?;
            let name: String = r.get("name");
            let sort_name: Option<String> = r.get("sort_name");
            let created_str: String = r.get("created_at");
            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            authors.push(Author {
                id,
                name,
                sort_name,
                created_at,
            });
        }

        // Files
        let files = FileRepository::get_by_book_id(pool, book.id).await?;

        // Tags
        let tag_rows = sqlx::query(
            r#"
            SELECT t.name FROM tags t
            JOIN book_tags bt ON t.id = bt.tag_id
            WHERE bt.book_id = ?
            ORDER BY t.name ASC
            "#,
        )
        .bind(book.id.to_string())
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get book tags failed: {}", e)))?;

        let tags = tag_rows.into_iter().map(|r| r.get::<String, _>("name")).collect();

        // Cover
        let cover_row = sqlx::query(
            r#"
            SELECT id, book_id, file_path_or_cache_key, provenance, width, height, created_at
            FROM book_covers
            WHERE book_id = ?
            LIMIT 1
            "#,
        )
        .bind(book.id.to_string())
        .fetch_optional(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Get book cover failed: {}", e)))?;

        let cover = cover_row.and_then(|r| {
            let id_str: String = r.get("id");
            let id = Uuid::parse_str(&id_str).ok()?;
            let b_id_str: String = r.get("book_id");
            let book_id = Uuid::parse_str(&b_id_str).ok()?;
            let file_path_or_cache_key: String = r.get("file_path_or_cache_key");
            let provenance: String = r.get("provenance");
            let width: Option<i32> = r.get("width");
            let height: Option<i32> = r.get("height");
            let created_str: String = r.get("created_at");
            let created_at = DateTime::parse_from_rfc3339(&created_str)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|_| Utc::now());

            Some(BookCover {
                id,
                book_id,
                file_path_or_cache_key,
                provenance,
                width: width.map(|w| w as u32),
                height: height.map(|h| h as u32),
                created_at,
            })
        });

        Ok(BookWithDetails {
            book,
            authors,
            files,
            tags,
            cover,
        })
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

        let title = patch.title.unwrap_or(current.book.title);
        let sort_title = patch.sort_title.or(current.book.sort_title);
        let description = patch.description.or(current.book.description);
        let language = patch.language.or(current.book.language);
        let publisher = patch.publisher.or(current.book.publisher);
        let published_at = patch.published_at.or(current.book.published_at);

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
        .execute(pool)
        .await
        .map_err(|e| AppError::Storage(format!("Update book failed: {}", e)))?;

        if let Some(author_names) = patch.authors {
            // Replace authors
            sqlx::query("DELETE FROM book_authors WHERE book_id = ?")
                .bind(book_id.to_string())
                .execute(pool)
                .await
                .map_err(|e| AppError::Storage(format!("Delete book authors failed: {}", e)))?;

            for (i, author_name) in author_names.iter().enumerate() {
                let author = Self::get_or_create_author(pool, author_name).await?;
                sqlx::query(
                    r#"
                    INSERT INTO book_authors (book_id, author_id, position)
                    VALUES (?, ?, ?)
                    "#,
                )
                .bind(book_id.to_string())
                .bind(author.id.to_string())
                .bind(i as i32)
                .execute(pool)
                .await
                .map_err(|e| AppError::Storage(format!("Insert book author failed: {}", e)))?;
            }
        }

        Self::get_book(pool, book_id)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to reload book after update".into()))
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
