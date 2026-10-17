import React, { useEffect } from 'react';
import { useLibraryStore } from './stores/useLibraryStore';
import { BookGrid } from './features/library/BookGrid';
import { BookDetailModal } from './features/library/BookDetailModal';
import { SourcesModal } from './features/sources/SourcesModal';
import { EpubReader } from './features/reader/EpubReader';
import { OpdsCatalogModal } from './features/opds/OpdsCatalogModal';
import { ConversionModal } from './features/conversion/ConversionModal';
import { EpubStudioModal } from './features/epub-studio/EpubStudioModal';
import {
  BookOpen,
  HardDrive,
  Search,
  RefreshCw,
  Library,
  Globe,
} from 'lucide-react';

export const App: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    loadBooks,
    loadSources,
    sources,
    pollScanJob,
    activeScanJob,
    isOpdsOpen,
    setIsOpdsOpen,
    conversionTarget,
    closeConversion,
    studioTarget,
    closeStudio,
  } = useLibraryStore();

  useEffect(() => {
    loadBooks();
    loadSources();
  }, []);

  // Poll scan job every 1s if running
  useEffect(() => {
    if (!activeScanJob || activeScanJob.state === 'completed' || activeScanJob.state === 'failed' || activeScanJob.state === 'cancelled') {
      return;
    }
    const timer = setInterval(() => {
      pollScanJob();
    }, 1000);
    return () => clearInterval(timer);
  }, [activeScanJob?.state]);

  const hasOfflineSource = sources.some((s) => s.availability === 'offline');

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Top Navigation Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/70 px-6 backdrop-blur-md">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-400 text-white shadow-md shadow-emerald-950/40">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white flex items-center gap-2">
              <span>VT Book Library</span>
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-400 border border-emerald-500/20">
                v1.0-slice
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">Offline-first desktop ebook manager</p>
          </div>
        </div>

        {/* Global Search Bar */}
        <div className="relative w-80 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search books, authors, tags..."
            className="w-full rounded-xl bg-slate-800/90 pl-9 pr-4 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 border border-slate-700/80 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all shadow-inner"
          />
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsOpdsOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
            title="Browse Remote OPDS Catalogs"
          >
            <Globe className="h-3.5 w-3.5 text-emerald-400" />
            <span>OPDS Catalogs</span>
          </button>

          <button
            onClick={() => loadBooks()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
            title="Refresh Catalog"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>

          <button
            onClick={() => setActiveTab('sources')}
            className={`relative flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              hasOfflineSource
                ? 'bg-amber-950/40 text-amber-300 border-amber-800/60 hover:bg-amber-900/40'
                : 'bg-emerald-950/40 text-emerald-300 border-emerald-800/60 hover:bg-emerald-900/40'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>Sources ({sources.length})</span>
            {hasOfflineSource && (
              <span className="flex h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
            )}
          </button>
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-7xl mx-auto space-y-6">
          {/* Section Title & Filter Info */}
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Library className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                Book Catalog
              </h2>
            </div>
            {activeScanJob && activeScanJob.state === 'running' && (
              <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Scanning {activeScanJob.processed_files}/{activeScanJob.total_files} files...</span>
              </div>
            )}
          </div>

          {/* Book Catalog Grid */}
          <BookGrid />
        </div>
      </main>

      {/* Modals & Overlays */}
      <BookDetailModal />
      {activeTab === 'sources' && <SourcesModal />}
      {activeTab === 'reader' && <EpubReader />}
      {isOpdsOpen && <OpdsCatalogModal onClose={() => setIsOpdsOpen(false)} />}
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
    </div>
  );
};
