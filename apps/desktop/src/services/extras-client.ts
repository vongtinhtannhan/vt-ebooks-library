import { invoke } from '@tauri-apps/api/core';
import type { BookWithDetails, ImportJob, UUID } from '../types';

export interface Collection { id: UUID; name: string; book_count: number }
export interface NoteRow {
  id: string; book_id: UUID; file_id: UUID; title: string; format: string; locator_json: string;
  quote: string | null; note: string | null; color: string | null; created_at: string;
}
export interface MetadataCandidate {
  title: string; authors: string[]; publisher: string | null; year: number | null;
  language: string | null; subjects: string[]; cover_id: number | null;
}
export interface Definition { language: string; part_of_speech: string; meanings: string[] }
export interface DownloadRow { id: UUID; state: string; bytes_done: number; total_bytes: number | null; url: string; destination: string }

export const extras = {
  setTrashed: (ids: UUID[], trashed: boolean) => invoke<void>('books_set_trashed', { ids, trashed }),
  deleteFiles: (ids: UUID[]) => invoke<number>('books_delete_files', { ids }),
  setReadState: (ids: UUID[], readState: 'read' | 'unread' | null) => invoke<void>('books_set_read_state', { ids, readState }),
  setFavorite: (ids: UUID[], favorite: boolean) => invoke<void>('books_set_favorite', { ids, favorite }),
  setRating: (bookId: UUID, rating: number) => invoke<void>('book_set_rating', { bookId, rating }),
  addTags: (ids: UUID[], tags: string[]) => invoke<void>('books_add_tags', { ids, tags }),
  tags: () => invoke<string[]>('tags_list'),
  collections: () => invoke<Collection[]>('collections_list'),
  createCollection: (name: string) => invoke<UUID>('collection_create', { name }),
  deleteCollection: (collectionId: UUID) => invoke<void>('collection_delete', { collectionId }),
  setInCollection: (collectionId: UUID, ids: UUID[], member: boolean) => invoke<void>('collection_set_books', { collectionId, ids, member }),
  duplicates: () => invoke<BookWithDetails[][]>('duplicates_find'),
  merge: (target: UUID, others: UUID[]) => invoke<void>('books_merge', { target, others }),
  split: (fileId: UUID) => invoke<UUID>('book_split', { fileId }),
  notes: () => invoke<NoteRow[]>('annotations_all'),
  addReadingTime: (bookId: UUID, day: string, seconds: number) => invoke<void>('reading_time_add', { bookId, day, seconds }),
  readingDays: (since: string) => invoke<[string, number][]>('reading_days', { since }),
  importBooks: (paths: string[]) => invoke<{ copied: number; job: ImportJob | null; folder: string }>('import_books', { paths }),
  autoScanGet: () => invoke<boolean>('auto_scan_get'),
  autoScanSet: (enabled: boolean) => invoke<void>('auto_scan_set', { enabled }),
  refreshWatcher: () => invoke<void>('watcher_refresh'),
  missingCovers: () => invoke<{ bookId: UUID; fileId: UUID; format: string }[]>('covers_missing'),
  saveGeneratedCover: (bookId: string, bytes: number[]) => invoke<void>('cover_set_generated', { bookId, bytes }),
  setCoverFile: (bookId: UUID, path: string) => invoke<void>('cover_set_file', { bookId, path }),
  setCoverOnline: (bookId: UUID, coverId: number) => invoke<void>('cover_set_online', { bookId, coverId }),
  searchMetadata: (title: string, author: string | null) => invoke<MetadataCandidate[]>('metadata_search', { title, author }),
  lookUp: (word: string) => invoke<Definition[]>('dictionary_lookup', { word }),
  saveSecret: (key: string, username: string, password: string) => invoke<void>('secret_save', { key, username, password }),
  loadSecret: (key: string) => invoke<[string, string] | null>('secret_load', { key }),
  deleteSecret: (key: string) => invoke<void>('secret_delete', { key }),
  ocr: (image: number[], language: string | null) => invoke<string>('ocr_image', { image, language }),
  backups: () => invoke<string[]>('backups_list'),
  backupNow: () => invoke<void>('backup_now'),
  restoreBackup: (name: string) => invoke<{ message: string }>('backup_restore', { name }),
  downloads: () => invoke<DownloadRow[]>('downloads_list'),
  cancelDownload: (jobId: UUID) => invoke<boolean>('download_cancel', { jobId }),
  cancelConversion: (jobId: UUID) => invoke<boolean>('conversion_cancel', { jobId }),
  exportMarkdown: (path: string, content: string) => invoke<void>('export_markdown', { path, content }),
};
