import { invoke } from '@tauri-apps/api/core';
import type {
  Annotation,
  BookWithDetails,
  CalibreInfo,
  EpubEditSession,
  EpubResource,
  EpubValidationIssue,
  ImportJob,
  LibrarySource,
  OpdsFeed,
  ReadingProgress,
  ReaderLocation,
  RemoteCatalog,
  UUID,
} from '../types';

export const tauriClient = {
  app: {
    getInfo: async () => {
      return invoke<{ name: string; version: string; os: string }>('app_get_info');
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
      return invoke('source_check', { sourceId });
    },
    update: async (
      sourceId: UUID,
      patch: { name?: string; mode?: 'reference' | 'managed'; scan_policy?: string }
    ): Promise<LibrarySource> => {
      return invoke('source_update', { sourceId, patch });
    },
    remove: async (sourceId: UUID, keepCatalog: boolean): Promise<void> => {
      return invoke('source_remove', { sourceId, keepCatalog });
    },
    startScan: async (sourceId: UUID): Promise<ImportJob> => {
      return invoke('scan_start', { sourceId });
    },
    getJob: async (jobId: UUID): Promise<ImportJob | null> => {
      return invoke('job_get', { jobId });
    },
  },

  library: {
    listBooks: async (
      limit = 50,
      offset = 0,
      search?: string
    ): Promise<BookWithDetails[]> => {
      return invoke('library_list_books', { limit, offset, search });
    },
    getBook: async (bookId: UUID): Promise<BookWithDetails | null> => {
      return invoke('library_get_book', { bookId });
    },
    updateBook: async (
      bookId: UUID,
      patch: {
        title?: string;
        sort_title?: string;
        description?: string;
        language?: string;
        publisher?: string;
        published_at?: string;
        authors?: string[];
        tags?: string[];
      }
    ): Promise<BookWithDetails> => {
      return invoke('library_update_book', { bookId, patch });
    },
  },

  reader: {
    prepare: async (
      bookFileId: UUID
    ): Promise<{ file: any; absolute_path: string }> => {
      return invoke('reader_prepare', { bookFileId });
    },
    readFileBinary: async (bookFileId: UUID): Promise<number[]> => {
      return invoke('reader_read_file_binary', { bookFileId });
    },
    readCover: async (coverPath: string): Promise<number[]> => {
      return invoke('reader_read_cover', { coverPath });
    },
    getProgress: async (bookFileId: UUID): Promise<ReadingProgress | null> => {
      return invoke('reader_get_progress', { bookFileId });
    },
    saveProgress: async (input: {
      book_file_id: UUID;
      location: ReaderLocation;
      percent: number;
    }): Promise<ReadingProgress> => {
      return invoke('reader_save_progress', { input });
    },
    listAnnotations: async (bookFileId: UUID): Promise<Annotation[]> => {
      return invoke('reader_list_annotations', { bookFileId });
    },
    upsertAnnotation: async (input: {
      id?: UUID;
      book_file_id: UUID;
      location: ReaderLocation;
      quote?: string;
      note?: string;
      color?: string;
    }): Promise<Annotation> => {
      return invoke('reader_upsert_annotation', { input });
    },
  },

  opds: {
    listCatalogs: async (): Promise<RemoteCatalog[]> => {
      return invoke('catalog_list');
    },
    addCatalog: async (input: { title: string; base_url: string }): Promise<RemoteCatalog> => {
      return invoke('catalog_add', { input });
    },
    fetchFeed: async (url: string): Promise<OpdsFeed> => {
      return invoke('catalog_fetch', { url });
    },
    removeCatalog: async (catalogId: UUID): Promise<void> => {
      return invoke('catalog_remove', { catalogId });
    },
    startDownload: async (input: {
      url: string;
      filename: string;
      destination_source_id: UUID;
    }): Promise<string> => {
      return invoke('download_start', {
        url: input.url,
        filename: input.filename,
        destinationSourceId: input.destination_source_id,
      });
    },
  },

  conversion: {
    detect: async (): Promise<CalibreInfo> => {
      return invoke('conversion_detect');
    },
    startConversion: async (sourceFileId: UUID, targetFormat: string): Promise<string> => {
      return invoke('conversion_start', { sourceFileId, targetFormat });
    },
  },

  editor: {
    openSession: async (bookFileId: UUID): Promise<EpubEditSession> => {
      return invoke('epub_editor_open', { bookFileId });
    },
    listResources: async (workingDir: string): Promise<EpubResource[]> => {
      return invoke('epub_editor_list_resources', { workingDir });
    },
    readResource: async (workingDir: string, relativePath: string): Promise<string> => {
      return invoke('epub_editor_read_resource', { workingDir, relativePath });
    },
    saveResource: async (
      workingDir: string,
      relativePath: string,
      content: string
    ): Promise<void> => {
      return invoke('epub_editor_save_resource', { workingDir, relativePath, content });
    },
    validate: async (workingDir: string): Promise<EpubValidationIssue[]> => {
      return invoke('epub_editor_validate', { workingDir });
    },
    exportEpub: async (
      sessionId: UUID,
      workingDir: string,
      targetPath: string,
      overwrite: boolean
    ): Promise<string> => {
      return invoke('epub_editor_export', { sessionId, workingDir, targetPath, overwrite });
    },
    closeSession: async (sessionId: UUID): Promise<void> => {
      return invoke('epub_editor_close', { sessionId });
    },
  },
};
