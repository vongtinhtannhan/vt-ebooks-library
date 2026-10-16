import { invoke } from '@tauri-apps/api/core';
import type {
  Annotation,
  BookWithDetails,
  ImportJob,
  LibrarySource,
  ReadingProgress,
  ReaderLocation,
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
};
