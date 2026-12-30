import React, { useEffect, useMemo, useRef } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';
import { BookCard } from './BookCard';
import { BulkBar } from './BulkBar';
import { FolderPlus, BookOpen, SearchX, ArrowUp } from 'lucide-react';

function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
  const cards = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-card]')];
  const index = cards.indexOf(event.target as HTMLElement);
  if (index < 0) return;
  // Columns in the first row, so up and down move one row.
  const columns = cards.filter((card) => card.getBoundingClientRect().top === cards[0].getBoundingClientRect().top).length;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
  if (!step || event.altKey || !cards[index + step]) return;
  event.preventDefault();
  cards[index + step].focus();
}

export const BookGrid: React.FC = () => {
  const loadMoreSentinel = useRef<HTMLDivElement>(null);
  const {
    activeTab,
    books,
    hasMoreBooks,
    booksLoadError,
    loadMoreBooks,
    isLoadingBooks,
    navigate,
    viewMode,
    searchQuery,
    formatFilter,
    statusFilter,
    sortBy,
    setFormatFilter,
    setStatusFilter,
  } = useLibraryStore();
  const { t } = useI18nStore();
  const hasActiveCatalogFilters = formatFilter !== 'all' || statusFilter !== 'all' || searchQuery.trim().length > 0;

  useEffect(() => {
    const sentinel = loadMoreSentinel.current;
    if (!sentinel || !hasMoreBooks || isLoadingBooks || booksLoadError) return;

    // The app scrolls inside <main>, so observe the sentinel against that scrollport.
    const scrollRoot = sentinel.closest('main');

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreBooks();
      },
      { root: scrollRoot, rootMargin: '700px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreBooks, isLoadingBooks, booksLoadError, loadMoreBooks]);

  // Filter & Sort Logic
  const filteredAndSortedBooks = useMemo(() => {
    let result = [...books];

    // 1. Format Filter
    if (formatFilter !== 'all') {
      result = result.filter((b) =>
        b.files.some((f) => f.format.toLowerCase() === formatFilter.toLowerCase())
      );
    }

    // 2. Status Filter
    // In our domain model, reading progress is on files. If we don't have progress yet, it's 'unread'.
    // We can infer or check progress.
    if (statusFilter === 'unread') {
      result = result.filter((book) => book.reading_status === 'unread');
    } else if (statusFilter === 'reading') {
      result = result.filter((book) => book.reading_status === 'reading');
    } else if (statusFilter === 'completed') {
      result = result.filter((book) => book.reading_status === 'completed');
    }

    // 3. Sorting
    result.sort((a, b) => {
      if (sortBy === 'title-asc') {
        return (a.book.sort_title || a.book.title).localeCompare(b.book.sort_title || b.book.title, 'vi');
      }
      if (sortBy === 'title-desc') {
        return (b.book.sort_title || b.book.title).localeCompare(a.book.sort_title || a.book.title, 'vi');
      }
      if (sortBy === 'author-asc') {
        const authorA = a.authors[0]?.name || '';
        const authorB = b.authors[0]?.name || '';
        return authorA.localeCompare(authorB, 'vi');
      }
      if (sortBy === 'oldest') {
        return new Date(a.book.created_at).getTime() - new Date(b.book.created_at).getTime();
      }
      // 'newest' default
      return new Date(b.book.created_at).getTime() - new Date(a.book.created_at).getTime();
    });

    return result;
  }, [books, formatFilter, statusFilter, sortBy]);

  if (isLoadingBooks && books.length === 0 && !hasActiveCatalogFilters) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-slate-400">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-sm">Đang tải danh mục sách...</p>
      </div>
    );
  }

  if (booksLoadError === 'initial' && books.length === 0 && !hasActiveCatalogFilters) {
    return (
      <div role="alert" className="mx-auto mt-12 max-w-lg rounded-xl border border-red-800 bg-red-950/40 p-6 text-center">
        <p className="text-sm text-red-200">{t('booksLoadError')}</p>
        <button onClick={() => void useLibraryStore.getState().loadBooks()} className="mt-4 rounded-lg bg-slate-700 px-4 py-2 text-xs text-slate-50 hover:bg-slate-600">
          {t('retry')}
        </button>
      </div>
    );
  }

  if (books.length === 0 && !hasActiveCatalogFilters) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-dashed border-slate-700 bg-slate-800/20 max-w-lg mx-auto mt-12">
        <div className="w-16 h-16 rounded-full bg-emerald-950/60 border border-emerald-800/40 flex items-center justify-center text-emerald-400 mb-4">
          <BookOpen className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-semibold text-slate-200">{t('emptyLibrary')}</h3>
        <p className="text-sm text-slate-400 mt-1 mb-6 max-w-sm">
          {t('emptyLibraryDesc')}
        </p>
        <button
          onClick={() => navigate('sources')}
          className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition-all shadow-lg shadow-emerald-950/30 cursor-pointer"
        >
          <FolderPlus className="w-4 h-4" />
          <span>{t('manageSourcesAndScan')}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Counter bar */}
      <div className="flex items-center justify-between text-xs text-slate-400 px-1">
        <div>
          <span>{t('showingBooks')} </span>
          <span className="font-semibold text-emerald-400">{filteredAndSortedBooks.length}</span>
          <span> {t('booksCount')}</span>
          <span className="ml-1 text-slate-500">({books.length} {t('booksLoaded')})</span>
          {hasMoreBooks && <span className="ml-2 text-slate-500">· {t('moreBooksAvailable')}</span>}
        </div>
        <div className="flex items-center gap-3">
          {(formatFilter !== 'all' || statusFilter !== 'all') && (
            <button
              onClick={() => {
                setFormatFilter('all');
                setStatusFilter('all');
                useLibraryStore.getState().setSearchQuery('');
              }}
              className="text-xs text-emerald-400 hover:underline cursor-pointer"
            >
              {t('clearFilters')}
            </button>
          )}
          {hasMoreBooks && (
            <button
              onClick={() => void loadMoreBooks()}
              disabled={isLoadingBooks}
              className="rounded-lg border border-emerald-700 bg-emerald-950/70 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900 disabled:opacity-50"
            >
              {isLoadingBooks ? t('loadingMoreBooks') : t('loadMoreBooks')}
            </button>
          )}
        </div>
      </div>

      {booksLoadError === 'more' && (
        <div role="alert" className="flex items-center justify-between rounded-lg border border-red-800 bg-red-950/40 px-4 py-2 text-xs text-red-200">
          <span>{t('booksLoadMoreError')}</span>
          <button onClick={() => void loadMoreBooks()} className="ml-4 font-medium text-red-100 underline">{t('retry')}</button>
        </div>
      )}

      {/* Grid, loading state, or empty filter result */}
      {isLoadingBooks && books.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-10 text-slate-400">
          <div className="mb-3 h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
          <p className="text-sm">{t('loadingMoreBooks')}</p>
        </div>
      ) : booksLoadError === 'initial' && books.length === 0 ? (
        <div role="alert" className="flex items-center justify-between rounded-lg border border-red-800 bg-red-950/40 px-4 py-3 text-xs text-red-200">
          <span>{t('booksLoadError')}</span>
          <button onClick={() => void useLibraryStore.getState().loadBooks()} className="ml-4 rounded bg-slate-700 px-3 py-1.5 text-slate-50 hover:bg-slate-600">
            {t('retry')}
          </button>
        </div>
      ) : filteredAndSortedBooks.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-slate-800 bg-slate-900/40 max-w-md mx-auto my-8">
          <SearchX className="w-10 h-10 text-slate-500 mb-3" />
          <h4 className="text-sm font-semibold text-slate-300">{t('noBooksMatchFilter')}</h4>
          <button
            onClick={() => {
              setFormatFilter('all');
              setStatusFilter('all');
              useLibraryStore.getState().setSearchQuery('');
            }}
            className="mt-4 px-3.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300 hover:bg-slate-700 border border-slate-700 cursor-pointer"
          >
            {t('clearFilters')}
          </button>
        </div>
      ) : (
        <>
          <BulkBar />
          <div
            onKeyDown={moveFocus}
            className={viewMode === 'grid' ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 pb-4' : 'space-y-2 pb-4'}
          >
            {filteredAndSortedBooks.map((b) => (
              <BookCard key={b.book.id} bookWithDetails={b} layout={viewMode} />
            ))}
          </div>
          {hasMoreBooks && (
            <div ref={loadMoreSentinel} className="flex flex-col items-center justify-center gap-2 pb-12">
              <button
                onClick={() => void loadMoreBooks()}
                disabled={isLoadingBooks}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs text-slate-200 disabled:opacity-50"
              >
                {isLoadingBooks ? t('loadingMoreBooks') : t('loadMoreBooks')}
              </button>
              {!isLoadingBooks && <span className="text-[11px] text-slate-500">{t('scrollToLoadMore')}</span>}
            </div>
          )}
        </>
      )}

      {activeTab === 'library' && books.length > 0 && (
        <div className="fixed bottom-6 right-6 z-40 flex flex-col gap-3">
          <button
            type="button"
            onClick={() => document.querySelector<HTMLElement>('main')?.scrollTo({ top: 0, behavior: 'smooth' })}
            title={t('libraryScrollToTop')}
            aria-label={t('libraryScrollToTop')}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-600 text-white shadow-lg shadow-emerald-950/50 transition hover:scale-105 hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-300 focus:ring-offset-2 focus:ring-offset-slate-950"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};
