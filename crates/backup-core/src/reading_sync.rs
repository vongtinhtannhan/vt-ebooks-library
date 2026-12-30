use crate::{BackupService, SyncResult};
use book_domain::{errors::AppError, models::ReaderLocation};
use chrono::{DateTime, Utc};
use reqwest::{header, StatusCode, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{Row, SqliteConnection};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};
use storage_sources::SourceStorage;
use storage_sqlite::DbPool;
use uuid::Uuid;

const MAX_DOCUMENT: usize = 24 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Progress {
    locator: String,
    percent: f64,
    read_at: DateTime<Utc>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Note {
    locator: String,
    kind: Option<String>,
    quote: Option<String>,
    note: Option<String>,
    color: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Revision {
    book: String,
    note_id: Uuid,
    parent: Option<String>,
    value: Option<Note>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Journal {
    version: u32,
    progress: BTreeMap<String, Progress>,
    notes: BTreeMap<String, Revision>,
}

impl Default for Journal {
    fn default() -> Self {
        Self {
            version: 1,
            progress: BTreeMap::new(),
            notes: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Link {
    note_id: Uuid,
    revision: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Binding {
    hash: String,
    rows: BTreeMap<Uuid, Link>,
}

type Projection = BTreeMap<String, Binding>;

#[derive(Clone)]
struct Target {
    reference: String,
    external: bool,
    hash: String,
}

impl Target {
    fn key(&self) -> String {
        format!(
            "{}:{}",
            if self.external { "external" } else { "catalog" },
            self.reference
        )
    }

    fn tables(&self) -> (&'static str, &'static str, &'static str) {
        if self.external {
            (
                "external_reading_progress",
                "external_annotations",
                "file_path",
            )
        } else {
            ("reading_progress", "annotations", "book_file_id")
        }
    }
}

#[derive(Debug, PartialEq)]
struct Local {
    progress: Option<Progress>,
    notes: BTreeMap<Uuid, Note>,
}

fn db_error(error: sqlx::Error) -> AppError {
    AppError::Storage(format!("Đồng bộ đọc: {error}"))
}

fn encode_error(error: serde_json::Error) -> AppError {
    AppError::Storage(format!("Đồng bộ đọc: {error}"))
}

fn locator_valid(locator: &str) -> bool {
    locator.len() <= 16_384
        && matches!(
            serde_json::from_str::<ReaderLocation>(locator),
            Ok(ReaderLocation::EpubCfi { cfi, .. }) if cfi.starts_with("epubcfi(")
        )
}

fn hash_valid(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

fn revision_id(revision: &Revision) -> Result<String, AppError> {
    let value = serde_json::to_vec(revision).map_err(encode_error)?;
    Ok(format!("{:x}", Sha256::digest(value)))
}

impl Journal {
    fn validate(&self) -> Result<(), AppError> {
        let valid_progress = self.progress.iter().all(|(book, progress)| {
            hash_valid(book)
                && locator_valid(&progress.locator)
                && (0.0..=100.0).contains(&progress.percent)
        });
        for (id, note) in &self.notes {
            let valid_parent = note.parent.as_ref().is_none_or(|parent| {
                self.notes
                    .get(parent)
                    .is_some_and(|other| other.book == note.book && other.note_id == note.note_id)
            });
            let valid_note = note.value.as_ref().is_none_or(|value| {
                locator_valid(&value.locator)
                    && matches!(
                        value.kind.as_deref(),
                        None | Some("bookmark" | "highlight" | "note")
                    )
                    && DateTime::parse_from_rfc3339(&value.created_at).is_ok()
                    && DateTime::parse_from_rfc3339(&value.updated_at).is_ok()
            });
            if !hash_valid(&note.book) || !valid_parent || !valid_note || revision_id(note)? != *id
            {
                return Err(AppError::Validation(
                    "Dữ liệu ghi chú WebDAV không hợp lệ.".into(),
                ));
            }
        }
        if self.version != 1 || !valid_progress {
            return Err(AppError::Validation(
                "Phiên bản hoặc tiến độ WebDAV không hợp lệ.".into(),
            ));
        }
        Ok(())
    }

    fn merge_progress(&mut self, book: &str, candidate: &Progress) {
        let wins = self.progress.get(book).is_none_or(|remote| {
            (&candidate.read_at, &candidate.locator, candidate.percent)
                > (&remote.read_at, &remote.locator, remote.percent)
        });
        if wins {
            self.progress.insert(book.to_owned(), candidate.clone());
        }
    }

    fn contribute(
        &mut self,
        hash: &str,
        local: &Local,
        previous: Option<&Binding>,
    ) -> Result<Binding, AppError> {
        if let Some(progress) = &local.progress {
            self.merge_progress(hash, progress);
        }
        let previous = previous.filter(|binding| binding.hash == hash);
        let mut rows = BTreeMap::new();
        for (&id, value) in &local.notes {
            let prior = previous
                .and_then(|binding| binding.rows.get(&id))
                .filter(|link| self.notes.contains_key(&link.revision));
            if let Some(link) = prior {
                if self.notes[&link.revision].value.as_ref() == Some(value) {
                    rows.insert(id, link.clone());
                    continue;
                }
            }
            let revision = Revision {
                book: hash.to_owned(),
                note_id: prior.map_or(id, |link| link.note_id),
                parent: prior.map(|link| link.revision.clone()),
                value: Some(value.clone()),
            };
            let key = revision_id(&revision)?;
            rows.insert(
                id,
                Link {
                    note_id: revision.note_id,
                    revision: key.clone(),
                },
            );
            self.notes.insert(key, revision);
        }
        for (id, link) in previous.into_iter().flat_map(|binding| &binding.rows) {
            if local.notes.contains_key(id) || !self.notes.contains_key(&link.revision) {
                continue;
            }
            let deleted = Revision {
                book: hash.to_owned(),
                note_id: link.note_id,
                parent: Some(link.revision.clone()),
                value: None,
            };
            self.notes.insert(revision_id(&deleted)?, deleted);
        }
        Ok(Binding {
            hash: hash.to_owned(),
            rows,
        })
    }

    fn visible_notes(&self) -> HashMap<&str, Vec<(&str, &Revision, &Note)>> {
        let superseded: HashSet<_> = self
            .notes
            .values()
            .filter_map(|revision| revision.parent.as_deref())
            .collect();
        let mut visible = HashMap::<_, Vec<_>>::new();
        for (id, revision) in &self.notes {
            if !superseded.contains(id.as_str()) {
                if let Some(note) = &revision.value {
                    visible.entry(revision.book.as_str()).or_default().push((
                        id.as_str(),
                        revision,
                        note,
                    ));
                }
            }
        }
        visible
    }
}

async fn read_local(connection: &mut SqliteConnection, target: &Target) -> Result<Local, AppError> {
    let (progress_table, notes_table, field) = target.tables();
    let read = format!("SELECT locator_json, percent, last_read_at FROM {progress_table} WHERE {field} = ? AND location_kind = 'epub_cfi'");
    let progress: Option<(String, f64, String)> = sqlx::query_as(&read)
        .bind(&target.reference)
        .fetch_optional(&mut *connection)
        .await
        .map_err(db_error)?;
    let progress = progress.and_then(|(locator, percent, read_at)| {
        let read_at = DateTime::parse_from_rfc3339(&read_at)
            .ok()?
            .with_timezone(&Utc);
        locator_valid(&locator).then_some(Progress {
            locator,
            percent: percent.clamp(0.0, 100.0),
            read_at,
        })
    });
    let query = format!("SELECT id, locator_json, annotation_kind, quote, note, color, created_at, updated_at FROM {notes_table} WHERE {field} = ?");
    let rows = sqlx::query(&query)
        .bind(&target.reference)
        .fetch_all(connection)
        .await
        .map_err(db_error)?;
    let mut notes = BTreeMap::new();
    for row in rows {
        let locator: String = row.get("locator_json");
        let id = Uuid::parse_str(row.get("id"));
        if let (true, Ok(id)) = (locator_valid(&locator), id) {
            notes.insert(
                id,
                Note {
                    locator,
                    kind: row.get("annotation_kind"),
                    quote: row.get("quote"),
                    note: row.get("note"),
                    color: row.get("color"),
                    created_at: row.get("created_at"),
                    updated_at: row.get("updated_at"),
                },
            );
        }
    }
    Ok(Local { progress, notes })
}

fn materialized_id(target: &Target, revision: &str) -> Uuid {
    let digest = Sha256::digest(format!("vt-reading-sync:{}:{revision}", target.key()));
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes)
}

async fn apply_target(
    tx: &mut SqliteConnection,
    target: &Target,
    current: &Local,
    previous: &Binding,
    progress: Option<&Progress>,
    notes: &[(&str, &Revision, &Note)],
) -> Result<Binding, AppError> {
    let (progress_table, notes_table, field) = target.tables();
    if let Some(progress) = progress.filter(|remote| current.progress.as_ref() != Some(remote)) {
        let query = format!("INSERT INTO {progress_table} ({field}, location_kind, locator_json, percent, last_read_at)
            VALUES (?, 'epub_cfi', ?, ?, ?) ON CONFLICT({field}) DO UPDATE SET location_kind = excluded.location_kind,
            locator_json = excluded.locator_json, percent = excluded.percent, last_read_at = excluded.last_read_at");
        sqlx::query(&query)
            .bind(&target.reference)
            .bind(&progress.locator)
            .bind(progress.percent)
            .bind(progress.read_at.to_rfc3339())
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    let existing: HashMap<_, _> = previous
        .rows
        .iter()
        .map(|(id, row)| (row.revision.as_str(), *id))
        .collect();
    let mut rows = BTreeMap::new();
    for &(id, revision, note) in notes {
        let local_id = existing
            .get(id)
            .copied()
            .unwrap_or_else(|| materialized_id(target, id));
        rows.insert(
            local_id,
            Link {
                note_id: revision.note_id,
                revision: id.to_owned(),
            },
        );
        if current.notes.get(&local_id) == Some(note) {
            continue;
        }
        let query = format!("INSERT INTO {notes_table} (id, {field}, locator_json, annotation_kind, quote, note, color, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET locator_json = excluded.locator_json,
            annotation_kind = excluded.annotation_kind, quote = excluded.quote, note = excluded.note, color = excluded.color,
            created_at = excluded.created_at, updated_at = excluded.updated_at WHERE {notes_table}.{field} = excluded.{field}");
        let result = sqlx::query(&query)
            .bind(local_id.to_string())
            .bind(&target.reference)
            .bind(&note.locator)
            .bind(&note.kind)
            .bind(&note.quote)
            .bind(&note.note)
            .bind(&note.color)
            .bind(&note.created_at)
            .bind(&note.updated_at)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
        if result.rows_affected() != 1 {
            return Err(AppError::Conflict("Trùng mã ghi chú.".into()));
        }
    }
    let delete = format!("DELETE FROM {notes_table} WHERE {field} = ? AND id = ?");
    for id in current.notes.keys().filter(|id| !rows.contains_key(id)) {
        sqlx::query(&delete)
            .bind(&target.reference)
            .bind(id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    Ok(Binding {
        hash: target.hash.clone(),
        rows,
    })
}

fn stamp(path: &Path) -> std::io::Result<String> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() || metadata.len() > 512 * 1024 * 1024 {
        return Err(std::io::Error::other("EPUB inaccessible or too large"));
    }
    let modified = metadata
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_err(std::io::Error::other)?;
    Ok(format!("{}:{}", metadata.len(), modified.as_nanos()))
}

fn identify_file(
    root: Option<String>,
    relative: String,
    cached: &HashMap<String, (String, String)>,
) -> Result<(String, String, String), AppError> {
    let path = match root {
        Some(root) => SourceStorage::resolve_safe_path(root, &relative)?,
        None => PathBuf::from(relative),
    };
    let path_key = path.to_string_lossy().into_owned();
    let read = |error: std::io::Error| AppError::SourceInaccessible(format!("EPUB: {error}"));
    let fingerprint = stamp(&path).map_err(read)?;
    if let Some((_, hash)) = cached.get(&path_key).filter(|(old, _)| old == &fingerprint) {
        return Ok((path_key, fingerprint, hash.clone()));
    }
    let mut file = File::open(&path).map_err(read)?;
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; 65_536];
    loop {
        let count = file.read(&mut buffer).map_err(read)?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    if stamp(&path).map_err(read)? != fingerprint {
        return Err(AppError::Conflict(
            "Tệp EPUB thay đổi trong lúc tính mã nhận diện.".into(),
        ));
    }
    Ok((path_key, fingerprint, format!("{:x}", digest.finalize())))
}

async fn collect_targets(pool: &DbPool, endpoint: &str) -> Result<(Vec<Target>, usize), AppError> {
    let mut bindings: Vec<(String, bool, Option<String>, String)> = sqlx::query_as(
        "
        SELECT f.id, 0, s.root_path, f.relative_path FROM book_files f
          JOIN library_sources s ON s.id = f.source_id AND s.detached = 0
          WHERE f.format = 'epub' AND f.status = 'available'
        UNION ALL
        SELECT file_path, 1, NULL, file_path FROM (
            SELECT file_path FROM external_reading_progress WHERE location_kind = 'epub_cfi'
            UNION SELECT file_path FROM external_annotations WHERE file_path LIKE '%.epub'
        )",
    )
    .fetch_all(pool)
    .await
    .map_err(db_error)?;
    let mut checked: HashSet<String> = bindings
        .iter()
        .filter(|(_, external, _, _)| *external)
        .map(|(reference, _, _, _)| reference.clone())
        .collect();
    let mut connection = pool.acquire().await.map_err(db_error)?;
    if let Some(json) = projection_json(&mut connection, endpoint).await? {
        let projection: Projection = serde_json::from_str(&json).map_err(encode_error)?;
        for path in projection
            .keys()
            .filter_map(|key| key.strip_prefix("external:"))
        {
            if checked.insert(path.to_owned()) {
                bindings.push((path.to_owned(), true, None, path.to_owned()));
            }
        }
    }
    drop(connection);
    let cached: Vec<(String, String, String)> =
        sqlx::query_as("SELECT path, stamp, hash FROM reading_sync_hashes")
            .fetch_all(pool)
            .await
            .map_err(db_error)?;
    let cached: HashMap<_, _> = cached
        .into_iter()
        .map(|(path, stamp, hash)| (path, (stamp, hash)))
        .collect();
    let (targets, skipped, updates) = tokio::task::spawn_blocking(move || {
        let mut targets = Vec::new();
        let mut skipped = 0;
        let mut updates = Vec::new();
        for (reference, external, root, relative) in bindings {
            match identify_file(root, relative, &cached) {
                Ok((path, stamp, hash)) => {
                    if cached.get(&path).is_none_or(|(old, _)| old != &stamp) {
                        updates.push((path, stamp, hash.clone()));
                    }
                    targets.push(Target {
                        reference,
                        external,
                        hash,
                    });
                }
                Err(_) => skipped += 1,
            }
        }
        (targets, skipped, updates)
    })
    .await
    .map_err(|error| AppError::Internal(error.to_string()))?;
    if !updates.is_empty() {
        let mut tx = pool.begin().await.map_err(db_error)?;
        for (path, stamp, hash) in updates {
            sqlx::query(
                "INSERT INTO reading_sync_hashes (path, stamp, hash) VALUES (?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp, hash = excluded.hash",
            )
            .bind(path)
            .bind(stamp)
            .bind(hash)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
        }
        tx.commit().await.map_err(db_error)?;
    }
    Ok((targets, skipped))
}

fn webdav_url(value: &str) -> Result<Url, AppError> {
    let mut url =
        Url::parse(value).map_err(|_| AppError::Validation("URL WebDAV không hợp lệ.".into()))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(AppError::Validation(
            "Nhập URL thư mục WebDAV qua HTTPS, không kèm tài khoản, tham số hoặc đoạn neo.".into(),
        ));
    }
    url.path_segments_mut()
        .map_err(|_| AppError::Validation("URL WebDAV không hợp lệ.".into()))?
        .pop_if_empty()
        .push("vt-reading-sync-v1.json");
    Ok(url)
}

struct Remote {
    url: Url,
    client: reqwest::Client,
    username: String,
    password: String,
}

impl Remote {
    fn key(&self) -> String {
        format!(
            "{:x}",
            Sha256::digest(format!("{}\n{}", self.url, self.username))
        )
    }

    async fn download(&self) -> Result<(Journal, Option<header::HeaderValue>), AppError> {
        let mut response = self
            .client
            .get(self.url.clone())
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(network_error)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok((Journal::default(), None));
        }
        if response.status() != StatusCode::OK {
            return Err(status_error(response.status()));
        }
        let tag = response
            .headers()
            .get(header::ETAG)
            .cloned()
            .filter(|etag| {
                let bytes = etag.as_bytes();
                bytes.len() >= 2 && bytes.first() == Some(&b'"') && bytes.last() == Some(&b'"')
            })
            .ok_or_else(|| AppError::Validation("Máy chủ WebDAV cần trả về ETag mạnh.".into()))?;
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            if body.len() + chunk.len() > MAX_DOCUMENT {
                return Err(AppError::Validation(
                    "Tệp đồng bộ vượt giới hạn 24 MiB.".into(),
                ));
            }
            body.extend_from_slice(&chunk);
        }
        let journal: Journal = serde_json::from_slice(&body).map_err(encode_error)?;
        journal.validate()?;
        Ok((journal, Some(tag)))
    }

    async fn upload(
        &self,
        data: Vec<u8>,
        etag: Option<header::HeaderValue>,
    ) -> Result<bool, AppError> {
        let request = self
            .client
            .put(self.url.clone())
            .basic_auth(&self.username, Some(&self.password))
            .header(header::CONTENT_TYPE, "application/json")
            .body(data);
        let request = match etag {
            Some(tag) => request.header(header::IF_MATCH, tag),
            None => request.header(header::IF_NONE_MATCH, "*"),
        };
        let status = request.send().await.map_err(network_error)?.status();
        match status {
            StatusCode::PRECONDITION_FAILED | StatusCode::CONFLICT => Ok(false),
            success if success.is_success() => Ok(true),
            error => Err(status_error(error)),
        }
    }
}

fn status_error(status: StatusCode) -> AppError {
    AppError::Storage(format!("Máy chủ WebDAV trả về HTTP {status}."))
}

fn network_error(error: reqwest::Error) -> AppError {
    AppError::Storage(format!(
        "Không kết nối được WebDAV: {}",
        error.without_url()
    ))
}

async fn projection_json(
    connection: &mut SqliteConnection,
    key: &str,
) -> Result<Option<String>, AppError> {
    sqlx::query_scalar("SELECT projection FROM reading_sync_state WHERE endpoint = ?")
        .bind(key)
        .fetch_optional(connection)
        .await
        .map_err(db_error)
}

async fn exchange(
    pool: &DbPool,
    remote: &Remote,
    targets: &[Target],
) -> Result<(usize, usize), AppError> {
    let key = remote.key();
    for _ in 0..4 {
        let (mut journal, etag) = remote.download().await?;
        let before = serde_json::to_vec(&journal).map_err(encode_error)?;
        let mut connection = pool.acquire().await.map_err(db_error)?;
        let old_projection = projection_json(&mut connection, &key).await?;
        let mut projection: Projection = match &old_projection {
            Some(json) => serde_json::from_str(json).map_err(encode_error)?,
            None => Projection::new(),
        };
        let mut changes = Vec::with_capacity(targets.len());
        for target in targets {
            let local = read_local(&mut connection, target).await?;
            let binding =
                journal.contribute(&target.hash, &local, projection.get(&target.key()))?;
            changes.push((target, local, binding));
        }
        drop(connection);
        journal.validate()?;
        let body = serde_json::to_vec(&journal).map_err(encode_error)?;
        if body.len() > MAX_DOCUMENT {
            return Err(AppError::Validation(
                "Lịch sử đồng bộ vượt giới hạn 24 MiB.".into(),
            ));
        }
        let mut bytes = 0;
        if body != before || etag.is_none() {
            bytes = body.len();
            if !remote.upload(body, etag).await? {
                continue;
            }
        }

        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
        if projection_json(&mut tx, &key).await? != old_projection {
            tx.rollback().await.map_err(db_error)?;
            continue;
        }
        let mut stale = false;
        for (target, local, _) in &changes {
            if read_local(&mut tx, target).await? != *local {
                stale = true;
                break;
            }
        }
        if stale {
            tx.rollback().await.map_err(db_error)?;
            continue;
        }
        let visible = journal.visible_notes();
        let mut note_count = 0;
        for (target, local, binding) in changes {
            let notes = visible
                .get(target.hash.as_str())
                .map(Vec::as_slice)
                .unwrap_or_default();
            let applied = apply_target(
                &mut tx,
                target,
                &local,
                &binding,
                journal.progress.get(&target.hash),
                notes,
            )
            .await?;
            note_count += applied.rows.len();
            projection.insert(target.key(), applied);
        }
        let projection = serde_json::to_string(&projection).map_err(encode_error)?;
        sqlx::query(
            "INSERT INTO reading_sync_state (endpoint, projection) VALUES (?, ?)
            ON CONFLICT(endpoint) DO UPDATE SET projection = excluded.projection",
        )
        .bind(&key)
        .bind(projection)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        tx.commit().await.map_err(db_error)?;
        return Ok((bytes, note_count));
    }
    Err(AppError::Conflict(
        "Dữ liệu thay đổi trong lúc đồng bộ. Hãy thử lại.".into(),
    ))
}

impl BackupService {
    pub async fn sync_reading_webdav(
        &self,
        pool: &DbPool,
        endpoint: &str,
        username: &str,
        password: &str,
    ) -> Result<SyncResult, AppError> {
        let url = webdav_url(endpoint)?;
        let _lock = self.reading_sync_lock.lock().await;
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(network_error)?;
        let remote = Remote {
            url,
            client,
            username: username.to_owned(),
            password: password.to_owned(),
        };
        let (targets, skipped) = collect_targets(pool, &remote.key()).await?;
        let (bytes, notes) = exchange(pool, &remote, &targets).await?;
        let extra = if skipped > 0 {
            format!(" Bỏ qua {skipped} tệp chưa truy cập được.")
        } else {
            String::new()
        };
        Ok(SyncResult {
            success: true,
            bytes_synced: bytes as u64,
            message: format!(
                "Đã đồng bộ {} bản EPUB và {} ghi chú.{extra}",
                targets.len(),
                notes
            ),
            timestamp: Utc::now().to_rfc3339(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::sync::Mutex;

    #[derive(Default)]
    struct DavFile {
        body: Vec<u8>,
        revision: usize,
        reject_next_put: bool,
        disconnect_next_put: bool,
        retries: usize,
    }

    async fn test_remote() -> (Remote, Arc<Mutex<DavFile>>, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!(
            "http://{}/reading.json",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let stored = Arc::new(Mutex::new(DavFile::default()));
        let state = Arc::clone(&stored);
        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut request = Vec::new();
                let (header_end, headers) = loop {
                    if let Some(end) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                        break (
                            end + 4,
                            String::from_utf8_lossy(&request[..end]).to_ascii_lowercase(),
                        );
                    }
                    if stream.read_buf(&mut request).await.unwrap_or(0) == 0 {
                        break (0, String::new());
                    }
                };
                if header_end == 0 {
                    continue;
                }
                let content_length = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .and_then(|value| value.parse::<usize>().ok())
                    .unwrap_or(0);
                while request.len() < header_end + content_length {
                    if stream.read_buf(&mut request).await.unwrap_or(0) == 0 {
                        break;
                    }
                }
                let mut file = state.lock().await;
                let tag = format!("\"v{}\"", file.revision);
                let (status, body, response_tag) = if headers.starts_with("get ") {
                    if file.revision == 0 {
                        ("404 Not Found", Vec::new(), None)
                    } else {
                        ("200 OK", file.body.clone(), Some(tag))
                    }
                } else {
                    let correct = if file.revision == 0 {
                        headers.contains("if-none-match: *")
                    } else {
                        headers.contains(&format!("if-match: {tag}"))
                    };
                    if !correct || file.reject_next_put {
                        file.reject_next_put = false;
                        file.retries += 1;
                        ("412 Precondition Failed", Vec::new(), None)
                    } else if file.disconnect_next_put {
                        file.disconnect_next_put = false;
                        continue;
                    } else {
                        file.body = request[header_end..].to_vec();
                        file.revision += 1;
                        ("204 No Content", Vec::new(), None)
                    }
                };
                drop(file);
                let tag_header =
                    response_tag.map_or(String::new(), |tag| format!("ETag: {tag}\r\n"));
                let response = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{tag_header}\r\n", body.len());
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.write_all(&body).await;
            }
        });
        let remote = Remote {
            url,
            client: reqwest::Client::new(),
            username: "user".into(),
            password: "test-token".into(),
        };
        (remote, stored, server)
    }

    const LOCATOR: &str = r#"{"kind":"epub_cfi","cfi":"epubcfi(/6/2!/4/2)"}"#;

    async fn edit(pool: &DbPool, target: &Target, note: &str) {
        sqlx::query("UPDATE external_annotations SET note = ?, updated_at = ? WHERE file_path = ?")
            .bind(note)
            .bind(Utc::now().to_rfc3339())
            .bind(&target.reference)
            .execute(pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn webdav_merges_two_devices_preserves_conflicts_and_propagates_deletion() {
        let (remote, server_state, server) = test_remote().await;
        let first = storage_sqlite::init_in_memory_db().await.unwrap();
        let second = storage_sqlite::init_in_memory_db().await.unwrap();
        let hash = "a".repeat(64);
        let a = Target {
            reference: "C:/a.epub".into(),
            external: true,
            hash: hash.clone(),
        };
        let b = Target {
            reference: "D:/b.epub".into(),
            external: true,
            hash,
        };
        let notes = |pool: DbPool, target: Target| async move {
            read_local(&mut pool.acquire().await.unwrap(), &target)
                .await
                .unwrap()
                .notes
                .into_values()
                .filter_map(|note| note.note)
                .collect::<HashSet<_>>()
        };

        sqlx::query("INSERT INTO external_annotations (id, file_path, locator_json, annotation_kind, note) VALUES (?, ?, ?, 'note', 'Gốc')")
            .bind(Uuid::new_v4().to_string()).bind(&a.reference).bind(LOCATOR).execute(&first).await.unwrap();
        sqlx::query("INSERT INTO external_reading_progress (file_path, location_kind, locator_json, percent, last_read_at)
            VALUES (?, 'epub_cfi', ?, 70, '2026-11-16T01:00:00Z')")
            .bind(&a.reference).bind(LOCATOR).execute(&first).await.unwrap();
        exchange(&first, &remote, std::slice::from_ref(&a))
            .await
            .unwrap();
        exchange(&second, &remote, std::slice::from_ref(&b))
            .await
            .unwrap();
        assert_eq!(
            notes(second.clone(), b.clone()).await,
            HashSet::from(["Gốc".into()])
        );

        edit(&first, &a, "Sửa máy A").await;
        edit(&second, &b, "Sửa máy B").await;
        sqlx::query("UPDATE external_reading_progress SET percent = 20, last_read_at = '2026-11-17T01:00:00Z' WHERE file_path = ?")
            .bind(&b.reference).execute(&second).await.unwrap();
        server_state.lock().await.disconnect_next_put = true;
        assert!(exchange(&first, &remote, std::slice::from_ref(&a))
            .await
            .is_err());
        assert_eq!(
            notes(first.clone(), a.clone()).await,
            HashSet::from(["Sửa máy A".into()])
        );
        exchange(&first, &remote, std::slice::from_ref(&a))
            .await
            .unwrap();
        server_state.lock().await.reject_next_put = true;
        exchange(&second, &remote, std::slice::from_ref(&b))
            .await
            .unwrap();
        assert_eq!(server_state.lock().await.retries, 1);
        exchange(&first, &remote, std::slice::from_ref(&a))
            .await
            .unwrap();
        let expected = HashSet::from(["Sửa máy A".into(), "Sửa máy B".into()]);
        assert_eq!(notes(first.clone(), a.clone()).await, expected);
        assert_eq!(notes(second.clone(), b.clone()).await, expected);
        let percent: f64 =
            sqlx::query_scalar("SELECT percent FROM external_reading_progress WHERE file_path = ?")
                .bind(&a.reference)
                .fetch_one(&first)
                .await
                .unwrap();
        assert_eq!(percent, 20.0);

        sqlx::query("DELETE FROM external_annotations WHERE file_path = ? AND note = 'Sửa máy A'")
            .bind(&a.reference)
            .execute(&first)
            .await
            .unwrap();
        exchange(&first, &remote, std::slice::from_ref(&a))
            .await
            .unwrap();
        exchange(&second, &remote, std::slice::from_ref(&b))
            .await
            .unwrap();
        assert_eq!(
            notes(second.clone(), b.clone()).await,
            HashSet::from(["Sửa máy B".into()])
        );
        assert_eq!(exchange(&second, &remote, &[b]).await.unwrap().0, 0);
        server.abort();
    }
}
