import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLibraryStore } from './stores/useLibraryStore';
import { useI18nStore } from './stores/useI18nStore';
import { tauriClient } from './services/tauri-client';
import { listen } from '@tauri-apps/api/event';
import { BookGrid } from './features/library/BookGrid';
import { CatalogFilters } from './features/library/CatalogFilters';
import { ContinueReading, ReadingPage } from './features/library/ReadingShelf';
import { ContentSearchModal } from './features/library/ContentSearchModal';
import { BookDetailModal } from './features/library/BookDetailModal';
import { SourcesModal } from './features/sources/SourcesModal';
import { GlobalScanProgressModal } from './features/sources/GlobalScanProgressModal';
import { SettingsModal } from './features/settings/SettingsModal';
import { EpubReader } from './features/reader/EpubReader';
import { IllustratedBookReader } from './features/reader/IllustratedBookReader';
import { AdvancedPdfReader } from './features/reader/AdvancedPdfReader';
import { TextBookReader } from './features/reader/TextBookReader';
import { OpdsCatalogModal } from './features/opds/OpdsCatalogModal';
import { ConversionModal } from './features/conversion/ConversionModal';
import { EpubStudioModal } from './features/epub-studio/EpubStudioModal';
import { LibraryStatsModal } from './features/library/LibraryStatsModal';
import { Sidebar } from './components/Sidebar';
import { Toaster } from './components/Toaster';
import { CollectionsPage, DuplicatesPage, FavoritesPage, TrashPage } from './features/library/ShelfPages';
import { ReadingStats } from './features/library/ReadingStats';
import { PAGE_FORMATS, DOCUMENT_FORMATS, TEXT_FORMATS, formatOfName, isReadable } from './services/formats';
import { useCoverGeneration } from './services/useCoverGeneration';
import { NotesPage } from './features/library/NotesPage';
import { ReaderTools, useReadingClock } from './features/reader/ReaderTools';
import { useFileDrop } from './services/useFileDrop';
import { useTr } from './services/use-tr';
import { ArrowLeft, ArrowRight, FileSearch, RefreshCw, Search, Sparkles } from 'lucide-react';

export const App: React.FC = () => {
  const [appVersion, setAppVersion] = useState('');
  const [externalOpenError, setExternalOpenError] = useState<string | null>(null);
  const [isContentSearchOpen, setIsContentSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const scrollPositions = useRef<Record<string, number>>({});
  const {
    activeTab,
    page,
    pastPages,
    futurePages,
    navigate,
    goBack,
    goForward,
    searchQuery,
    setSearchQuery,
    loadBooks,
    loadSources,
    pollScanJob,
    activeScanJob,
    cancelScan,
    scanError,
    clearScanError,
    conversionTarget,
    closeConversion,
    studioTarget,
    closeStudio,
    startScanAll,
    openReader,
    activeReadingFile,
    selectedBook,
  } = useLibraryStore();

  const { t } = useI18nStore();
  const tr = useTr();
  useCoverGeneration();
  const dropping = useFileDrop();
  useReadingClock();

  useEffect(() => {
    loadBooks();
    loadSources();
    tauriClient.app.getInfo().then((info) => setAppVersion(info.version)).catch(console.error);

    const openExternalFile = (filePath: string | null) => {
      if (filePath) {
        const fileName = filePath.split(/[\/\\]/).pop() || 'External Ebook';
        const ext = formatOfName(fileName);
        if (!isReadable(ext)) {
          setExternalOpenError(`Chưa hỗ trợ mở trực tiếp tệp .${ext}.`);
          return;
        }
        // Open reader directly with this file
        openReader(
          {
            book: {
              id: 'external-book',
              title: fileName,
              sort_title: fileName,
              description: 'Được mở trực tiếp từ Windows',
              language: null,
              publisher: null,
              published_at: null,
              series_id: null,
              series_index: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            authors: [{ id: 'author-external', name: 'Tệp cục bộ Windows', sort_name: null, created_at: '' }],
            files: [
              {
                id: 'external-file',
                book_id: 'external-book',
                source_id: 'external',
                relative_path: filePath,
                format: ext as any,
                size: 0,
                mtime: 0,
                hash: null,
                status: 'available',
                metadata_source: 'windows_cli',
                created_at: '',
                updated_at: '',
              },
            ],
            tags: ['Windows File'],
            cover: null,
            reading_status: 'unread',
          },
          {
            id: 'external-file',
            book_id: 'external-book',
            source_id: 'external',
            relative_path: filePath,
            format: ext as any,
            size: 0,
            mtime: 0,
            hash: null,
            status: 'available',
            metadata_source: 'windows_cli',
            created_at: '',
            updated_at: '',
          }
        );
      }
    };

    // Launched by double-clicking a book, now or while the app was already open.
    tauriClient.app.getCliFile().then(openExternalFile);
    const unlisten = listen<string>('open-file', (event) => openExternalFile(event.payload));
    return () => {
      unlisten.then((stop) => stop()).catch(console.warn);
    };
  }, []);

  // Poll scan job every 1s if running
  useEffect(() => {
    if (!activeScanJob || activeScanJob.state === 'completed' || activeScanJob.state === 'failed' || activeScanJob.state === 'cancelled') {
      return;
    }
    const timer = setInterval(() => {
      pollScanJob();
    }, 500);
    return () => clearInterval(timer);
  }, [activeScanJob?.state]);

  // App-wide shortcuts. The readers and the EPUB studio own the keyboard while open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = useLibraryStore.getState();
      if (state.activeTab === 'reader' || state.studioTarget) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        state.navigate('library');
        setTimeout(() => searchRef.current?.focus(), 0);
      } else if (mod && event.key === ',') {
        event.preventDefault();
        state.navigate('settings');
      } else if (event.key === 'F5') {
        event.preventDefault();
        void state.loadBooks();
        void state.loadSources();
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        state.goBack();
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        state.goForward();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Each page remembers where it was scrolled to.
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = scrollPositions.current[page] ?? 0;
  }, [page]);

  const isScanning = activeScanJob?.state === 'running';
  const navButton = 'rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-30 cursor-pointer disabled:cursor-default';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-950 font-sans text-slate-100">
      <Sidebar version={appVersion} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-900/70 px-3">
          <button onClick={goBack} disabled={pastPages.length === 0} className={navButton} title={`${t('navBack')} (Alt+←)`} aria-label={t('navBack')}>
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button onClick={goForward} disabled={futurePages.length === 0} className={navButton} title={`${t('navForward')} (Alt+→)`} aria-label={t('navForward')}>
            <ArrowRight className="h-4 w-4" />
          </button>

          <div className="relative min-w-0 max-w-xl flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                navigate('library');
              }}
              placeholder={`${t('searchPlaceholder')} (Ctrl+K)`}
              className="w-full rounded-xl border border-slate-700 bg-slate-800 py-1.5 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>
          <button
            onClick={() => setIsContentSearchOpen(true)}
            className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            title={t('searchInContent')}
          >
            <FileSearch className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden md:inline">{t('searchInContent')}</span>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {isScanning && (
              <div className="flex items-center gap-2 whitespace-nowrap text-xs font-medium text-emerald-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>{activeScanJob.processed_files}/{activeScanJob.total_files}</span>
                <button onClick={cancelScan} className="cursor-pointer rounded border border-slate-600 px-2 py-0.5 text-slate-300 hover:bg-slate-700">{t('cancel')}</button>
              </div>
            )}
            <button
              onClick={() => { void loadBooks(); void loadSources(); }}
              className={navButton}
              title={`${t('reloadList')} (F5)`}
              aria-label={t('reloadList')}
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => startScanAll()}
              className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-md hover:bg-emerald-500"
              title={t('scanNewBooks')}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t('scanBooks')}</span>
            </button>
          </div>
        </header>

        {externalOpenError && (
          <div role="alert" className="flex items-center justify-between border-b border-amber-700 bg-amber-950/80 px-6 py-2 text-xs text-amber-100">
            <span>{externalOpenError}</span>
            <button onClick={() => setExternalOpenError(null)} className="ml-4 rounded px-2 py-1 hover:bg-amber-900">{t('close')}</button>
          </div>
        )}
        {(scanError || activeScanJob?.state === 'failed') && (
          <div role="alert" className="flex items-center justify-between border-b border-amber-700 bg-amber-950/80 px-6 py-2 text-xs text-amber-100">
            <span>{scanError ?? 'Lần quét gần nhất thất bại. Hãy kiểm tra nguồn sách rồi quét lại.'}</span>
            {scanError && <button onClick={clearScanError} className="ml-4 rounded px-2 py-1 hover:bg-amber-900">{t('close')}</button>}
          </div>
        )}

        <main
          ref={mainRef}
          onScroll={(e) => { scrollPositions.current[page] = e.currentTarget.scrollTop; }}
          className="flex-1 overflow-y-auto px-4 py-4 lg:px-6"
        >
          <div className="mx-auto max-w-7xl space-y-4">
            {page === 'library' && (
              <>
                <CatalogFilters />
                <ContinueReading />
                <BookGrid />
              </>
            )}
            {page === 'reading' && <ReadingPage />}
            {page === 'favorites' && <FavoritesPage />}
            {page === 'collections' && <CollectionsPage />}
            {page === 'notes' && <NotesPage />}
            {page === 'trash' && <TrashPage />}
            {page === 'duplicates' && <DuplicatesPage />}
            {page === 'sources' && <SourcesModal />}
            {page === 'opds' && <OpdsCatalogModal />}
            {page === 'stats' && (
              <>
                <LibraryStatsModal />
                <ReadingStats />
              </>
            )}
            {page === 'settings' && <SettingsModal />}
          </div>
        </main>
      </div>

      {/* Dialogs and full-screen overlays */}
      <ContentSearchModal open={isContentSearchOpen} initialQuery={searchQuery} onClose={() => setIsContentSearchOpen(false)} />
      {selectedBook && activeTab !== 'reader' && <BookDetailModal key={selectedBook.book.id} />}
      {activeTab === 'reader' && (
        activeReadingFile?.format.toLowerCase() === 'pdf' ? (
          <AdvancedPdfReader />
        ) : activeReadingFile?.format.toLowerCase() === 'epub' ? (
          <EpubReader />
        ) : TEXT_FORMATS.includes(activeReadingFile?.format.toLowerCase() ?? '') ? (
          <TextBookReader />
        ) : [...PAGE_FORMATS, ...DOCUMENT_FORMATS].includes(activeReadingFile?.format.toLowerCase() ?? '') ? (
          <IllustratedBookReader key={activeReadingFile?.id} />
        ) : (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950 text-slate-100">
            <div className="max-w-md rounded-xl border border-slate-700 bg-slate-900 p-6 text-center">
              <p className="text-sm font-semibold">Chưa hỗ trợ đọc trực tiếp định dạng {activeReadingFile?.format.toUpperCase()}.</p>
              <p className="mt-2 text-xs text-slate-400">Hãy chuyển đổi tệp sang EPUB hoặc PDF trước khi đọc.</p>
              <button onClick={useLibraryStore.getState().closeReader} className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-sm">Đóng</button>
            </div>
          </div>
        )
      )}
      {activeTab === 'reader' && <ReaderTools />}
      {dropping && (
        <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center border-4 border-dashed border-emerald-500 bg-slate-950/70 text-sm font-semibold text-slate-100">
          {tr('Thả để chép sách vào thư viện', 'Drop to copy books into the library')}
        </div>
      )}
      <GlobalScanProgressModal />
      {conversionTarget && (
        <ConversionModal
          book={conversionTarget.book}
          file={conversionTarget.file}
          onClose={closeConversion}
        />
      )}
      {studioTarget && (
        <EpubStudioModal
          book={studioTarget.book}
          file={studioTarget.file}
          onClose={closeStudio}
        />
      )}
      <Toaster />
    </div>
  );
};
