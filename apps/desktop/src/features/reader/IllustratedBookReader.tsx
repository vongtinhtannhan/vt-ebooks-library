import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import { fb2ImageSource, rasterMime } from '../../services/illustrated-books';
import { parseDocument, type DocumentBook } from '../../services/document-books';
import { PAGE_FORMATS } from '../../services/formats';
import { djvuJpeg, openDjvu, type DjvuBook } from '../../services/djvu';
import type { DjvuWord } from '../../services/djvu-text';

const tags = new Map<string, string>([
  ['p', 'p'], ['title', 'h2'], ['subtitle', 'h3'], ['strong', 'strong'], ['emphasis', 'em'],
  ['strikethrough', 's'], ['sub', 'sub'], ['sup', 'sup'], ['cite', 'blockquote'], ['poem', 'blockquote'],
  ['table', 'table'], ['tr', 'tr'], ['td', 'td'], ['th', 'th'], ['v', 'div'], ['stanza', 'div'],
  ['text-author', 'footer'], ['epigraph', 'blockquote'], ['code', 'pre'], ['empty-line', 'br'],
]);

function renderFb2(node: Node, images: Map<string, string>, key: number, depth = 0): ReactNode {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE || depth > 80) return null;
  const element = node as Element;
  if (element.localName === 'image') {
    const src = fb2ImageSource(element, images);
    return src ? <img key={key} src={src} alt={element.getAttribute('alt') || 'Ảnh trong sách'} className="mx-auto max-h-[70vh] max-w-full object-contain" /> : null;
  }
  const tag = tags.get(element.localName) ?? 'span';
  if (tag === 'br') return <br key={key} />;
  if (tag === 'h2' || tag === 'h3') return createElement(tag, { key, className: 'font-bold' }, element.textContent);
  const children = Array.from(node.childNodes, (child, index) => renderFb2(child, images, index, depth + 1));
  return createElement(tag, { key, className: tag === 'p' || tag === 'pre' ? 'whitespace-pre-wrap' : undefined }, children);
}

export function IllustratedBookReader() {
  const { activeReadingFile: file, activeReadingBook: book, closeReader } = useLibraryStore();
  const isComic = PAGE_FORMATS.includes(file?.format ?? '');
  const isDjvu = file?.format === 'djvu';
  const djvu = useRef<DjvuBook | null>(null);
  const [words, setWords] = useState<{ lines: DjvuWord[][]; width: number; height: number } | null>(null);
  const external = file?.source_id === 'external';
  const pending = useRef(Promise.resolve());
  const scrollRef = useRef<HTMLElement>(null);
  const restoreScroll = useRef(0);
  const scrollSave = useRef<number | undefined>(undefined);
  const [fb2, setFb2] = useState<DocumentBook | null>(null);
  const [image, setImage] = useState('');
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [loadedPage, setLoadedPage] = useState(-1);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [closing, setClosing] = useState(false);
  const [showContents, setShowContents] = useState(false);

  useEffect(() => {
    if (!file) return;
    const activeFile = file;
    let alive = true;
    async function load() {
      try {
        const progress = external ? tauriClient.reader.getExternalProgress(activeFile.relative_path) : tauriClient.reader.getProgress(activeFile.id);
        const source = isDjvu
          ? (external ? tauriClient.reader.readExternalFileBinary(activeFile.relative_path) : tauriClient.reader.readFileBinary(activeFile.id))
          : isComic ? tauriClient.reader.comic(activeFile) : tauriClient.reader.readDocument(activeFile);
        const [bytes, saved] = await Promise.all([source, progress.catch(() => null)]);
        if (!alive) return;
        const parsed = isComic ? null : parseDocument(activeFile.format.toLowerCase(), new Uint8Array(bytes));
        let opened: DjvuBook | null = null;
        if (isDjvu) {
          opened = await openDjvu(new Uint8Array(bytes));
          if (!alive) { opened.close(); return; }
          djvu.current = opened;
        }
        const pages = opened?.pages ?? parsed?.sections.length ?? new DataView(bytes as ArrayBuffer).getUint32(0, true);
        let locator;
        try { locator = JSON.parse(saved?.locator_json ?? '{}'); }
        catch { locator = {}; }
        const offset = isComic && locator.kind === 'comic_page' ? locator.page
          : !isComic && locator.kind === 'text_offset' ? locator.offset : 0;
        if (!isComic && saved && Number.isInteger(offset)) {
          restoreScroll.current = Math.max(0, Math.min(1, saved.percent / 100 * pages - offset));
        }
        setFb2(parsed);
        const hit = useLibraryStore.getState().readingDestination?.section;
        if (hit != null) restoreScroll.current = 0;
        const start = hit ?? offset;
        setPage(Number.isInteger(start) ? Math.max(0, Math.min(pages - 1, start)) : 0);
        setCount(pages);
      } catch (failure) {
        if (alive) setError((failure as { message?: string }).message ?? 'Không mở được sách.');
      }
    }
    void load();
    return () => {
      alive = false;
      djvu.current?.close();
      djvu.current = null;
    };
  }, [file, isComic, isDjvu, external]);

  useEffect(() => {
    if (!count || !file) return;
    const viewport = scrollRef.current;
    if (viewport) viewport.scrollTo(0, restoreScroll.current * Math.max(0, viewport.scrollHeight - viewport.clientHeight));
    restoreScroll.current = 0;
    setPageError('');
    if (!isComic) {
      setLoadedPage(page);
      return;
    }
    let alive = true;
    let url = '';
    setImage('');
    setWords(null);
    const picture = isDjvu
      ? djvu.current!.render(page).then(async (image) => {
          const lines = await djvu.current!.layout(page).catch(() => []);
          if (alive) setWords({ lines, width: image.width, height: image.height });
          return djvuJpeg(image, 2000);
        })
      : tauriClient.reader.comic(file, page).then((buffer) => {
          const mime = rasterMime(new Uint8Array(buffer));
          if (!mime) throw new Error('Trang truyện không phải ảnh được hỗ trợ.');
          return new Blob([buffer], { type: mime });
        });
    void picture.then((blob) => {
      if (!alive) return;
      url = URL.createObjectURL(blob);
      setImage(url);
    }).catch((failure) => {
      if (alive) setPageError((failure as { message?: string }).message ?? 'Không đọc được trang này.');
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, count, page, isComic, isDjvu]);

  const save = () => {
    if (!file || !count || loadedPage !== page) return pending.current;
    const location = isComic ? { kind: 'comic_page' as const, page } : { kind: 'text_offset' as const, offset: page };
    const viewport = scrollRef.current;
    const maxScroll = viewport ? viewport.scrollHeight - viewport.clientHeight : 0;
    const fraction = !isComic && viewport && maxScroll > 0 ? viewport.scrollTop / maxScroll : 1;
    const percent = Math.max(0, Math.min(100, ((page + fraction) / count) * 100));
    const write = () => external
      ? tauriClient.reader.saveExternalProgress({ file_path: file.relative_path, location, percent })
      : tauriClient.reader.saveProgress({ book_file_id: file.id, location, percent });
    pending.current = pending.current.catch(() => {}).then(async () => { await write(); });
    return pending.current;
  };

  useEffect(() => {
    if (loadedPage !== page) return;
    void save().catch(console.warn);
    return () => window.clearTimeout(scrollSave.current);
  }, [loadedPage, page]);

  async function exit() {
    setClosing(true);
    try { await save(); closeReader(); }
    catch { setPageError('Không lưu được vị trí đọc. Hãy thử lại.'); setClosing(false); }
  }

  const exitRef = useRef(exit);
  exitRef.current = exit;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void exitRef.current();
        return;
      }
      if ((event.target as Element)?.closest?.('input, button, select')) return;
      if (event.key === 'ArrowRight') setPage((current) => Math.min(Math.max(0, count - 1), current + 1));
      if (event.key === 'ArrowLeft') setPage((current) => Math.max(0, current - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center gap-3 border-b border-slate-700 p-3 text-sm">
        <button className="flex items-center gap-1 rounded bg-slate-800 px-2 py-1" disabled={closing} onClick={() => void exit()}><ArrowLeft size={16} /> Thư viện</button>
        <strong className="flex-1 truncate">{book?.book.title}</strong>
        {fb2 && <button onClick={() => setShowContents(!showContents)} aria-expanded={showContents} className="rounded bg-slate-800 px-2 py-1">Mục lục</button>}
        <button aria-label="Trang trước" disabled={page === 0} onClick={() => setPage(page - 1)} className="p-1 disabled:opacity-40"><ChevronLeft size={20} /></button>
        {count > 0 && <span>{page + 1}/{count}</span>}
        <button aria-label="Trang sau" disabled={page + 1 >= count} onClick={() => setPage(page + 1)} className="p-1 disabled:opacity-40"><ChevronRight size={20} /></button>
      </header>
      {(error || pageError) && <p role="alert" className="p-3 text-center text-red-300">{error || pageError}</p>}
      <div className="flex min-h-0 flex-1">
        {showContents && fb2 && <nav aria-label="Mục lục tài liệu" className="w-64 shrink-0 overflow-auto border-r border-slate-700 p-2">
          {fb2.sections.map(({ label, depth }, index) => <button key={index} aria-current={index === page ? 'page' : undefined} className="block w-full rounded p-1 text-left text-sm hover:bg-slate-800" style={{ paddingLeft: Math.min(depth, 6) * 10 + 4 }} onClick={() => setPage(index)}>{label}</button>)}
        </nav>}
        <main ref={scrollRef} className="relative min-w-0 flex-1 select-text overflow-auto" onScroll={() => {
          if (isComic || loadedPage !== page) return;
          window.clearTimeout(scrollSave.current);
          scrollSave.current = window.setTimeout(() => void save().catch(console.warn), 300);
        }}>
          {!count && !error && <p role="status" className="p-4 text-center">Đang mở sách…</p>}
          {isComic && image && <img key={image} src={image} alt={`Trang ${page + 1}`} onLoad={() => setLoadedPage(page)} onError={() => setPageError('Không giải mã được ảnh của trang này.')} className="mx-auto block h-full max-h-full max-w-full object-contain" />}
          {isComic && image && words && words.lines.length > 0 && (
            // Invisible words over the picture; it is centred the same way as the image.
            <svg aria-label="Chữ trên trang" viewBox={`0 0 ${words.width} ${words.height}`} className="page-text absolute inset-0 h-full w-full">
              {words.lines.map((line, index) => (
                <text key={index} fill="transparent" className="cursor-text select-text" xmlSpace="preserve">
                  {line.map((word, position) => (
                    <tspan key={position} x={word.x} y={word.y + word.height * 0.8} fontSize={word.height} textLength={word.width} lengthAdjust="spacingAndGlyphs">{`${word.text} `}</tspan>
                  ))}
                </text>
              ))}
            </svg>
          )}
          {fb2?.sections[page] && <article className="mx-auto max-w-3xl space-y-4 p-8 font-serif text-lg leading-relaxed">{fb2.sections[page].nodes.map((node, index) => renderFb2(node, fb2.images, index))}</article>}
        </main>
      </div>
    </div>
  );
}
