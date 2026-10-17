import { create } from 'zustand';
import type { BookFile, BookWithDetails, ImportJob, LibrarySource, UUID } from '../types';
import { tauriClient } from '../services/tauri-client';

interface LibraryState {
  // Navigation
  activeTab: 'library' | 'sources' | 'reader';
  setActiveTab: (tab: 'library' | 'sources' | 'reader') => void;

  // Search & Filter
  searchQuery: string;
  setSearchQuery: (query: string) => void;

  // Books
  books: BookWithDetails[];
  selectedBook: BookWithDetails | null;
  isLoadingBooks: boolean;
  loadBooks: () => Promise<void>;
  setSelectedBook: (book: BookWithDetails | null) => void;

  // Sources
  sources: LibrarySource[];
  isLoadingSources: boolean;
  loadSources: () => Promise<void>;

  // Scanning
  activeScanJob: ImportJob | null;
  startScan: (sourceId: UUID) => Promise<void>;
  pollScanJob: () => Promise<void>;

  // Active Reader
  activeReadingFile: BookFile | null;
  activeReadingBook: BookWithDetails | null;
  openReader: (book: BookWithDetails, file: BookFile) => void;
  closeReader: () => void;

  // Modals
  isOpdsOpen: boolean;
  setIsOpdsOpen: (open: boolean) => void;
  conversionTarget: { book: BookWithDetails; file: BookFile } | null;
  openConversion: (book: BookWithDetails, file: BookFile) => void;
  closeConversion: () => void;
  studioTarget: { book: BookWithDetails; file: BookFile } | null;
  openStudio: (book: BookWithDetails, file: BookFile) => void;
  closeStudio: () => void;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  activeTab: 'library',
  setActiveTab: (tab) => set({ activeTab: tab }),

  searchQuery: '',
  setSearchQuery: (query) => {
    set({ searchQuery: query });
    get().loadBooks();
  },

  books: [],
  selectedBook: null,
  isLoadingBooks: false,
  loadBooks: async () => {
    set({ isLoadingBooks: true });
    try {
      const search = get().searchQuery.trim() || undefined;
      const books = await tauriClient.library.listBooks(100, 0, search);
      set({ books, isLoadingBooks: false });
    } catch (err) {
      console.error('Failed to load books:', err);
      set({ isLoadingBooks: false });
    }
  },
  setSelectedBook: (book) => set({ selectedBook: book }),

  sources: [],
  isLoadingSources: false,
  loadSources: async () => {
    set({ isLoadingSources: true });
    try {
      const sources = await tauriClient.sources.list();
      set({ sources, isLoadingSources: false });
    } catch (err) {
      console.error('Failed to load sources:', err);
      set({ isLoadingSources: false });
    }
  },

  activeScanJob: null,
  startScan: async (sourceId: UUID) => {
    try {
      const job = await tauriClient.sources.startScan(sourceId);
      set({ activeScanJob: job });
    } catch (err) {
      console.error('Failed to start scan:', err);
    }
  },
  pollScanJob: async () => {
    const job = get().activeScanJob;
    if (!job || job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') {
      return;
    }
    try {
      const updated = await tauriClient.sources.getJob(job.id);
      if (updated) {
        set({ activeScanJob: updated });
        if (updated.state === 'completed') {
          // Refresh library and sources
          get().loadBooks();
          get().loadSources();
        }
      }
    } catch (err) {
      console.error('Failed to poll scan job:', err);
    }
  },

  activeReadingFile: null,
  activeReadingBook: null,
  openReader: (book, file) => {
    set({
      activeReadingBook: book,
      activeReadingFile: file,
      activeTab: 'reader',
    });
  },
  closeReader: () => {
    set({
      activeReadingBook: null,
      activeReadingFile: null,
      activeTab: 'library',
    });
  },

  isOpdsOpen: false,
  setIsOpdsOpen: (open) => set({ isOpdsOpen: open }),

  conversionTarget: null,
  openConversion: (book, file) => set({ conversionTarget: { book, file } }),
  closeConversion: () => set({ conversionTarget: null }),

  studioTarget: null,
  openStudio: (book, file) => set({ studioTarget: { book, file } }),
  closeStudio: () => set({ studioTarget: null }),
}));
