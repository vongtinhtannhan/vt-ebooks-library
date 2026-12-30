import { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauri-client';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';
import type { BookWithDetails } from '../../types';
import { BookCard } from './BookCard';

/** Books in progress, most recently read first. */
function useReadingBooks(limit: number) {
  // Reload whenever the catalog is reloaded (after reading or scanning).
  const books = useLibraryStore((state) => state.books);
  const [reading, setReading] = useState<BookWithDetails[] | null>(null);
  useEffect(() => {
    let active = true;
    tauriClient.library.listBooks(limit, 0, undefined, 'recent', 'all', 'reading')
      .then((result) => { if (active) setReading(result ?? []); })
      .catch((error) => { console.warn('Could not load books in progress:', error); if (active) setReading([]); });
    return () => { active = false; };
  }, [books, limit]);
  return reading;
}

const gridClass = 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6';

export function ContinueReading() {
  const { navigate, searchQuery, formatFilter, statusFilter } = useLibraryStore();
  const { t } = useI18nStore();
  const reading = useReadingBooks(6);
  // Only on the unfiltered library, so search results are not pushed down.
  if (!reading?.length || searchQuery.trim() || formatFilter !== 'all' || statusFilter !== 'all') return null;
  return (
    <section aria-labelledby="continue-reading" className="space-y-2 border-b border-slate-800 pb-4">
      <div className="flex items-center justify-between">
        <h2 id="continue-reading" className="text-sm font-semibold text-slate-200">{t('continueReading')}</h2>
        <button onClick={() => navigate('reading')} className="cursor-pointer text-xs text-emerald-400 hover:underline">{t('seeAll')}</button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {reading.map((book) => <BookCard key={book.book.id} bookWithDetails={book} layout="list" />)}
      </div>
    </section>
  );
}

export function ReadingPage() {
  const { t } = useI18nStore();
  const viewMode = useLibraryStore((state) => state.viewMode);
  const reading = useReadingBooks(200);
  return (
    <section className="space-y-4">
      <h2 className="text-base font-bold text-slate-100">{t('statusReading')}</h2>
      {reading?.length === 0 && <p className="text-sm text-slate-400">{t('nothingReading')}</p>}
      <div className={viewMode === 'grid' ? gridClass : 'space-y-2'}>
        {reading?.map((book) => <BookCard key={book.book.id} bookWithDetails={book} layout={viewMode} />)}
      </div>
    </section>
  );
}
