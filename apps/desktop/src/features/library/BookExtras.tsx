import { useEffect, useState } from 'react';
import { Heart, Star } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { extras, type Collection, type MetadataCandidate } from '../../services/extras-client';
import { tauriClient } from '../../services/tauri-client';
import { changeBooks, moveToTrash } from '../../services/book-actions';
import { askConfirm } from '../../services/confirm';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useToastStore } from '../../stores/useToastStore';
import { useTr } from '../../services/use-tr';
import type { BookWithDetails } from '../../types';

const button = 'cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50';

/** Rating, favourite, collections, cover and online lookup for the open book. */
export function BookExtras({ book: details }: { book: BookWithDetails }) {
  const tr = useTr();
  const { setSelectedBook } = useLibraryStore();
  const id = details.book.id;
  const [collections, setCollections] = useState<(Collection & { member: boolean })[]>([]);
  const [candidates, setCandidates] = useState<MetadataCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);

  const loadCollections = async () => {
    const all = (await extras.collections()) ?? [];
    const withMembership = await Promise.all(all.map(async (collection) => ({
      ...collection,
      member: (await tauriClient.library.listBooks(200, 0, undefined, 'title-asc', 'all', 'all', { collection: collection.id })).some((b) => b.book.id === id),
    })));
    setCollections(withMembership);
  };
  useEffect(() => { loadCollections().catch(console.warn); }, [id]);

  // The dialog keeps its own copy of the book, so refresh it after each change.
  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    if (await changeBooks(action)) {
      const updated = await tauriClient.library.getBook(id);
      if (updated) setSelectedBook(updated);
      await loadCollections().catch(console.warn);
    }
    setBusy(false);
  };

  const chooseCover = async () => {
    const path = await open({ multiple: false, filters: [{ name: tr('Ảnh', 'Image'), extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
    if (typeof path === 'string') await change(() => extras.setCoverFile(id, path));
  };

  const searchOnline = async () => {
    const author = details.authors[0]?.name ?? null;
    if (!(await askConfirm(tr(
      `Gửi tên sách "${details.book.title}"${author ? ` và tác giả "${author}"` : ''} tới Open Library (openlibrary.org)?`,
      `Send the title "${details.book.title}"${author ? ` and author "${author}"` : ''} to Open Library (openlibrary.org)?`,
    )))) return;
    setBusy(true);
    try {
      setCandidates(await extras.searchMetadata(details.book.title, author));
    } catch (error) {
      useToastStore.getState().push((error as { message?: string }).message ?? String(error), 'error');
    }
    setBusy(false);
  };

  // Only empty fields are filled, so nothing the user typed is overwritten.
  const apply = (candidate: MetadataCandidate) => change(async () => {
    const patch: Parameters<typeof tauriClient.library.updateBook>[1] = {};
    if (!details.book.publisher && candidate.publisher) patch.publisher = candidate.publisher;
    if (!details.book.published_at && candidate.year) patch.published_at = String(candidate.year);
    if (!details.book.language && candidate.language) patch.language = candidate.language;
    if (!details.authors.length && candidate.authors.length) patch.authors = candidate.authors;
    if (!details.tags.length && candidate.subjects.length) patch.tags = candidate.subjects.slice(0, 5);
    await tauriClient.library.updateBook(id, patch);
    setCandidates(null);
  });

  return (
    <div className="space-y-3 border-t border-slate-700/80 pt-4 text-xs text-slate-300">
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={tr('Đánh giá', 'Rating')} className="flex">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              role="radio"
              aria-checked={details.rating === value}
              aria-label={`${value}★`}
              onClick={() => void change(() => extras.setRating(id, details.rating === value ? 0 : value))}
              className="cursor-pointer p-0.5"
            >
              <Star className={`h-4 w-4 ${value <= (details.rating ?? 0) ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`} />
            </button>
          ))}
        </div>
        <button className={`${button} flex items-center gap-1`} aria-pressed={details.favorite} onClick={() => void change(() => extras.setFavorite([id], !details.favorite))}>
          <Heart className={`h-3.5 w-3.5 ${details.favorite ? 'fill-red-400 text-red-400' : ''}`} />
          {tr('Yêu thích', 'Favourite')}
        </button>
        <button className={button} disabled={busy} onClick={() => void chooseCover()}>{tr('Đổi ảnh bìa…', 'Change cover…')}</button>
        <button className={button} disabled={busy} onClick={() => void searchOnline()}>{tr('Tìm thông tin trên mạng', 'Look up online')}</button>
        <button className={`${button} ml-auto text-red-300`} onClick={() => void moveToTrash([id])}>{tr('Chuyển vào thùng rác', 'Move to trash')}</button>
      </div>

      {collections.length > 0 && (
        <fieldset className="flex flex-wrap items-center gap-3">
          <legend className="sr-only">{tr('Bộ sưu tập', 'Collections')}</legend>
          <span className="text-slate-400">{tr('Bộ sưu tập:', 'Collections:')}</span>
          {collections.map((collection) => (
            <label key={collection.id} className="flex cursor-pointer items-center gap-1">
              <input type="checkbox" checked={collection.member} onChange={(event) => void change(() => extras.setInCollection(collection.id, [id], event.target.checked))} />
              {collection.name}
            </label>
          ))}
        </fieldset>
      )}

      {candidates && (
        <div className="space-y-2">
          <p className="text-slate-400">{candidates.length ? tr('Chọn kết quả đúng. Chỉ các mục đang trống được điền.', 'Pick the right one. Only empty fields are filled.') : tr('Không có kết quả.', 'No results.')}</p>
          {candidates.map((candidate, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/60 p-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-slate-100">{candidate.title}</p>
                <p className="truncate text-slate-400">{[candidate.authors.join(', '), candidate.publisher, candidate.year].filter(Boolean).join(' · ')}</p>
              </div>
              <button className={button} disabled={busy} onClick={() => void apply(candidate)}>{tr('Điền thông tin', 'Fill details')}</button>
              {candidate.cover_id && <button className={button} disabled={busy} onClick={() => void change(() => extras.setCoverOnline(id, candidate.cover_id!))}>{tr('Lấy ảnh bìa', 'Use cover')}</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
