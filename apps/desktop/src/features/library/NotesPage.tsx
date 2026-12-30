import { useEffect, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { extras, type NoteRow } from '../../services/extras-client';
import { tauriClient } from '../../services/tauri-client';
import { notesToMarkdown } from '../../services/library-extras';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useToastStore } from '../../stores/useToastStore';
import { useTr } from '../../services/use-tr';

/** Every highlight and note across the library. */
export function NotesPage() {
  const tr = useTr();
  const openReader = useLibraryStore((state) => state.openReader);
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    extras.notes().then((result) => setNotes(result ?? [])).catch(() => setNotes([]));
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const shown = (notes ?? []).filter((item) => !needle || [item.title, item.quote, item.note].some((value) => value?.toLocaleLowerCase().includes(needle)));

  const exportNotes = async () => {
    try {
      const path = await save({ defaultPath: 'ghi-chu.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
      if (!path) return;
      await extras.exportMarkdown(path, notesToMarkdown(shown));
      useToastStore.getState().push(tr(`Đã xuất ${shown.length} ghi chú.`, `Exported ${shown.length} note(s).`));
    } catch (error) {
      useToastStore.getState().push(`${tr('Không xuất được', 'Export failed')}: ${(error as { message?: string }).message ?? error}`, 'error');
    }
  };

  const open = async (item: NoteRow) => {
    const book = await tauriClient.library.getBook(item.book_id);
    const file = book?.files.find((candidate) => candidate.id === item.file_id);
    if (book && file) openReader(book, file);
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-bold text-slate-100">{tr('Ghi chú và đánh dấu', 'Notes and highlights')}</h2>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr('Lọc ghi chú', 'Filter notes')} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-100" />
        <button disabled={!shown.length} onClick={() => void exportNotes()} className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{tr('Xuất Markdown', 'Export Markdown')}</button>
      </div>
      {notes?.length === 0 && <p className="text-sm text-slate-400">{tr('Chưa có ghi chú nào. Bôi đen văn bản khi đọc để đánh dấu.', 'No notes yet. Select text while reading to highlight it.')}</p>}
      <ul className="space-y-2">
        {shown.map((item) => (
          <li key={item.id} className="rounded-xl border border-slate-700 bg-slate-800/80 p-3">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-xs font-semibold text-emerald-300">{item.title}</p>
              <span className="text-[11px] text-slate-500">{item.created_at.slice(0, 10)}</span>
              <button onClick={() => void open(item)} className="cursor-pointer text-xs text-emerald-400 hover:underline">{tr('Mở sách', 'Open book')}</button>
            </div>
            {item.quote && <blockquote className="mt-1 whitespace-pre-wrap border-l-2 border-amber-400 pl-2 text-xs italic text-slate-300">{item.quote}</blockquote>}
            {item.note && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-100">{item.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
