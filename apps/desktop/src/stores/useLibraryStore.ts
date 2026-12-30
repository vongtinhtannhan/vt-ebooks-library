import { create } from 'zustand';
import type { BookFile, BookWithDetails, ImportJob, LibrarySource, UUID } from '../types';
import { tauriClient } from '../services/tauri-client';
import type { ContentDestination } from '../services/content-index';

export type BookFormatFilter = string;
export type ReadingStatusFilter = 'all' | 'unread' | 'reading' | 'completed';
export type SortOption = 'title-asc' | 'title-desc' | 'author-asc' | 'newest' | 'oldest' | 'rating' | 'series';
export type PageId = 'library' | 'reading' | 'favorites' | 'collections' | 'notes' | 'trash' | 'duplicates' | 'sources' | 'opds' | 'stats' | 'settings';
export type ViewMode = 'grid' | 'list';

const PREFS_KEY = 'vt_catalog_prefs';
type CatalogPrefs = { sortBy?: SortOption; formatFilter?: BookFormatFilter; statusFilter?: ReadingStatusFilter; viewMode?: ViewMode };
const loadPrefs = (): CatalogPrefs => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') ?? {}; } catch { return {}; }
};
const savePrefs = (patch: CatalogPrefs) => {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...patch })); } catch { /* private mode */ }
};
export interface CatalogCredentials { username: string; password?: string }

export interface GlobalScanState {
  isScanning: boolean;
  totalSources: number;
  currentSourceIndex: number;
  currentSourceName: string;
  processedFiles: number;
  totalFiles: number;
  message: string;
  finished: boolean;
}

interface LibraryState {
  // Navigation
  activeTab: 'library' | 'reader';
  page: PageId;
  pastPages: PageId[];
  futurePages: PageId[];
  navigate: (page: PageId) => void;
  goBack: () => void;
  goForward: () => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;

  // Search & Filters
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  formatFilter: BookFormatFilter;
  setFormatFilter: (fmt: BookFormatFilter) => void;
  statusFilter: ReadingStatusFilter;
  setStatusFilter: (status: ReadingStatusFilter) => void;
  sortBy: SortOption;
  setSortBy: (sort: SortOption) => void;

  tagFilter: string;
  setTagFilter: (tag: string) => void;

  // Books
  books: BookWithDetails[];
  hasMoreBooks: boolean;
  booksLoadError: 'initial' | 'more' | null;
  loadMoreBooks: () => Promise<void>;
  selectedBook: BookWithDetails | null;
  isLoadingBooks: boolean;
  loadBooks: () => Promise<void>;
  refreshBooksSilently: () => Promise<void>;
  setSelectedBook: (book: BookWithDetails | null) => void;

  // Sources
  sources: LibrarySource[];
  isLoadingSources: boolean;
  loadSources: () => Promise<void>;

  // Session-only OPDS credentials are kept outside the modal so closing it does not discard them.
  catalogCredentials: Record<string, CatalogCredentials>;
  setCatalogCredentials: (catalogId: UUID, credentials: CatalogCredentials | null) => void;

  // Scanning single source
  activeScanJob: ImportJob | null;
  startScan: (sourceId: UUID) => Promise<void>;
  cancelScan: () => Promise<void>;
  scanError: string | null;
  clearScanError: () => void;
  pollScanJob: () => Promise<void>;

  // Global "Scan All Sources" with full progress
  globalScan: GlobalScanState;
  activeGlobalScanJobId: UUID | null;
  startScanAll: () => Promise<void>;
  closeGlobalScan: () => void;

  // Active Reader
  activeReadingFile: BookFile | null;
  activeReadingBook: BookWithDetails | null;
  readingDestination: ContentDestination | null;
  openReader: (book: BookWithDetails, file: BookFile, destination?: ContentDestination) => void;
  closeReader: () => void;

  // Modals
  conversionTarget: { book: BookWithDetails; file: BookFile } | null;
  openConversion: (book: BookWithDetails, file: BookFile) => void;
  closeConversion: () => void;
  studioTarget: { book: BookWithDetails; file: BookFile } | null;
  openStudio: (book: BookWithDetails, file: BookFile) => void;
  closeStudio: () => void;
}

let activeGlobalScanRun = 0;
let isSilentBooksRefreshRunning = false;
let shouldRepeatSilentBooksRefresh = false;
let scanPollFailures = 0;
const BOOKS_PAGE_SIZE = 200;

const getBooksQueryKey = (state: Pick<LibraryState, 'searchQuery' | 'sortBy' | 'formatFilter' | 'statusFilter' | 'tagFilter'>) =>
  JSON.stringify([state.searchQuery.trim(), state.sortBy, state.formatFilter, state.statusFilter, state.tagFilter]);
const extraFilters = (tag: string) => (tag ? { tag } : {});

export const useLibraryStore = create<LibraryState>((set, get) => ({
  activeTab: 'library',
  page: 'library',
  pastPages: [],
  futurePages: [],
  navigate: (page) => set((state) => state.page === page
    ? {}
    : { page, pastPages: [...state.pastPages, state.page].slice(-30), futurePages: [] }),
  goBack: () => set((state) => state.pastPages.length === 0 ? {} : {
    page: state.pastPages[state.pastPages.length - 1],
    pastPages: state.pastPages.slice(0, -1),
    futurePages: [state.page, ...state.futurePages],
  }),
  goForward: () => set((state) => state.futurePages.length === 0 ? {} : {
    page: state.futurePages[0],
    pastPages: [...state.pastPages, state.page],
    futurePages: state.futurePages.slice(1),
  }),
  viewMode: loadPrefs().viewMode ?? 'grid',
  setViewMode: (viewMode) => {
    set({ viewMode });
    savePrefs({ viewMode });
  },

  searchQuery: '',
  setSearchQuery: (query) => {
    set({ searchQuery: query });
    get().loadBooks();
  },

  formatFilter: loadPrefs().formatFilter ?? 'all',
  setFormatFilter: (fmt) => {
    set({ formatFilter: fmt });
    savePrefs({ formatFilter: fmt });
    get().loadBooks();
  },

  statusFilter: loadPrefs().statusFilter ?? 'all',
  setStatusFilter: (status) => {
    set({ statusFilter: status });
    savePrefs({ statusFilter: status });
    get().loadBooks();
  },

  sortBy: loadPrefs().sortBy ?? 'newest',
  setSortBy: (sort) => {
    set({ sortBy: sort });
    savePrefs({ sortBy: sort });
    get().loadBooks();
  },

  tagFilter: '',
  setTagFilter: (tagFilter) => {
    set({ tagFilter });
    get().loadBooks();
  },

  books: [],
  hasMoreBooks: false,
  booksLoadError: null,
  selectedBook: null,
  isLoadingBooks: false,
  loadBooks: async () => {
    const request = get();
    const queryKey = getBooksQueryKey(request);
    set({ isLoadingBooks: true, booksLoadError: null });
    try {
      const search = request.searchQuery.trim() || undefined;
      const books = await tauriClient.library.listBooks(
        BOOKS_PAGE_SIZE,
        0,
        search,
        request.sortBy,
        request.formatFilter,
        request.statusFilter,
        extraFilters(request.tagFilter),
      );
      if (getBooksQueryKey(get()) !== queryKey) return;
      set({ books, hasMoreBooks: books.length === BOOKS_PAGE_SIZE, isLoadingBooks: false, booksLoadError: null });
    } catch (err) {
      console.error('Failed to load books:', err);
      if (getBooksQueryKey(get()) === queryKey) {
        set({ hasMoreBooks: false, isLoadingBooks: false, booksLoadError: 'initial' });
      }
    }
  },
  refreshBooksSilently: async () => {
    if (isSilentBooksRefreshRunning) {
      shouldRepeatSilentBooksRefresh = true;
      return;
    }

    isSilentBooksRefreshRunning = true;
    try {
      do {
        shouldRepeatSilentBooksRefresh = false;
        const state = get();
        const queryKey = getBooksQueryKey(state);
        const desiredCount = Math.max(BOOKS_PAGE_SIZE, state.books.length);

        try {
          const books: BookWithDetails[] = [];
          let hasMore = false;

          while (books.length < desiredCount) {
            const pageLimit = Math.min(BOOKS_PAGE_SIZE, desiredCount - books.length);
            const page = await tauriClient.library.listBooks(
              pageLimit,
              books.length,
              state.searchQuery.trim() || undefined,
              state.sortBy,
              state.formatFilter,
              state.statusFilter,
              extraFilters(state.tagFilter),
            );
            books.push(...page);

            if (getBooksQueryKey(get()) !== queryKey) break;
            if (page.length < pageLimit) {
              hasMore = false;
              break;
            }
            hasMore = true;
          }

          let latest = get();
          if (getBooksQueryKey(latest) !== queryKey) continue;

          // Keep the pages already loaded if the user reached another page during refresh.
          if (latest.books.length > books.length) {
            shouldRepeatSilentBooksRefresh = true;
            continue;
          }

          // A short probe distinguishes an exactly full catalog from another page.
          if (hasMore && books.length >= desiredCount) {
            const nextPage = await tauriClient.library.listBooks(
              1,
              books.length,
              state.searchQuery.trim() || undefined,
              state.sortBy,
              state.formatFilter,
              state.statusFilter,
              extraFilters(state.tagFilter),
            );
            hasMore = nextPage.length > 0;
          }

          latest = get();
          if (getBooksQueryKey(latest) !== queryKey) continue;

          const selectedBook = latest.selectedBook
            ? books.find((item) => item.book.id === latest.selectedBook?.book.id) ?? latest.selectedBook
            : null;
          set({ books, hasMoreBooks: hasMore, selectedBook });
        } catch (err) {
          console.warn('Could not refresh books during scan:', err);
        }
      } while (shouldRepeatSilentBooksRefresh);
    } finally {
      isSilentBooksRefreshRunning = false;
    }
  },
  loadMoreBooks: async () => {
    const state = get();
    if (state.isLoadingBooks || !state.hasMoreBooks) return;
    const queryKey = getBooksQueryKey(state);
    const offset = state.books.length;
    set({ isLoadingBooks: true, booksLoadError: null });
    try {
      const books = await tauriClient.library.listBooks(
        BOOKS_PAGE_SIZE,
        offset,
        state.searchQuery.trim() || undefined,
        state.sortBy,
        state.formatFilter,
        state.statusFilter,
        extraFilters(state.tagFilter),
      );
      if (getBooksQueryKey(get()) !== queryKey) return;
      set((current) => ({
        books: current.books.length === offset ? [...current.books, ...books] : current.books,
        hasMoreBooks: books.length === BOOKS_PAGE_SIZE,
        isLoadingBooks: false,
        booksLoadError: null,
      }));
    } catch (err) {
      console.error('Failed to load more books:', err);
      if (getBooksQueryKey(get()) === queryKey) {
        set({ isLoadingBooks: false, booksLoadError: 'more' });
      }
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

  catalogCredentials: {},
  setCatalogCredentials: (catalogId, credentials) => set((state) => {
    const next = { ...state.catalogCredentials };
    if (credentials) next[catalogId] = credentials;
    else delete next[catalogId];
    return { catalogCredentials: next };
  }),

  activeScanJob: null,
  scanError: null,
  clearScanError: () => set({ scanError: null }),
  startScan: async (sourceId: UUID) => {
    const running = get().activeScanJob;
    if (get().globalScan.isScanning || running?.state === 'running' || running?.state === 'queued') {
      set({ scanError: 'Đang có tác vụ quét khác. Hãy đợi hoàn tất hoặc hủy trước.' });
      return;
    }
    try {
      set({ scanError: null });
      const job = await tauriClient.sources.startScan(sourceId);
      set({ activeScanJob: job });
      get().navigate('library');
    } catch (err: any) {
      console.error('Failed to start scan:', err);
      set({ scanError: `Không bắt đầu quét được: ${err?.message || err}` });
    }
  },
  cancelScan: async () => {
    const job = get().activeScanJob;
    if (!job) return;
    try {
      await tauriClient.sources.cancelScan(job.id);
    } catch (err: any) {
      set({ scanError: `Không hủy được tác vụ quét: ${err?.message || err}` });
    }
  },
  pollScanJob: async () => {
    const job = get().activeScanJob;
    if (!job || job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') {
      return;
    }
    try {
      const updated = await tauriClient.sources.getJob(job.id);
      scanPollFailures = 0;
      if (!updated) {
        set({ activeScanJob: { ...job, state: 'failed', error_count: job.error_count + 1 } });
        return;
      }
      set({ activeScanJob: updated });
      if (updated.processed_files > job.processed_files) {
        void get().refreshBooksSilently();
      }
      if (updated.state === 'completed' || updated.state === 'failed' || updated.state === 'cancelled') {
        get().loadBooks();
        get().loadSources();
      }
    } catch (err) {
      console.error('Failed to poll scan job:', err);
      scanPollFailures += 1;
      if (scanPollFailures >= 5) {
        scanPollFailures = 0;
        void tauriClient.sources.cancelScan(job.id).catch(console.warn);
        set({ activeScanJob: { ...job, state: 'failed', error_count: job.error_count + 1 } });
      }
    }
  },

  // Global multi-source scan with progress
  globalScan: {
    isScanning: false,
    totalSources: 0,
    currentSourceIndex: 0,
    currentSourceName: '',
    processedFiles: 0,
    totalFiles: 0,
    message: '',
    finished: false,
  },
  activeGlobalScanJobId: null,
  startScanAll: async () => {
    if (get().globalScan.isScanning) return;
    const runId = ++activeGlobalScanRun;
    const sources = get().sources;
    if (!sources || sources.length === 0) {
      alert('Chưa có nguồn sách nào được cấu hình. Vui lòng thêm thư mục nguồn trước.');
      get().navigate('sources');
      return;
    }

    set({
      globalScan: {
        isScanning: true,
        totalSources: sources.length,
        currentSourceIndex: 0,
        currentSourceName: sources[0].name,
        processedFiles: 0,
        totalFiles: 0,
        message: `Bắt đầu quét ${sources.length} nguồn...`,
        finished: false,
      },
    });

    let totalProcessed = 0;
    let totalFound = 0;
    let jobsWithIssues = 0;

    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      set((state) => ({
        globalScan: {
          ...state.globalScan,
          currentSourceIndex: i + 1,
          currentSourceName: src.name,
          message: `Đang quét nguồn ${i + 1}/${sources.length}: ${src.name}...`,
        },
      }));

      try {
        const job = await tauriClient.sources.startScan(src.id);
        if (runId !== activeGlobalScanRun) {
          void tauriClient.sources.cancelScan(job.id).catch(console.warn);
          return;
        }
        set({ activeGlobalScanJobId: job.id });
        let lastPublishedProgress = job.processed_files;
        let consecutivePollErrors = 0;
        // Wait for job completion
        let done = false;
        while (!done && runId === activeGlobalScanRun) {
          await new Promise((r) => setTimeout(r, 600));
          let updated: ImportJob | null;
          try {
            updated = await tauriClient.sources.getJob(job.id);
          } catch (err) {
            console.warn(`Could not poll scan job ${job.id}; retrying:`, err);
            consecutivePollErrors += 1;
            if (consecutivePollErrors >= 5) {
              jobsWithIssues += 1;
              void tauriClient.sources.cancelScan(job.id).catch(console.warn);
              done = true;
              set((state) => ({
                activeGlobalScanJobId: null,
                globalScan: { ...state.globalScan, message: `Không thể theo dõi tác vụ quét nguồn ${src.name}; đã yêu cầu hủy tác vụ.` },
              }));
            }
            continue;
          }
          consecutivePollErrors = 0;
          if (updated) {
            if (updated.processed_files > lastPublishedProgress) {
              lastPublishedProgress = updated.processed_files;
              void get().refreshBooksSilently();
            }
            set((state) => ({
              globalScan: {
                ...state.globalScan,
                processedFiles: totalProcessed + updated.processed_files,
                totalFiles: totalFound + Math.max(updated.total_files, updated.processed_files),
                message: `Nguồn ${src.name}: ${updated.processed_files}/${updated.total_files} tệp (${updated.current_path ? updated.current_path.split('\\').pop() : ''})`,
              },
            }));

            if (updated.state === 'completed' || updated.state === 'failed' || updated.state === 'cancelled') {
              if (updated.state !== 'completed' || updated.error_count > 0) jobsWithIssues += 1;
              totalProcessed += updated.processed_files;
              totalFound += Math.max(updated.total_files, updated.processed_files);
              done = true;
              set({ activeGlobalScanJobId: null });
            }
          } else {
            jobsWithIssues += 1;
            done = true;
            set((state) => ({
              activeGlobalScanJobId: null,
              globalScan: { ...state.globalScan, message: `Không tìm thấy tác vụ quét nguồn ${src.name}.` },
            }));
          }
        }
      } catch (err) {
        jobsWithIssues += 1;
        console.error(`Failed to scan source ${src.name}:`, err);
      }
      if (runId !== activeGlobalScanRun) return;
    }

    // Refresh books and sources
    await get().loadBooks();
    await get().loadSources();

    set((state) => ({
      globalScan: {
        ...state.globalScan,
        isScanning: false,
        finished: true,
        message: jobsWithIssues > 0
          ? `Quét kết thúc với ${jobsWithIssues} tác vụ có lỗi; đã xử lý ${totalProcessed} tệp sách từ ${sources.length} nguồn.`
          : `Quét hoàn tất! Đã xử lý ${totalProcessed} tệp sách từ ${sources.length} nguồn.`,
      },
    }));
  },
  closeGlobalScan: () => {
    const jobId = get().activeGlobalScanJobId;
    if (jobId) void tauriClient.sources.cancelScan(jobId).catch((err) => console.warn('Could not cancel scan job:', err));
    activeGlobalScanRun += 1;
    set((state) => ({
      activeGlobalScanJobId: null,
      globalScan: {
        ...state.globalScan,
        isScanning: false,
        finished: false,
      },
    }));
  },

  activeReadingFile: null,
  activeReadingBook: null,
  readingDestination: null,
  openReader: (book, file, destination) => {
    set({
      activeReadingBook: book,
      activeReadingFile: file,
      readingDestination: destination ?? null,
      activeTab: 'reader',
    });
  },
  closeReader: () => {
    const { activeReadingBook } = get();
    set({
      activeReadingBook: null,
      activeReadingFile: null,
      readingDestination: null,
      activeTab: 'library',
    });
    if (activeReadingBook) void get().loadBooks();
  },

  conversionTarget: null,
  openConversion: (book, file) => set({ conversionTarget: { book, file } }),
  closeConversion: () => set({ conversionTarget: null }),

  studioTarget: null,
  openStudio: (book, file) => set({ studioTarget: { book, file } }),
  closeStudio: () => set({ studioTarget: null }),
}));
