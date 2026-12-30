import { useEffect, useRef, useState } from 'react';
import { indexLibraryContent, parseContentHit, type IndexStatus } from '../../services/content-index';
import { tauriClient } from '../../services/tauri-client';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useEscape } from '../../services/useEscape';

type Hit = NonNullable<ReturnType<typeof parseContentHit>>;
const hitKey = (hit: Hit) => `${hit.fileId}:${hit.destination.section}:${hit.destination.offset}`;

export function ContentSearchModal({ open, initialQuery = '', onClose }: { open: boolean; initialQuery?: string; onClose: () => void }) {
  useEscape(onClose, open);
  const openReader = useLibraryStore((state) => state.openReader);
  const controller = useRef<AbortController | null>(null);
  const paused = useRef(false);
  const [enabled, setEnabled] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Hit[]>([]);
  const [status, setStatus] = useState<IndexStatus>({ running: false, indexed: 0, failed: 0 });
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [searching, setSearching] = useState(false);

  // Carry the catalog search term over so it does not have to be typed twice.
  useEffect(() => {
    if (open && initialQuery.trim()) setQuery(initialQuery.trim());
  }, [open]);

  function startIndex() {
    if (controller.current) return;
    const run = new AbortController();
    controller.current = run;
    void indexLibraryContent(run.signal, setStatus).finally(() => {
      if (controller.current === run) controller.current = null;
    });
  }

  useEffect(() => {
    if (open && !enabled) {
      setEnabled(true);
      startIndex();
    }
  }, [open, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => { if (!paused.current) startIndex(); }, 120_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    const term = query.trim();
    if (!open || !term) {
      setResults([]);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const rows = await tauriClient.content.search(term);
        if (!active) return;
        const hits = new Map<string, Hit>();
        for (const row of rows) {
          const hit = parseContentHit(row);
          if (hit && !hits.has(hitKey(hit))) hits.set(hitKey(hit), hit);
        }
        setResults([...hits.values()]);
      } catch {
        if (active) {
          setResults([]);
          setError('Không tìm được trong chỉ mục nội dung.');
        }
      } finally {
        if (active) setSearching(false);
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query, status.running]);

  async function openResult(hit: Hit) {
    setOpening(true);
    setError('');
    try {
      const book = await tauriClient.library.getBook(hit.bookId);
      const file = book?.files.find((item) => item.id === hit.fileId && item.status === 'available');
      if (!book || !file) throw new Error('File unavailable');
      openReader(book, file, hit.destination);
      onClose();
    } catch {
      setError('Tệp sách không còn truy cập được.');
    } finally {
      setOpening(false);
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/80 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="content-search-title" className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
        <header className="flex items-center justify-between">
          <h2 id="content-search-title" className="font-semibold">Tìm nội dung sách</h2>
          <button className="rounded px-2 py-1 hover:bg-slate-800" onClick={onClose}>Đóng</button>
        </header>
        <input type="search" autoFocus aria-label="Cụm từ trong sách" placeholder="Nhập cụm từ trong nội dung sách" value={query} maxLength={256} onChange={(event) => { setQuery(event.target.value); setError(''); }} className="rounded border border-slate-600 bg-slate-800 px-3 py-2 text-sm" />
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span role="status">{status.error ?? (status.running ? 'Đang cập nhật chỉ mục' : 'Chỉ mục nội dung')}{status.indexed > 0 ? ` · Đã xử lý ${status.indexed} tệp` : ''}{status.failed > 0 ? ` · ${status.failed} tệp chưa đọc được` : ''}</span>
          <button className="rounded bg-slate-800 px-2 py-1" onClick={() => {
            paused.current = status.running;
            if (status.running) controller.current?.abort();
            else startIndex();
          }}>{status.running ? 'Dừng' : 'Cập nhật chỉ mục'}</button>
        </div>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="min-h-0 space-y-2 overflow-auto">
          {query.trim() && results.length === 0 && <p role="status" className="text-sm text-slate-400">{searching ? 'Đang tìm…' : 'Không có kết quả trong các tệp đã lập chỉ mục.'}</p>}
          {results.map((hit) => (
            <button key={hitKey(hit)} type="button" disabled={opening || searching} onClick={() => void openResult(hit)} className="block w-full rounded border border-slate-700 p-2 text-left text-sm hover:border-emerald-600">
              <strong className="block">{hit.title} <span className="text-xs text-slate-400">{hit.format.toUpperCase()}{hit.destination.section != null && (hit.format === 'pdf' ? ` · Trang ${hit.destination.section}` : ` · Mục ${hit.destination.section + 1}`)}</span></strong>
              <span className="break-words text-slate-300">{hit.before}<mark className="bg-amber-200 text-slate-900">{hit.destination.quote}</mark>{hit.after}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
