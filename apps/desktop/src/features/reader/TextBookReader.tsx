import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  initKf8File,
  initMobiFile,
  type Kf8,
  type Mobi,
} from '@lingo-reader/mobi-parser';
import { ArrowLeft, ChevronLeft, ChevronRight, List, Moon, Sun, Type } from 'lucide-react';
import { tauriClient } from '../../services/tauri-client';
import { chapterPercent } from '../../services/reading-progress';
import { useLibraryStore } from '../../stores/useLibraryStore';
import type { BookFile } from '../../types';
import { TtsPlayerBar } from './TtsPlayerBar';
import { decodeBookText, type TextEncoding } from '../../services/text-decoder';

type ParsedMobiBook = Mobi | Kf8;
type SpineEntry = { id: string };
type TocItem = { label: string; href: string; children?: TocItem[] };
type TocEntry = { label: string; href: string; depth: number };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// MOBI chapters contain untrusted HTML. Extract readable text through DOMParser
// instead of injecting book markup into the application WebView.
function extractChapterText(html: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  document.querySelectorAll('script,style,iframe,object,embed,svg,canvas,template').forEach((node) => node.remove());
  const blockTags = new Set(['ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'P', 'PRE', 'SECTION', 'TR']);

  const visit = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
    if (!(node instanceof Element)) return Array.from(node.childNodes).map(visit).join('');
    if (node.tagName === 'BR' || node.tagName === 'HR') return '\n';
    const content = Array.from(node.childNodes).map(visit).join('');
    return blockTags.has(node.tagName) ? `${content.trim()}\n\n` : content;
  };

  return visit(document.body).replace(/[\t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function flattenToc(items: TocItem[], depth = 0): TocEntry[] {
  return items.flatMap((item) => [
    { label: item.label || 'Mục không tên', href: item.href, depth },
    ...flattenToc(item.children ?? [], depth + 1),
  ]);
}

function isExternalFile(file: BookFile): boolean {
  return file.source_id === 'external'
    || file.relative_path.includes(':')
    || file.relative_path.startsWith('\\\\');
}

export const TextBookReader: React.FC = () => {
  const { activeReadingBook, activeReadingFile, readingDestination, closeReader } = useLibraryStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const matchRef = useRef<HTMLElement>(null);
  const restoreScrollRef = useRef(0);
  const [plainText, setPlainText] = useState('');
  const [bookText, setBookText] = useState('');
  const [loadedChapter, setLoadedChapter] = useState(-1);
  const txtBytesRef = useRef<Uint8Array | null>(null);
  const [textEncoding, setTextEncoding] = useState<TextEncoding>('auto');
  const [needsEncodingChoice, setNeedsEncodingChoice] = useState(false);
  const [parser, setParser] = useState<ParsedMobiBook | null>(null);
  const [spine, setSpine] = useState<SpineEntry[]>([]);
  const [toc, setToc] = useState<TocEntry[]>([]);
  const [currentChapter, setCurrentChapter] = useState(0);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [fontSize, setFontSize] = useState(18);
  const [theme, setTheme] = useState<'dark' | 'light' | 'sepia'>('dark');
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isTxt = activeReadingFile?.format.toLowerCase() === 'txt';
  const displayText = isTxt ? plainText : bookText;
  const matchOffset = isTxt && readingDestination && plainText.startsWith(readingDestination.quote, readingDestination.offset)
    ? readingDestination.offset : -1;
  const matchEnd = matchOffset + (readingDestination?.quote.length ?? 0);
  const pageCount = isTxt ? 1 : spine.length;
  // Assume scrollable until the rendered chapter has been measured.
  const [canScroll, setCanScroll] = useState(true);
  const progressPercent = isTxt
    ? chapterPercent(0, scrollRatio, 1, canScroll)
    : chapterPercent(currentChapter, scrollRatio, pageCount, canScroll || loadedChapter !== currentChapter);
  const currentTocEntry = useMemo(() => toc.find((entry) => {
    const destination = parser?.resolveHref(entry.href);
    return destination?.id === spine[currentChapter]?.id;
  }), [toc, parser, spine, currentChapter]);

  const saveProgress = useCallback(async () => {
    if (!activeReadingFile || needsEncodingChoice || isLoading || error) return;
    const offset = isTxt
      ? Math.round(plainText.length * scrollRatio)
      : currentChapter;
    const location = { kind: 'text_offset' as const, offset: Math.max(0, offset) };
    if (isExternalFile(activeReadingFile)) {
      await tauriClient.reader.saveExternalProgress({
        file_path: activeReadingFile.relative_path,
        location,
        percent: progressPercent,
      });
    } else {
      await tauriClient.reader.saveProgress({
        book_file_id: activeReadingFile.id,
        location,
        percent: progressPercent,
      });
    }
  }, [activeReadingFile, currentChapter, isTxt, plainText.length, progressPercent, scrollRatio, needsEncodingChoice, isLoading, error]);

  const handleCloseReader = useCallback(async () => {
    try {
      await saveProgress();
      setSaveError(null);
      closeReader();
    } catch (saveFailure) {
      console.warn('Could not save the latest reading position:', saveFailure);
      setSaveError('Không lưu được vị trí đọc. Hãy thử lại trước khi đóng sách.');
    }
  }, [closeReader, saveProgress]);

  useEffect(() => {
    if (!activeReadingFile) return;

    let isMounted = true;
    let parserInstance: ParsedMobiBook | null = null;
    const file = activeReadingFile;
    const format = file.format.toLowerCase();
    setIsLoading(true);
    setError(null);
    setSaveError(null);
    setPlainText('');
    setBookText('');
    setLoadedChapter(-1);
    txtBytesRef.current = null;
    setTextEncoding('auto');
    setNeedsEncodingChoice(false);
    setParser(null);
    setSpine([]);
    setToc([]);
    setCurrentChapter(0);
    setScrollRatio(0);

    const readLastProgress = async () => {
      try {
        return isExternalFile(file)
          ? await tauriClient.reader.getExternalProgress(file.relative_path)
          : await tauriClient.reader.getProgress(file.id);
      } catch (progressError) {
        console.warn('Could not load the saved reading position:', progressError);
        return null;
      }
    };

    const loadBook = async () => {
      try {
        const bytes = isExternalFile(file)
          ? await tauriClient.reader.readExternalFileBinary(file.relative_path)
          : await tauriClient.reader.readFileBinary(file.id);
        if (!isMounted) return;

        if (format === 'txt') {
          txtBytesRef.current = new Uint8Array(bytes);
          const decoded = decodeBookText(txtBytesRef.current);
          const text = decoded.text;
          const progress = await readLastProgress();
          let ratio = progress ? clamp(progress.percent / 100, 0, 1) : 0;
          try {
            const location = JSON.parse(progress?.locator_json ?? '{}');
            if (Number.isFinite(location.offset) && text.length > 0) {
              ratio = clamp(location.offset / text.length, 0, 1);
            }
          } catch { /* Use the saved percentage when the locator is malformed. */ }
          if (!isMounted) return;
          restoreScrollRef.current = ratio;
          setScrollRatio(ratio);
          setPlainText(text);
          setNeedsEncodingChoice(decoded.needsEncodingChoice);
          setIsLoading(false);
          return;
        }

        const data = new Uint8Array(bytes);
        // Many .azw files are really Mobipocket, so KF8 falls back to it. PRC uses the same container.
        parserInstance = format === 'azw3'
          ? await initKf8File(data).catch(() => initMobiFile(data))
          : await initMobiFile(data);
        if (!isMounted) {
          parserInstance.destroy();
          parserInstance = null;
          return;
        }
        const bookSpine = parserInstance.getSpine().map((chapter) => ({ id: chapter.id }));
        if (bookSpine.length === 0) throw new Error('Không tìm thấy nội dung trong tệp sách.');
        const bookToc = flattenToc(parserInstance.getToc() as TocItem[]);
        const progress = await readLastProgress();
        let chapterIndex = progress
          ? clamp(Math.floor((progress.percent / 100) * bookSpine.length), 0, bookSpine.length - 1)
          : 0;
        let chapterRatio = progress
          ? clamp((progress.percent / 100) * bookSpine.length - chapterIndex, 0, 1)
          : 0;
        try {
          const location = JSON.parse(progress?.locator_json ?? '{}');
          if (Number.isInteger(location.offset)) {
            chapterIndex = clamp(location.offset, 0, bookSpine.length - 1);
            chapterRatio = progress
              ? clamp((progress.percent / 100) * bookSpine.length - chapterIndex, 0, 1)
              : 0;
          }
        } catch { /* Use the saved percentage when the locator is malformed. */ }
        const hit = useLibraryStore.getState().readingDestination?.section;
        if (hit != null) {
          chapterIndex = clamp(hit, 0, bookSpine.length - 1);
          chapterRatio = 0;
        }
        if (!isMounted) return;
        restoreScrollRef.current = chapterRatio;
        setScrollRatio(chapterRatio);
        setCurrentChapter(chapterIndex);
        setSpine(bookSpine);
        setToc(bookToc);
        setParser(parserInstance);
        setIsLoading(false);
      } catch (loadFailure) {
        console.error('Could not open ebook:', loadFailure);
        parserInstance?.destroy();
        parserInstance = null;
        if (isMounted) {
          setError(loadFailure instanceof Error
            ? `${loadFailure.message} Tệp có thể bị hỏng, được bảo vệ bằng DRM hoặc không đúng định dạng.`
            : 'Không thể mở tệp sách. Tệp có thể bị hỏng hoặc được bảo vệ bằng DRM.');
          setIsLoading(false);
        }
      }
    };

    void loadBook();
    return () => {
      isMounted = false;
      parserInstance?.destroy();
    };
  }, [activeReadingFile?.id, activeReadingFile?.relative_path, activeReadingFile?.format]);

  useEffect(() => {
    if (!parser || !spine[currentChapter]) return;
    try {
      const chapter = parser.loadChapter(spine[currentChapter].id);
      if (!chapter) throw new Error('Không thể tải chương này.');
      setBookText(extractChapterText(chapter.html));
      setLoadedChapter(currentChapter);
    } catch (loadFailure) {
      setError(loadFailure instanceof Error ? loadFailure.message : 'Không thể đọc chương này.');
    }
  }, [parser, spine, currentChapter]);

  useEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement || isLoading || !displayText) return;
    const restore = restoreScrollRef.current;
    scrollElement.scrollTop = restore * Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
    restoreScrollRef.current = 0;
  }, [displayText, isLoading]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || isLoading || !displayText) {
      setCanScroll(true);
      return;
    }
    setCanScroll(element.scrollHeight - element.clientHeight > 1);
  }, [displayText, isLoading, fontSize]);

  useEffect(() => {
    if (!isLoading && matchOffset >= 0) matchRef.current?.scrollIntoView({ block: 'center' });
  }, [isLoading, matchOffset]);

  useEffect(() => {
    if (isLoading || !activeReadingFile || (!isTxt && !parser)) return;
    const timer = window.setTimeout(() => {
      void saveProgress().then(() => setSaveError(null)).catch((saveFailure) => {
        console.warn('Could not save reading progress:', saveFailure);
        setSaveError('Không lưu được vị trí đọc. Hãy thử lại trước khi đóng sách.');
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [activeReadingFile?.id, activeReadingFile?.relative_path, currentChapter, displayText.length, isLoading, isTxt, parser, saveProgress]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void handleCloseReader();
        return;
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLButtonElement || isTxt) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        setScrollRatio(0);
        setCurrentChapter((chapter) => Math.min(Math.max(0, spine.length - 1), chapter + 1));
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        setScrollRatio(0);
        setCurrentChapter((chapter) => Math.max(0, chapter - 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCloseReader, isTxt, spine.length]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const scrollableHeight = element.scrollHeight - element.clientHeight;
    const ratio = scrollableHeight > 0 ? clamp(element.scrollTop / scrollableHeight, 0, 1) : 0;
    restoreScrollRef.current = ratio;
    setScrollRatio(ratio);
  };

  const navigateChapter = (chapter: number) => {
    setScrollRatio(0);
    restoreScrollRef.current = 0;
    setCurrentChapter(clamp(chapter, 0, Math.max(0, spine.length - 1)));
  };

  const jumpToToc = (entry: TocEntry) => {
    const target = parser?.resolveHref(entry.href);
    const index = target ? spine.findIndex((chapter) => chapter.id === target.id) : -1;
    if (index >= 0) navigateChapter(index);
    setIsTocOpen(false);
  };

  const changeTextEncoding = (encoding: TextEncoding) => {
    setTextEncoding(encoding);
    setError(null);
    if (!txtBytesRef.current) return;
    try {
      const decoded = decodeBookText(txtBytesRef.current, encoding);
      setPlainText(decoded.text);
      setNeedsEncodingChoice(decoded.needsEncodingChoice);
      restoreScrollRef.current = scrollRatio;
    } catch {
      setPlainText('');
      setError('Không giải mã được tệp với bảng mã này. Hãy chọn bảng mã khác.');
    }
  };

  return (
    <div className={`fixed inset-0 z-50 flex flex-col ${theme === 'dark' ? 'bg-slate-950 text-slate-100' : theme === 'light' ? 'bg-white text-slate-900' : 'bg-[#fbf0d9] text-[#433422]'}`}>
      <header className={`flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 ${theme === 'dark' ? 'border-slate-800 bg-slate-900/90' : theme === 'light' ? 'border-slate-200 bg-slate-50' : 'border-[#ebd9b4] bg-[#f5e6c8]'}`}>
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={() => void handleCloseReader()} className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium hover:bg-slate-800/40" title="Quay lại thư viện (Esc)">
            <ArrowLeft className="h-4 w-4" /> <span>Thư viện</span>
          </button>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold" title={activeReadingBook?.book.title}>{activeReadingBook?.book.title}</p>
            {!isTxt && spine.length > 0 && <p className="truncate text-[10px] text-slate-400">{currentTocEntry?.label || `Chương ${currentChapter + 1}`}</p>}
          </div>
        </div>

        <div className="flex flex-1 justify-center px-2">
          <TtsPlayerBar
            getTextToRead={(automatic) => (!automatic && window.getSelection()?.toString()?.trim()) || displayText}
            onNextPage={isTxt ? undefined : () => navigateChapter(currentChapter + 1)}
            onPrevPage={isTxt ? undefined : () => navigateChapter(currentChapter - 1)}
            contentKey={`${activeReadingFile?.id}:${activeReadingFile?.relative_path}:${currentChapter}:${textEncoding}`}
            contentReady={!isLoading && !error && !needsEncodingChoice && (isTxt || loadedChapter === currentChapter)}
            canAdvance={!isTxt && currentChapter < spine.length - 1}
            unit={isTxt ? 'văn bản' : 'chương'}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isTxt && <label className="flex items-center gap-1 text-xs">Bảng mã
            <select aria-label="Bảng mã TXT" value={textEncoding} onChange={(event) => changeTextEncoding(event.target.value as TextEncoding)} className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-50">
              <option value="auto">Tự động (Unicode)</option>
              <option value="utf-8">UTF-8</option>
              <option value="utf-16le">UTF-16 LE</option>
              <option value="utf-16be">UTF-16 BE</option>
              <option value="windows-1258">Tiếng Việt (Windows-1258)</option>
              <option value="windows-1252">Tây Âu (Windows-1252)</option>
            </select>
          </label>}
          {!isTxt && toc.length > 0 && <button onClick={() => setIsTocOpen((open) => !open)} className={`rounded-lg p-1.5 ${isTocOpen ? 'bg-emerald-600 text-white' : 'hover:bg-slate-800/40'}`} title="Mục lục"><List className="h-4 w-4" /></button>}
          <div className="flex items-center overflow-hidden rounded-lg border border-slate-700/40">
            <button onClick={() => setFontSize((size) => Math.max(14, size - 1))} className="px-2 py-1 text-xs hover:bg-slate-800/40" title="Giảm cỡ chữ">A−</button>
            <span className="px-1.5 text-[11px] font-mono">{fontSize}</span>
            <button onClick={() => setFontSize((size) => Math.min(30, size + 1))} className="px-2 py-1 text-xs hover:bg-slate-800/40" title="Tăng cỡ chữ">A+</button>
          </div>
          <button onClick={() => setTheme((current) => current === 'dark' ? 'light' : current === 'light' ? 'sepia' : 'dark')} className="rounded-lg p-1.5 hover:bg-slate-800/40" title={`Giao diện: ${theme}`}>
            {theme === 'dark' ? <Moon className="h-4 w-4" /> : theme === 'light' ? <Sun className="h-4 w-4" /> : <Type className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {saveError && <div role="alert" className="shrink-0 border-b border-red-800 bg-red-950/80 px-4 py-2 text-center text-xs text-red-200">{saveError}</div>}
      <div className="relative flex min-h-0 flex-1">
        {isTocOpen && <aside className="z-10 w-72 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-900 p-3">
          <h2 className="mb-3 px-2 text-xs font-bold uppercase tracking-wider text-slate-300">Mục lục</h2>
          <nav className="space-y-1">{toc.map((entry, index) => <button key={`${entry.href}-${index}`} onClick={() => jumpToToc(entry)} className="w-full truncate rounded px-2 py-1.5 text-left text-xs text-slate-300 hover:bg-emerald-600/20 hover:text-emerald-300" style={{ paddingLeft: `${8 + Math.min(entry.depth, 5) * 12}px` }}>{entry.label}</button>)}</nav>
        </aside>}

        <main ref={scrollRef} onScroll={handleScroll} className="min-w-0 flex-1 select-text overflow-y-auto px-5 py-8 sm:px-10" style={{ backgroundColor: theme === 'dark' ? '#020617' : theme === 'light' ? '#ffffff' : '#fbf0d9' }}>
          {isLoading ? <div className="flex h-full flex-col items-center justify-center text-slate-400"><div className="mb-3 h-8 w-8 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /><p className="text-sm">Đang mở sách…</p></div>
            : needsEncodingChoice ? <div role="status" className="mx-auto mt-12 max-w-lg rounded-xl border border-amber-700 bg-slate-900 p-6 text-center text-sm text-amber-200">Tệp sử dụng bảng mã cũ. Chọn bảng mã ở thanh công cụ, ví dụ Tiếng Việt (Windows-1258), để hiển thị và đọc đúng dấu.</div>
            : error ? <div role="alert" className="mx-auto mt-12 max-w-lg rounded-xl border border-red-800 bg-red-950/40 p-6 text-center text-sm text-red-200">{error}</div>
            : <article className="mx-auto max-w-3xl whitespace-pre-wrap break-words font-serif leading-[1.9]" style={{ fontSize: `${fontSize}px` }}>
                {matchOffset >= 0
                  ? <>{displayText.slice(0, matchOffset)}<mark ref={matchRef}>{displayText.slice(matchOffset, matchEnd)}</mark>{displayText.slice(matchEnd)}</>
                  : displayText || 'Chương này không có văn bản có thể hiển thị.'}
              </article>}
        </main>
      </div>

      <footer className={`flex shrink-0 items-center justify-between border-t px-5 py-2 text-[11px] font-mono ${theme === 'dark' ? 'border-slate-800 bg-slate-900 text-slate-400' : theme === 'light' ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-[#ebd9b4] bg-[#f5e6c8] text-[#715c44]'}`}>
        <span>{isTxt ? 'TXT' : `${currentChapter + 1} / ${pageCount || 0}`}</span>
        <div className="flex items-center gap-2">
          {!isTxt && <button disabled={currentChapter <= 0 || isLoading} onClick={() => navigateChapter(currentChapter - 1)} className="rounded px-2 py-1 hover:bg-slate-700/50 disabled:opacity-30" title="Chương trước"><ChevronLeft className="h-4 w-4" /></button>}
          <span>{progressPercent}%</span>
          {!isTxt && <button disabled={currentChapter >= spine.length - 1 || isLoading} onClick={() => navigateChapter(currentChapter + 1)} className="rounded px-2 py-1 hover:bg-slate-700/50 disabled:opacity-30" title="Chương tiếp theo"><ChevronRight className="h-4 w-4" /></button>}
        </div>
      </footer>
    </div>
  );
};
