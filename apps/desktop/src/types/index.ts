export type UUID = string;

export type SourceKind = 'local' | 'removable' | 'smb';
export type SourceMode = 'reference' | 'managed';
export type SourceAvailability = 'online' | 'offline' | 'checking' | 'error';

export interface LibrarySource {
  id: UUID;
  name: string;
  root_path: string;
  kind: SourceKind;
  mode: SourceMode;
  availability: SourceAvailability;
  last_scan_at: string | null;
  scan_policy: string | null;
  created_at: string;
  updated_at: string;
}

export type BookFormat =
  | 'epub'
  | 'pdf'
  | 'txt'
  | 'html'
  | 'fb2'
  | 'cbz'
  | 'cbr'
  | 'mobi'
  | 'azw3'
  | 'docx'
  | 'chm'
  | 'other';

export interface BookFile {
  id: UUID;
  book_id: UUID;
  source_id: UUID;
  relative_path: string;
  format: BookFormat;
  size: number;
  mtime: number;
  hash: string | null;
  status: 'available' | 'missing' | 'corrupted' | 'inaccessible';
  metadata_source: string | null;
  created_at: string;
  updated_at: string;
}

export interface Author {
  id: UUID;
  name: string;
  sort_name: string | null;
  created_at: string;
}

export interface BookCover {
  id: UUID;
  book_id: UUID;
  file_path_or_cache_key: string;
  provenance: string;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface Book {
  id: UUID;
  title: string;
  sort_title: string | null;
  description: string | null;
  language: string | null;
  publisher: string | null;
  published_at: string | null;
  series_id: UUID | null;
  series_index: number | null;
  created_at: string;
  updated_at: string;
}

export interface BookWithDetails {
  book: Book;
  authors: Author[];
  files: BookFile[];
  tags: string[];
  cover: BookCover | null;
}

export type JobState = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface ImportJob {
  id: UUID;
  source_id: UUID;
  state: JobState;
  total_files: number;
  processed_files: number;
  error_count: number;
  current_path: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ReaderLocation =
  | { kind: 'epub_cfi'; cfi: string }
  | { kind: 'pdf_page'; page: number; x?: number; y?: number; zoom?: number }
  | { kind: 'text_offset'; offset: number }
  | { kind: 'comic_page'; page: number };

export interface ReadingProgress {
  book_file_id: UUID;
  location_kind: string;
  locator_json: string;
  percent: number;
  last_read_at: string;
}

export interface Annotation {
  id: UUID;
  book_file_id: UUID;
  locator_json: string;
  quote: string | null;
  note: string | null;
  color: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppErrorDto {
  code: string;
  message: string;
  details?: string;
  retryable?: boolean;
}
