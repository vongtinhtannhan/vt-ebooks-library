import { invoke } from '@tauri-apps/api/core';
import type { ContentChunk, ContentHitRow } from './content-index';
import type {
  Annotation,
  AnnotationKind,
  BookFile,
  BookWithDetails,
  CalibreInfo,
  EpubEditSession,
  EpubResource,
  EpubValidationIssue,
  ImportJob,
  LibrarySource,
  LibraryStats,
  OpdsFeed,
  ReadingProgress,
  ReaderLocation,
  RemoteCatalog,
  UUID,
} from '../types';

export const tauriClient = {
  content: {
    pending: (after: string): Promise<[id: string, format: string, version: string, size: number][]> =>
      invoke('content_pending', { after }),
    replace: (fileId: string, version: string, chunks: ContentChunk[]): Promise<boolean> =>
      invoke('content_replace', { fileId, version, chunks }),
    search: (query: string): Promise<ContentHitRow[]> => invoke('content_search', { query }),
  },
  app: {
    getInfo: async () => {
      return invoke<{ name: string; version: string; os: string }>('app_get_info');
    },
    getCliFile: async (): Promise<string | null> => {
      return invoke<string | null>('app_get_cli_file');
    },
  },

  sources: {
    list: async (): Promise<LibrarySource[]> => {
      return invoke('source_list');
    },
    add: async (input: {
      name: string;
      root_path: string;
      kind?: 'local' | 'removable' | 'smb';
      mode?: 'reference' | 'managed';
    }): Promise<LibrarySource> => {
      return invoke('source_add', { input });
    },
    check: async (sourceId: UUID): Promise<LibrarySource> => {
      return invoke('source_check', { source_id: sourceId, sourceId });
    },
    update: async (
      sourceId: UUID,
      patch: { name?: string; mode?: 'reference' | 'managed'; scan_policy?: string }
    ): Promise<LibrarySource> => {
      return invoke('source_update', { source_id: sourceId, sourceId, patch });
    },
    remove: async (sourceId: UUID, keepCatalog: boolean): Promise<void> => {
      return invoke('source_remove', {
        source_id: sourceId,
        sourceId,
        keep_catalog: keepCatalog,
        keepCatalog,
      });
    },
    startScan: async (sourceId: UUID): Promise<ImportJob> => {
      return invoke('scan_start', { source_id: sourceId, sourceId });
    },
    getJob: async (jobId: UUID): Promise<ImportJob | null> => {
      return invoke('job_get', { job_id: jobId, jobId });
    },
    cancelScan: async (jobId: UUID): Promise<boolean> => {
      return invoke('scan_cancel', { jobId });
    },
  },

  library: {
    listBooks: async (
      limit = 200,
      offset = 0,
      search?: string,
      sortBy?: string,
      format?: string,
      readingStatus?: string,
      filters: { favorite?: boolean; trashed?: boolean; collection?: string; tag?: string; series?: string } = {},
    ): Promise<BookWithDetails[]> => {
      return invoke('library_list_books', { ...filters, limit, offset, search, sortBy, format, readingStatus });
    },
    getStats: async (): Promise<LibraryStats> => {
      return invoke('library_get_stats');
    },
    getBook: async (bookId: UUID): Promise<BookWithDetails | null> => {
      return invoke('library_get_book', { book_id: bookId, bookId });
    },
    updateBook: async (
      bookId: UUID,
      patch: {
        title?: string;
        sort_title?: string;
        description?: string;
        language?: string;
        publisher?: string;
        series?: string;
        series_index?: number | null;
        published_at?: string;
        authors?: string[];
        tags?: string[];
      }
    ): Promise<BookWithDetails> => {
      return invoke('library_update_book', { book_id: bookId, bookId, patch });
    },
  },

  reader: {
    comic: (file: { id: string; source_id: string; relative_path: string }, page?: number): Promise<ArrayBuffer> =>
      invoke('reader_comic', {
        ...(file.source_id === 'external' ? { filePath: file.relative_path } : { fileId: file.id }),
        page,
      }),
    prepare: async (
      bookFileId: UUID
    ): Promise<{ file: any; absolute_path: string }> => {
      return invoke('reader_prepare', { book_file_id: bookFileId, bookFileId });
    },
    readFileBinary: async (bookFileId: UUID): Promise<Uint8Array> => {
      return invoke<Uint8Array>('reader_read_file_binary', { book_file_id: bookFileId, bookFileId });
    },
    readDocument: async (file: BookFile): Promise<Uint8Array> => {
      const external = file.source_id === 'external';
      return new Uint8Array(await invoke<ArrayBuffer>('reader_read_document', external ? { filePath: file.relative_path } : { fileId: file.id }));
    },
    readExternalFileBinary: async (filePath: string): Promise<Uint8Array> => {
      return invoke<Uint8Array>('reader_read_external_file_binary', { filePath });
    },
    getExternalProgress: async (filePath: string): Promise<Omit<ReadingProgress, 'book_file_id'> | null> => {
      return invoke('reader_get_external_progress', { filePath });
    },
    saveExternalProgress: async (input: {
      file_path: string;
      location: ReaderLocation;
      percent: number;
    }): Promise<Omit<ReadingProgress, 'book_file_id'>> => {
      return invoke('reader_save_external_progress', { input });
    },
    listExternalAnnotations: async (filePath: string): Promise<Annotation[]> => {
      return invoke('reader_list_external_annotations', { filePath });
    },
    upsertExternalAnnotation: async (input: {
      id?: UUID;
      file_path: string;
      location: ReaderLocation;
      annotation_kind?: AnnotationKind;
      quote?: string;
      note?: string;
      color?: string;
    }): Promise<Annotation> => {
      return invoke('reader_upsert_external_annotation', { input });
    },
    deleteExternalAnnotation: (filePath: string, id: UUID): Promise<void> =>
      invoke('reader_delete_external_annotation', { filePath, id }),
    readCover: async (coverId: UUID): Promise<number[]> => {
      return invoke('reader_read_cover', { coverId });
    },
    getProgress: async (bookFileId: UUID): Promise<ReadingProgress | null> => {
      return invoke('reader_get_progress', { book_file_id: bookFileId, bookFileId });
    },
    saveProgress: async (input: {
      book_file_id: UUID;
      location: ReaderLocation;
      percent: number;
    }): Promise<ReadingProgress> => {
      return invoke('reader_save_progress', { input });
    },
    listAnnotations: async (bookFileId: UUID): Promise<Annotation[]> => {
      return invoke('reader_list_annotations', { book_file_id: bookFileId, bookFileId });
    },
    upsertAnnotation: async (input: {
      id?: UUID;
      book_file_id: UUID;
      location: ReaderLocation;
      annotation_kind?: AnnotationKind;
      quote?: string;
      note?: string;
      color?: string;
    }): Promise<Annotation> => {
      return invoke('reader_upsert_annotation', { input });
    },
    deleteAnnotation: (bookFileId: UUID, id: UUID): Promise<void> =>
      invoke('reader_delete_annotation', { bookFileId, id }),
  },

  opds: {
    listCatalogs: async (): Promise<RemoteCatalog[]> => {
      return invoke('catalog_list');
    },
    addCatalog: async (input: {
      title: string;
      base_url: string;
      username?: string;
      password?: string;
    }): Promise<RemoteCatalog> => {
      return invoke('catalog_add', { input });
    },
    fetchFeed: async (url: string, username?: string, password?: string, authOrigin?: string): Promise<OpdsFeed> => {
      return invoke('catalog_fetch', { url, username, password, authOrigin });
    },
    removeCatalog: async (catalogId: UUID): Promise<void> => {
      return invoke('catalog_remove', { catalog_id: catalogId, catalogId });
    },
    startDownload: async (input: {
      url: string;
      filename: string;
      destination_source_id: UUID;
      mime_type?: string;
      username?: string;
      password?: string;
      auth_origin?: string;
    }): Promise<string> => {
      return invoke('download_start', {
        url: input.url,
        filename: input.filename,
        destinationSourceId: input.destination_source_id,
        mimeType: input.mime_type,
        username: input.username,
        password: input.password,
        authOrigin: input.auth_origin,
      });
    },
    getDownload: async (jobId: UUID): Promise<{ id: UUID; state: string; bytes_done: number; total_bytes: number | null } | null> => {
      return invoke('download_get', { jobId });
    },
  },

  conversion: {
    detect: async (): Promise<CalibreInfo> => {
      return invoke('conversion_detect');
    },
    startConversion: async (sourceFileId: UUID, targetFormat: string): Promise<string> => {
      return invoke('conversion_start', { sourceFileId, targetFormat });
    },
    getConversion: async (jobId: UUID): Promise<{ id: UUID; status: string; output_path: string | null; logs: string | null; progress?: number } | null> => {
      return invoke('conversion_get', { jobId });
    },
  },

  editor: {
    openSession: async (bookFileId: UUID): Promise<EpubEditSession> => {
      return invoke('epub_editor_open', { bookFileId });
    },
    listResources: async (sessionId: UUID): Promise<EpubResource[]> => {
      return invoke('epub_editor_list_resources', { sessionId });
    },
    readResource: async (sessionId: UUID, relativePath: string): Promise<string> => {
      return invoke('epub_editor_read_resource', { sessionId, relativePath });
    },
    saveResource: async (
      sessionId: UUID,
      relativePath: string,
      content: string
    ): Promise<void> => {
      return invoke('epub_editor_save_resource', { sessionId, relativePath, content });
    },
    readResourceDataUrl: async (sessionId: UUID, relativePath: string): Promise<string> => {
      const bytes = new Uint8Array(await invoke<ArrayBuffer>('epub_editor_read_binary', { sessionId, relativePath }));
      const extension = relativePath.split('.').pop()?.toLowerCase() ?? '';
      const mime = extension === 'svg' ? 'image/svg+xml' : `image/${extension === 'jpg' ? 'jpeg' : extension}`;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return `data:${mime};base64,${btoa(binary)}`;
    },
    validate: async (sessionId: UUID): Promise<EpubValidationIssue[]> => {
      return invoke('epub_editor_validate', { sessionId });
    },
    exportEpub: async (
      sessionId: UUID,
      targetPath: string,
      overwrite: boolean
    ): Promise<string> => {
      return invoke('epub_editor_export', { sessionId, targetPath, overwrite });
    },
    closeSession: async (sessionId: UUID): Promise<void> => {
      return invoke('epub_editor_close', { sessionId });
    },
  },

  cloudSync: {
    backupToFolder: async (folderPath: string): Promise<{ success: boolean; bytes_synced: number; message: string; timestamp: string }> => {
      return invoke('cloud_sync_backup_folder', { folderPath });
    },
    restoreFromFolder: async (filePath: string): Promise<{ success: boolean; bytes_synced: number; message: string; timestamp: string }> => {
      return invoke('cloud_sync_restore_folder', { filePath });
    },
    syncWebdav: async (input: { endpoint_url: string; username: string; password?: string }): Promise<{ success: boolean; bytes_synced: number; message: string; timestamp: string }> => {
      return invoke('cloud_sync_webdav', {
        endpointUrl: input.endpoint_url,
        username: input.username,
        password: input.password,
      });
    },
    syncReadingWebdav: (input: { endpointUrl: string; username: string; password?: string }): Promise<{ success: boolean; bytes_synced: number; message: string; timestamp: string }> =>
      invoke('cloud_sync_reading_webdav', input),
  },
};
