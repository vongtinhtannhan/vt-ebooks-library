//! Notices changes inside source folders so they can be rescanned.
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::Duration;

use book_domain::errors::AppError;
pub use notify::RecommendedWatcher;
use notify::{EventKind, RecursiveMode, Watcher};
use uuid::Uuid;

/// Sources affected by a change. Folders (no extension) count; unrelated files do not.
pub fn sources_touched(roots: &[(Uuid, PathBuf)], paths: &[PathBuf]) -> Vec<Uuid> {
    roots.iter()
        .filter(|(_, root)| paths.iter().any(|path| path.starts_with(root) && (path.extension().is_none() || crate::import::is_book(path))))
        .map(|(id, _)| *id)
        .collect()
}

/// Calls `changed` once per burst of changes, after `quiet` without new ones.
/// Watching stops when the returned watcher is dropped.
pub fn start(
    roots: Vec<(Uuid, PathBuf)>,
    quiet: Duration,
    changed: impl Fn(Uuid) + Send + 'static,
) -> Result<RecommendedWatcher, AppError> {
    let (send, receive) = channel::<Vec<PathBuf>>();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event {
            if matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)) {
                let _ = send.send(event.paths);
            }
        }
    })
    .map_err(|e| AppError::Storage(format!("Cannot watch folders: {e}")))?;
    for (_, root) in &roots {
        // A disconnected drive must not stop the other folders from being watched.
        let _ = watcher.watch(root, RecursiveMode::Recursive);
    }
    std::thread::spawn(move || {
        let mut pending = HashSet::new();
        loop {
            match receive.recv_timeout(quiet) {
                Ok(paths) => pending.extend(sources_touched(&roots, &paths)),
                Err(RecvTimeoutError::Timeout) => pending.drain().for_each(&changed),
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    Ok(watcher)
}
