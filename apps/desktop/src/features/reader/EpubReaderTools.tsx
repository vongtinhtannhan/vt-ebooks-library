import { useEffect, useRef, useState } from 'react';
import type { Book, Rendition } from 'epubjs';
import type Contents from 'epubjs/types/contents';
import type Section from 'epubjs/types/section';
import { normalizeEpubQuote, searchEpubSection, type EpubSearchMatch } from '../../services/epub-search';
import { tauriClient } from '../../services/tauri-client';
import type { Annotation, AnnotationKind, BookFile, ReaderLocation } from '../../types';

type EpubLocation = Extract<ReaderLocation, { kind: 'epub_cfi' }>;
type Draft = { id?: string; kind: AnnotationKind; location: EpubLocation; quote?: string; note: string; color: string };
const defaultColor = '#facc15';
const labels = { bookmark: 'Bookmark', highlight: 'Tô sáng', note: 'Ghi chú' };
const button = 'rounded px-2 py-1 hover:bg-emerald-600/20 disabled:opacity-50';
const input = 'w-full rounded border border-slate-500/50 bg-transparent px-2 py-1.5';

function getLocation(annotation: Annotation): EpubLocation | null {
  try {
    const value = JSON.parse(annotation.locator_json);
    return value?.kind === 'epub_cfi' && typeof value.cfi === 'string' && value.cfi.startsWith('epubcfi(') ? value : null;
  } catch {
    return null;
  }
}

async function resolveAnnotation(book: Book, annotation: Annotation) {
  const location = getLocation(annotation);
  if (!location) return null;
  const quote = normalizeEpubQuote(annotation.quote ?? '');
  try {
    const range = await book.getRange(location.cfi);
    const chapter = book.spine.get(location.cfi)?.href;
    if (range && (!location.chapter || chapter === location.chapter) && (!quote || normalizeEpubQuote(range.toString()) === quote)) {
      return location.cfi;
    }
  } catch {
    // The chapter may have changed since this CFI was saved.
  }
  const section = location.chapter && book.spine.get(location.chapter);
  if (!section || !quote) return null;
  const matches = await searchEpubSection(book, section, quote, false, 2);
  return matches.length === 1 ? matches[0].cfi : null;
}

interface Props {
  book: Book;
  rendition: Rendition;
  file: BookFile;
  currentCfi: string;
  panel: 'notes' | 'search' | null;
  showNotes: () => void;
  toc: { href: string; label: string; subitems?: Props['toc'] }[];
}

export function EpubReaderTools({ book, rendition, file, currentCfi, panel, showNotes, toc }: Props) {
  const external = file.source_id === 'external';
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [notesLoaded, setNotesLoaded] = useState(false);
  const [selection, setSelection] = useState<Omit<Draft, 'kind'> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [ignoreAccents, setIgnoreAccents] = useState(false);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<EpubSearchMatch[]>([]);
  const [searchStatus, setSearchStatus] = useState('');
  const selectedSearchCfi = useRef<string | null>(null);
  const searchNavigation = useRef(0);
  const resolvedAnnotations = useRef(new Map<string, string | null>());
  const visibleHighlights = useRef(new Map<string, string>());

  useEffect(() => {
    let active = true;
    setNotesLoaded(false);
    setError('');
    const load = external
      ? tauriClient.reader.listExternalAnnotations(file.relative_path)
      : tauriClient.reader.listAnnotations(file.id);
    load.then((items) => {
      if (active) {
        setAnnotations(items.filter((item) => getLocation(item)));
        setNotesLoaded(true);
      }
    }).catch(() => {
      if (active) setError('Không tải được ghi chú EPUB.');
    });
    return () => { active = false; };
  }, [external, file.id, file.relative_path, reload]);

  useEffect(() => {
    const onSelected = (cfi: string, contents: Contents) => {
      const quote = normalizeEpubQuote(contents.window.getSelection()?.toString() ?? '');
      setSelection(quote ? {
        location: { kind: 'epub_cfi', cfi, chapter: book.spine.get(contents.sectionIndex)?.href },
        quote,
        note: '',
        color: defaultColor,
      } : null);
    };
    const clearSelection = () => setSelection(null);
    rendition.on('selected', onSelected);
    rendition.on('relocated', clearSelection);
    return () => {
      rendition.off('selected', onSelected);
      rendition.off('relocated', clearSelection);
    };
  }, [book, rendition]);

  useEffect(() => {
    let active = true;
    const highlights = visibleHighlights.current;
    async function updateHighlights() {
      const desired = new Map<string, string>();
      for (const annotation of annotations) {
        if (annotation.annotation_kind === 'bookmark' || !annotation.quote) continue;
        const key = annotation.locator_json + annotation.quote;
        if (!resolvedAnnotations.current.has(key)) {
          const cfi = await resolveAnnotation(book, annotation).catch(() => null);
          if (!active) return;
          resolvedAnnotations.current.set(key, cfi);
        }
        const cfi = resolvedAnnotations.current.get(key);
        if (cfi) desired.set(cfi, annotation.color || defaultColor);
      }
      for (const [cfi, color] of highlights) {
        if (desired.get(cfi) === color) continue;
        rendition.annotations.remove(cfi, 'highlight');
        highlights.delete(cfi);
      }
      for (const [cfi, color] of desired) {
        if (highlights.has(cfi)) continue;
        rendition.annotations.highlight(cfi, {}, undefined, 'vt-highlight', { fill: color, 'fill-opacity': '0.35' });
        highlights.set(cfi, color);
      }
    }
    void updateHighlights().catch(() => {
      if (active) setError('Không hiển thị được một số vùng tô sáng.');
    });
    return () => { active = false; };
  }, [annotations, book, rendition]);

  useEffect(() => {
    searchNavigation.current++;
    if (selectedSearchCfi.current) {
      rendition.annotations.remove(selectedSearchCfi.current, 'underline');
      selectedSearchCfi.current = null;
    }
    setResults([]);
    setSearchStatus('');
    setSearching(false);
    const term = query.trim();
    if (panel !== 'search' || !term) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const sections: Section[] = [];
      book.spine.each((section: Section) => sections.push(section));
      let count = 0;
      let failed = 0;
      for (const section of sections) {
        if (cancelled || count >= 250) break;
        try {
          const matches = await searchEpubSection(book, section, term, ignoreAccents, 250 - count);
          if (!cancelled && matches.length) {
            count += matches.length;
            setResults((previous) => [...previous, ...matches]);
          }
        } catch {
          failed++;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      if (!cancelled) {
        setSearching(false);
        const summary = count >= 250 ? 'Hiển thị 250 kết quả đầu tiên.' : count ? `${count} kết quả` : 'Không tìm thấy.';
        setSearchStatus(failed ? `${summary} Không đọc được ${failed} chương.` : summary);
      }
    }, 180);
    return () => {
      cancelled = true;
      searchNavigation.current++;
      window.clearTimeout(timer);
    };
  }, [book, rendition, panel, query, ignoreAccents]);

  async function save(item: Draft) {
    if (!notesLoaded || busy) return;
    const id = item.id ?? crypto.randomUUID();
    setDraft({ ...item, id });
    setBusy(true);
    setError('');
    const values = {
      id,
      location: item.location,
      annotation_kind: item.kind,
      quote: item.quote,
      note: item.note.trim() || undefined,
      color: item.kind === 'bookmark' ? undefined : item.color,
    };
    try {
      const saved = external
        ? await tauriClient.reader.upsertExternalAnnotation({ ...values, file_path: file.relative_path })
        : await tauriClient.reader.upsertAnnotation({ ...values, book_file_id: file.id });
      setAnnotations((previous) => previous.some((annotation) => annotation.id === saved.id)
        ? previous.map((annotation) => annotation.id === saved.id ? saved : annotation)
        : [...previous, saved]);
      setSelection(null);
      setDraft(null);
    } catch {
      setError('Không lưu được ghi chú. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError('');
    try {
      if (external) await tauriClient.reader.deleteExternalAnnotation(file.relative_path, id);
      else await tauriClient.reader.deleteAnnotation(file.id, id);
      setAnnotations((previous) => previous.filter((item) => item.id !== id));
    } catch {
      setError('Không xóa được ghi chú. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  async function jumpToAnnotation(annotation: Annotation) {
    setError('');
    try {
      const cfi = await resolveAnnotation(book, annotation);
      if (cfi) await rendition.display(cfi);
      else setError('Cần xác định lại vị trí của ghi chú trong bản sách này.');
    } catch {
      setError('Không mở được vị trí của ghi chú.');
    }
  }

  async function jumpToResult(cfi: string) {
    const navigation = ++searchNavigation.current;
    setError('');
    try {
      if (selectedSearchCfi.current) {
        rendition.annotations.remove(selectedSearchCfi.current, 'underline');
        selectedSearchCfi.current = null;
      }
      await rendition.display(cfi);
      if (navigation !== searchNavigation.current) return;
      rendition.annotations.underline(cfi, {}, undefined, 'vt-search-match', { stroke: '#f59e0b', 'stroke-width': '2' });
      selectedSearchCfi.current = cfi;
    } catch {
      if (navigation === searchNavigation.current) setError('Không mở được vị trí kết quả.');
    }
  }

  const chapterTitles = new Map<string, string>();
  const collectTitles = (entries: Props['toc']) => {
    for (const item of entries) {
      const path = item.href.split('#')[0];
      if (!chapterTitles.has(path)) chapterTitles.set(path, item.label);
      if (item.subitems) collectTitles(item.subitems);
    }
  };
  collectTitles(toc);

  return (
    <>
      {(selection || draft || (error && !panel)) && (
        <div className="absolute left-1/2 top-3 z-30 w-max max-w-[90vw] -translate-x-1/2 rounded-lg border border-slate-600 bg-slate-900 p-2 text-sm text-slate-100 shadow-lg">
          {draft ? (
            <form className="flex w-72 flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(draft); }}>
              <strong>{labels[draft.kind]}</strong>
              {draft.quote && <blockquote className="max-h-16 overflow-auto text-xs text-slate-300">{draft.quote}</blockquote>}
              <label>Ghi chú<textarea className={input} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>
              {draft.kind !== 'bookmark' && (
                <label className="flex items-center gap-2">Màu <input type="color" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} /></label>
              )}
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className={button}>Lưu</button>
                <button type="button" disabled={busy} className={button} onClick={() => { setDraft(null); setSelection(null); }}>Hủy</button>
              </div>
            </form>
          ) : selection && (
            <div className="flex gap-1">
              <button className={button} disabled={!notesLoaded || busy} onClick={() => void save({ ...selection, kind: 'highlight' })}>Tô sáng</button>
              <button className={button} disabled={!notesLoaded || busy} onClick={() => setDraft({ ...selection, kind: 'note' })}>Thêm ghi chú</button>
              <button className={button} onClick={() => setSelection(null)}>Đóng</button>
            </div>
          )}
          {error && (!panel || draft) && <p role="alert" className="px-2 text-xs text-red-300">{error}</p>}
          {error && !panel && !draft && <button className={button} onClick={() => { setError(''); if (!notesLoaded) showNotes(); }}>Đóng</button>}
        </div>
      )}
      {panel && (
        <aside className="z-20 w-72 shrink-0 space-y-3 overflow-y-auto border-r border-slate-500/40 p-4 text-sm">
          {error && !draft && <p role="alert" className="text-red-500">{error}</p>}
          {panel === 'notes' ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Dấu trang và ghi chú</h2>
                <button className={button} disabled={!currentCfi || !notesLoaded || busy} onClick={() => void save({
                  kind: 'bookmark', note: '', color: defaultColor,
                  location: { kind: 'epub_cfi', cfi: currentCfi, chapter: book.spine.get(currentCfi)?.href },
                })}>Đánh dấu</button>
              </div>
              {!notesLoaded && error && <button className={button} onClick={() => setReload(reload + 1)}>Tải lại</button>}
              {notesLoaded && !annotations.length && <p>Chưa có dấu trang hoặc ghi chú.</p>}
              {annotations.map((annotation) => {
                const kind = annotation.annotation_kind ?? (annotation.note ? 'note' : annotation.quote ? 'highlight' : 'bookmark');
                return (
                  <div key={annotation.id} className="space-y-1 rounded border border-slate-500/40 p-2">
                    <button className="w-full text-left" onClick={() => void jumpToAnnotation(annotation)}>
                      <strong>{labels[kind]}</strong>
                      {annotation.quote && <span className="block break-words">{annotation.quote}</span>}
                      {annotation.note && <span className="block whitespace-pre-wrap break-words">{annotation.note}</span>}
                    </button>
                    <button className={button} disabled={busy} onClick={() => {
                      const location = getLocation(annotation);
                      if (location) setDraft({ id: annotation.id, kind, location, quote: annotation.quote ?? undefined, note: annotation.note ?? '', color: annotation.color ?? defaultColor });
                    }}>Sửa</button>
                    <button className={button} disabled={busy} onClick={() => void remove(annotation.id)}>Xóa</button>
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <label className="block font-semibold">Tìm trong sách
                <input autoFocus className={input} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={ignoreAccents} onChange={(event) => setIgnoreAccents(event.target.checked)} />
                Tìm không dấu
              </label>
              <p role="status">{searching ? 'Đang tìm…' : searchStatus}</p>
              {results.map((match) => (
                <button key={match.cfi} className="block w-full rounded border border-slate-500/40 p-2 text-left hover:bg-emerald-600/15" onClick={() => void jumpToResult(match.cfi)}>
                  <strong className="block truncate text-xs">{chapterTitles.get(match.chapter) ?? match.chapter}</strong>
                  {match.before}<mark className="bg-amber-200 text-slate-900">{match.text}</mark>{match.after}
                </button>
              ))}
            </>
          )}
        </aside>
      )}
    </>
  );
}
