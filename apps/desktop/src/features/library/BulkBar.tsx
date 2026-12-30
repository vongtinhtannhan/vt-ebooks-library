import { useEffect, useState } from 'react';
import { extras, type Collection } from '../../services/extras-client';
import { changeBooks, moveToTrash } from '../../services/book-actions';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useToastStore } from '../../stores/useToastStore';
import { useEscape } from '../../services/useEscape';
import { useTr } from '../../services/use-tr';
import { primaryFileOf } from './useBookActions';

const button = 'cursor-pointer whitespace-nowrap rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 hover:bg-slate-700';

/** Actions for several selected books at once. */
export function BulkBar() {
  const tr = useTr();
  const selected = useSelectionStore((state) => state.selected);
  const clear = useSelectionStore((state) => state.clear);
  const books = Object.values(selected);
  const ids = books.map((book) => book.book.id);
  const [tag, setTag] = useState('');
  const [collections, setCollections] = useState<Collection[]>([]);
  const [busy, setBusy] = useState('');
  useEscape(clear, books.length > 0);
  useEffect(() => {
    if (books.length) extras.collections().then((result) => setCollections(result ?? [])).catch(() => {});
  }, [books.length > 0]);

  if (!books.length) return null;

  const notify = useToastStore.getState().push;
  const convert = async (target: string) => {
    const { tauriClient } = await import('../../services/tauri-client');
    let started = 0;
    for (const [index, book] of books.entries()) {
      const file = primaryFileOf(book);
      if (!file || file.format.toLowerCase() === target) continue;
      setBusy(tr(`Đang gửi ${index + 1}/${books.length}…`, `Queuing ${index + 1}/${books.length}…`));
      try {
        const job = await tauriClient.conversion.startConversion(file.id, target);
        started++;
        // One Calibre process at a time keeps the computer usable.
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const status = await tauriClient.conversion.getConversion(job);
          if (!status || !['queued', 'running'].includes(status.status)) break;
          setBusy(tr(`Đang chuyển ${index + 1}/${books.length}: ${status.progress ?? 0}%`, `Converting ${index + 1}/${books.length}: ${status.progress ?? 0}%`));
        }
      } catch (error) {
        notify(`${book.book.title}: ${(error as { message?: string }).message ?? error}`, 'error');
      }
    }
    setBusy('');
    notify(tr(`Đã xử lý ${started} sách.`, `Processed ${started} book(s).`));
    await useLibraryStore.getState().loadBooks();
  };

  return (
    <div role="toolbar" aria-label={tr('Thao tác hàng loạt', 'Bulk actions')} className="sticky top-0 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-600 bg-slate-900 p-2 text-xs text-slate-200 shadow-xl">
      <strong className="px-1">{tr(`Đã chọn ${books.length}`, `${books.length} selected`)}</strong>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const tags = tag.split(',').map((value) => value.trim()).filter(Boolean);
          if (tags.length) void changeBooks(() => extras.addTags(ids, tags)).then((ok) => ok && setTag(''));
        }}
      >
        <input value={tag} onChange={(event) => setTag(event.target.value)} placeholder={tr('Gắn thẻ, Enter', 'Add tag, Enter')} aria-label={tr('Gắn thẻ', 'Add tag')} className="w-36 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5" />
      </form>
      {collections.length > 0 && (
        <select
          value=""
          aria-label={tr('Thêm vào bộ sưu tập', 'Add to collection')}
          onChange={(event) => void changeBooks(() => extras.setInCollection(event.target.value, ids, true))}
          className={button}
        >
          <option value="">{tr('Thêm vào bộ sưu tập…', 'Add to collection…')}</option>
          {collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      )}
      <button className={button} onClick={() => void changeBooks(() => extras.setFavorite(ids, true))}>{tr('Yêu thích', 'Favourite')}</button>
      <button className={button} onClick={() => void changeBooks(() => extras.setReadState(ids, 'read'))}>{tr('Đã đọc', 'Read')}</button>
      <button className={button} onClick={() => void changeBooks(() => extras.setReadState(ids, 'unread'))}>{tr('Chưa đọc', 'Unread')}</button>
      <select value="" disabled={Boolean(busy)} aria-label={tr('Chuyển định dạng', 'Convert')} onChange={(event) => void convert(event.target.value)} className={button}>
        <option value="">{busy || tr('Chuyển định dạng…', 'Convert to…')}</option>
        {['epub', 'pdf', 'mobi', 'azw3', 'txt'].map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}
      </select>
      <button className={`${button} text-red-300`} onClick={() => void moveToTrash(ids)}>{tr('Thùng rác', 'Trash')}</button>
      <button className={`${button} ml-auto`} onClick={clear}>{tr('Bỏ chọn', 'Clear')}</button>
    </div>
  );
}
