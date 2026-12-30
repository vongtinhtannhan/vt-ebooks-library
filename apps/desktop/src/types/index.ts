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
  | 'cb7'
  | 'cbt'
  | 'djvu'
  | 'md'
  | 'rtf'
  | 'odt'
  | 'cbr'
  | 'mobi'
  | 'prc'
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
  reading_status: 'unread' | 'reading' | 'completed';
  progress_percent?: number;
  favorite?: boolean;
  rating?: number;
  series?: string | null;
}

export interface LibraryStats {
  total_books: number;
  total_files: number;
  available_files: number;
  total_sources: number;
  reading_status: {
    unread: number;
    reading: number;
    completed: number;
  };
  formats: Array<{
    format: string;
    books: number;
    files: number;
  }>;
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
  | { kind: 'epub_cfi'; cfi: string; chapter?: string }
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

export type AnnotationKind = 'bookmark' | 'highlight' | 'note';

export interface Annotation {
  id: UUID;
  book_file_id: UUID;
  locator_json: string;
  annotation_kind: AnnotationKind | null;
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

export interface RemoteCatalog {
  id: UUID;
  title: string;
  base_url: string;
  opds_version: string;
  auth_ref: string | null;
  etag: string | null;
  last_checked_at: string | null;
  status: string;
  created_at: string;
}

export interface OpdsLink {
  href: string;
  rel: string | null;
  mime_type: string | null;
  title: string | null;
}

export interface OpdsEntry {
  id: string;
  title: string;
  authors: string[];
  summary: string | null;
  updated: string | null;
  links: OpdsLink[];
  acquisition_links: OpdsLink[];
  image_url: string | null;
}

export interface OpdsFeed {
  id: string;
  title: string;
  opds_version: string;
  entries: OpdsEntry[];
  navigation_links: OpdsLink[];
  next_page_url: string | null;
}

export interface CalibreInfo {
  is_installed: boolean;
  executable_path: string | null;
  version: string | null;
}

export interface EpubResource {
  relative_path: string;
  size: number;
  is_text: boolean;
  mime_type: string;
}

export interface EpubValidationIssue {
  severity: 'error' | 'warning';
  file: string;
  message: string;
}

export interface EpubEditSession {
  id: UUID;
  book_file_id: UUID;
  working_dir: string;
  base_sha256: string | null;
  state: string;
  updated_at: string;
}

