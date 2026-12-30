import React, { useState } from 'react';
import { Heart, MoreVertical, Star } from 'lucide-react';
import { extras } from '../../services/extras-client';
import { changeBooks, moveToTrash } from '../../services/book-actions';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useTr } from '../../services/use-tr';
import type { BookWithDetails } from '../../types';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';
import { useEscape } from '../../services/useEscape';
import { coverHue, primaryFileOf, useCoverUrl } from './useBookActions';

interface BookCardProps {
  bookWithDetails: BookWithDetails;
  layout?: 'grid' | 'list';
}

export const BookCard: React.FC<BookCardProps> = ({ bookWithDetails, layout = 'grid' }) => {
  const { book, authors, files, cover } = bookWithDetails;
  const { openReader, setSelectedBook, openConversion, openStudio } = useLibraryStore();
  const { t } = useI18nStore();
  const tr = useTr();
  const isSelected = useSelectionStore((state) => Boolean(state.selected[book.id]));
  const selecting = useSelectionStore((state) => Object.keys(state.selected).length > 0);
  const toggleSelected = useSelectionStore((state) => state.toggle);
  const coverUrl = useCoverUrl(cover?.id);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useEscape(() => setMenu(null), menu !== null);

  const authorNames = authors.map((a) => a.name).join(', ') || t('unknownAuthor');
  const primaryFile = primaryFileOf(bookWithDetails);
  const epub = files.find((file) => file.status === 'available' && file.format.toLowerCase() === 'epub');
  const percent = Math.round(bookWithDetails.progress_percent ?? 0);
  const open = () => (primaryFile ? openReader(bookWithDetails, primaryFile) : setSelectedBook(bookWithDetails));

  const openMenu = (x: number, y: number) =>
    setMenu({ x: Math.min(x, window.innerWidth - 220), y: Math.min(y, window.innerHeight - 340) });
  const items = [
    primaryFile && { label: t('read'), run: open },
    { label: t('details'), run: () => setSelectedBook(bookWithDetails) },
    primaryFile && { label: t('convertFormat'), run: () => openConversion(bookWithDetails, primaryFile) },
    epub && { label: t('editEpub'), run: () => openStudio(bookWithDetails, epub) },
    {
      label: bookWithDetails.favorite ? tr('Bỏ yêu thích', 'Remove from favourites') : tr('Yêu thích', 'Add to favourites'),
      run: () => void changeBooks(() => extras.setFavorite([book.id], !bookWithDetails.favorite)),
    },
    bookWithDetails.reading_status !== 'completed' && { label: tr('Đánh dấu đã đọc', 'Mark as read'), run: () => void changeBooks(() => extras.setReadState([book.id], 'read')) },
    bookWithDetails.reading_status !== 'unread' && { label: tr('Đánh dấu chưa đọc', 'Mark as unread'), run: () => void changeBooks(() => extras.setReadState([book.id], 'unread')) },
    { label: isSelected ? tr('Bỏ chọn', 'Deselect') : tr('Chọn nhiều', 'Select'), run: () => toggleSelected(bookWithDetails) },
    { label: tr('Chuyển vào thùng rác', 'Move to trash'), run: () => void moveToTrash([book.id]) },
  ].filter(Boolean) as { label: string; run: () => void }[];

  const coverImage = coverUrl ? (
    <img src={coverUrl} alt="" className="h-full w-full object-cover" />
  ) : (
    <span
      className="flex h-full w-full items-center justify-center p-2 text-center"
      style={{ background: `linear-gradient(160deg, hsl(${coverHue(book.title)} 45% 34%), hsl(${coverHue(book.title)} 50% 18%))` }}
    >
      <span className={`font-serif font-semibold text-white ${layout === 'grid' ? 'line-clamp-4 text-sm' : 'line-clamp-2 text-[9px]'}`}>{book.title}</span>
    </span>
  );
  const coverButton = (className: string) => (
    <button
      data-card
      onClick={(event) => (selecting || event.ctrlKey || event.metaKey ? toggleSelected(bookWithDetails) : open())}
      aria-pressed={selecting ? isSelected : undefined}
      aria-label={`${primaryFile ? t('read') : t('details')}: ${book.title}`}
      className={`relative block shrink-0 cursor-pointer overflow-hidden bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${className}`}
    >
      {coverImage}
      {selecting && (
        <span className={`absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-md border text-xs font-bold ${isSelected ? 'border-emerald-400 bg-emerald-600 text-white' : 'border-slate-300 bg-slate-900/70'}`}>
          {isSelected ? '✓' : ''}
        </span>
      )}
      {!primaryFile && (
        <span className="absolute left-1 top-1 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-semibold text-black">{t('missingFile')}</span>
      )}
    </button>
  );
  const moreButton = (
    <button
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        openMenu(rect.left, rect.bottom + 4);
      }}
      aria-label={`${t('moreActions')}: ${book.title}`}
      aria-haspopup="menu"
      className="shrink-0 cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-700 hover:text-slate-100"
    >
      <MoreVertical className="h-4 w-4" />
    </button>
  );
  const info = (
    <div className="min-w-0 flex-1">
      <h3 className="truncate text-sm font-semibold text-slate-100" title={book.title}>{book.title}</h3>
      <p className="mt-0.5 truncate text-xs text-slate-400" title={authorNames}>{authorNames}</p>
      {(bookWithDetails.favorite || (bookWithDetails.rating ?? 0) > 0 || bookWithDetails.series) && (
        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
          {bookWithDetails.favorite && <Heart aria-label={tr('Yêu thích', 'Favourite')} className="h-3 w-3 shrink-0 fill-red-400 text-red-400" />}
          {(bookWithDetails.rating ?? 0) > 0 && <span className="flex shrink-0 items-center gap-0.5"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{bookWithDetails.rating}</span>}
          {bookWithDetails.series && <span className="truncate">{bookWithDetails.series}{book.series_index != null ? ` #${book.series_index}` : ''}</span>}
        </p>
      )}
    </div>
  );
  const progress = percent > 0 && (
    <div className="flex items-center gap-2" title={`${percent}%`}>
      <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1 flex-1 overflow-hidden rounded-full bg-slate-700">
        <div className="h-full bg-emerald-500" style={{ width: `${percent}%` }} />
      </div>
      <span className="font-mono text-[10px] text-slate-400">{percent}%</span>
    </div>
  );
  const formats = (
    <div className="flex flex-wrap gap-1">
      {files.map((f) => (
        <span key={f.id} className="rounded border border-slate-600/50 bg-slate-700/80 px-1.5 py-0.5 font-mono text-[10px] uppercase text-emerald-400">{f.format}</span>
      ))}
    </div>
  );

  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu(event.clientX, event.clientY);
      }}
      className={`overflow-hidden rounded-xl border ${isSelected ? 'border-emerald-500' : 'border-slate-700/60'} bg-slate-800/80 shadow-md transition-colors hover:border-emerald-500/60 ${
        layout === 'grid' ? 'flex flex-col' : 'flex items-center gap-3 pr-2'
      }`}
    >
      {layout === 'grid' ? (
        <>
          {coverButton('aspect-[3/4] w-full')}
          <div className="flex flex-1 flex-col gap-2 p-2.5">
            <div className="flex items-start gap-1">{info}{moreButton}</div>
            <div className="mt-auto space-y-1.5">{progress}{formats}</div>
          </div>
        </>
      ) : (
        <>
          {coverButton('h-16 w-12')}
          <div className="min-w-0 flex-1 space-y-1">
            {info}
            {progress}
          </div>
          <div className="hidden shrink-0 lg:block">{formats}</div>
          {moreButton}
        </>
      )}

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(null); }} />
          <div role="menu" style={{ left: menu.x, top: menu.y }} className="fixed z-50 w-52 rounded-xl border border-slate-700 bg-slate-900 p-1 shadow-2xl">
            {items.map((item, index) => (
              <button
                key={item.label}
                role="menuitem"
                autoFocus={index === 0}
                onClick={() => { setMenu(null); item.run(); }}
                className="block w-full cursor-pointer rounded-lg px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 focus:bg-slate-800 focus:outline-none"
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
