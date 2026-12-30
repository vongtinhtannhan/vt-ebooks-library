import React, { useCallback, useEffect, useRef, useState } from 'react';
import ePub, { Book as EPubBook, Rendition } from 'epubjs';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import { epubPercent } from '../../services/reading-progress';
import { TtsPlayerBar } from './TtsPlayerBar';
import { EpubReaderTools } from './EpubReaderTools';
import { searchEpubSection } from '../../services/epub-search';
import { getVisibleEpubText, getSelectedEpubText } from '../../services/epub-visible-text';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  List,
  Sun,
  Moon,
  Bookmark,
  Search,
  ArrowDownUp,
} from 'lucide-react';

type ReadingTheme = 'dark' | 'light' | 'sepia';
type ReadingFlow = 'paginated' | 'scrolled-doc';
const preferenceKey = 'vt-epub-reader-preferences';

function readPreferences(): { fontSize: number; theme: ReadingTheme; flow: ReadingFlow } {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}') ?? {};
    return {
      fontSize: typeof saved.fontSize === 'number' ? Math.min(200, Math.max(70, saved.fontSize)) : 100,
      theme: saved.theme === 'light' || saved.theme === 'sepia' ? saved.theme : 'dark',
      flow: saved.flow === 'scrolled-doc' ? 'scrolled-doc' : 'paginated',
    };
  } catch {
    return { fontSize: 100, theme: 'dark', flow: 'paginated' };
  }
}

export const EpubReader: React.FC = () => {
  const { activeReadingBook, activeReadingFile, readingDestination, closeReader } = useLibraryStore();
  const viewerRef = useRef<HTMLDivElement>(null);
  const flushProgressRef = useRef<(() => Promise<void>) | null>(null);

  const [bookInstance, setBookInstance] = useState<EPubBook | null>(null);
  const [rendition, setRendition] = useState<Rendition | null>(null);
  const [toc, setToc] = useState<any[]>([]);
  const [panel, setPanel] = useState<'toc' | 'notes' | 'search' | null>(null);
  const [{ fontSize, theme, flow }, setPreferences] = useState(readPreferences);
  useEffect(() => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify({ fontSize, theme, flow }));
    } catch (error) {
      console.warn('Could not store EPUB reader preferences:', error);
    }
  }, [fontSize, theme, flow]);
  const [currentPercent, setCurrentPercent] = useState<number>(0);
  const [currentLocationStr, setCurrentLocationStr] = useState<string>('');
  const [currentCfi, setCurrentCfi] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pageKey, setPageKey] = useState('');
  const [readPage, setReadPage] = useState<{ key: string; text: string; atEnd: boolean } | null>(null);

  const handleCloseReader = useCallback(async () => {
    const flushProgress = flushProgressRef.current;
    try {
      await flushProgress?.();
    } catch (error) {
      console.warn('Could not save the latest EPUB reading position:', error);
      setSaveError('Không lưu được vị trí đọc. Hãy thử đóng lại sau khi kết nối cơ sở dữ liệu hoạt động.');
      return;
    }
    if (flushProgressRef.current === flushProgress) closeReader();
  }, [closeReader]);

  useEffect(() => {
    if (!activeReadingFile || !viewerRef.current) return;
    const file = activeReadingFile;
    const isExternal = file.source_id === 'external';

    let isMounted = true;
    let createdBook: EPubBook | null = null;
    let createdRendition: Rendition | null = null;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    let latestCfi: string | null = null;
    let latestPercent = 0;
    let savedCfi: string | null = null;
    let pendingProgress = Promise.resolve();
    const flushProgress = () => {
      if (saveTimer) clearTimeout(saveTimer);
      const cfi = latestCfi;
      const percent = latestPercent;
      pendingProgress = pendingProgress.catch(() => {}).then(async () => {
        if (!cfi || cfi === savedCfi) return;
        const location = { kind: 'epub_cfi' as const, cfi };
        if (isExternal) {
          await tauriClient.reader.saveExternalProgress({ file_path: file.relative_path, location, percent });
        } else {
          await tauriClient.reader.saveProgress({ book_file_id: file.id, location, percent });
        }
        savedCfi = cfi;
      });
      return pendingProgress;
    };
    flushProgressRef.current = flushProgress;
    setIsLoading(true);
    setErrorMsg(null);
    setSaveError(null);
    setReadPage(null);
    setPageKey('');
    setRendition(null);
    setBookInstance(null);
    setCurrentCfi('');
    setCurrentPercent(0);
    setCurrentLocationStr('');
    setToc([]);

    async function initReader() {
      try {
        // 1. Fetch file binary from Rust backend (either catalog file or external file from Windows)
        const bytes = isExternal
          ? await tauriClient.reader.readExternalFileBinary(file.relative_path)
          : await tauriClient.reader.readFileBinary(file.id);

        if (!isMounted) return;

        const arrayBuffer = new Uint8Array(bytes).buffer;
        const book = ePub(arrayBuffer);
        createdBook = book;
        setBookInstance(book);

        // Load TOC
        book.loaded.navigation.then((nav) => {
          if (isMounted) setToc(nav.toc);
        }).catch((error) => {
          console.warn('Could not load EPUB table of contents:', error);
        });

        // 2. Restore the last position for both catalog and Windows-opened files.
        let initialLocation: string | undefined = undefined;
        const lastProgress = isExternal
          ? await tauriClient.reader.getExternalProgress(file.relative_path)
          : await tauriClient.reader.getProgress(file.id);
        if (!isMounted) return;
        if (lastProgress) {
          latestPercent = Math.max(0, Math.min(100, lastProgress.percent));
          setCurrentPercent(Math.round(latestPercent));
          try {
            const loc = JSON.parse(lastProgress.locator_json);
            if (typeof loc?.cfi === 'string' && loc.cfi.startsWith('epubcfi(')) initialLocation = loc.cfi;
          } catch (_) {}
        }

        // 3. Render into DOM
        const rend = book.renderTo(viewerRef.current!, {
          width: '100%',
          height: '100%',
          flow,
          spread: 'auto',
        });
        createdRendition = rend;

        // Apply theme styles with Vietnamese-supporting fonts (Segoe UI, Roboto, Arial)
        const fontRule = "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Roboto', 'Arial', sans-serif !important";
        rend.themes.register('dark', {
          body: { background: '#0f172a !important', color: '#f1f5f9 !important', 'font-family': fontRule },
          'p, div, span, h1, h2, h3, h4, h5, h6, li, a': {
            'font-family': fontRule,
            'line-height': '1.8 !important',
          },
        });
        rend.themes.register('light', {
          body: { background: '#ffffff !important', color: '#0f172a !important', 'font-family': fontRule },
          'p, div, span, h1, h2, h3, h4, h5, h6, li, a': {
            'font-family': fontRule,
            'line-height': '1.8 !important',
          },
        });
        rend.themes.register('sepia', {
          body: { background: '#fbf0d9 !important', color: '#433422 !important', 'font-family': fontRule },
          'p, div, span, h1, h2, h3, h4, h5, h6, li, a': {
            'font-family': fontRule,
            'line-height': '1.8 !important',
          },
        });

        rend.themes.select(theme);
        rend.themes.fontSize(`${fontSize}%`);

        await book.ready;
        if (!isMounted) return;
        await book.locations.generate(1024);
        if (!isMounted) return;
        let contentMatch: string | undefined;
        if (readingDestination?.section != null) {
          const section = book.spine.get(readingDestination.section);
          if (section) {
            const [match] = await searchEpubSection(book, section, readingDestination.quote, false, 1, readingDestination.offset)
              .catch(() => []);
            contentMatch = match?.cfi;
            initialLocation = contentMatch ?? section.href;
          }
        }
        if (!isMounted) return;
        rend.on('relocated', (location: any) => {
          if (!isMounted) return;
          const cfi = location.start.cfi;
          latestCfi = cfi;
          setCurrentCfi(cfi);
          setCurrentLocationStr(location.start.displayed?.page ? `Trang ${location.start.displayed.page}` : '');
          const key = `${cfi}:${location.end.cfi}`;
          setPageKey(key);
          try {
            setReadPage({ key, text: getVisibleEpubText(rend, cfi, location.end.cfi), atEnd: location.atEnd });
          } catch (error) {
            console.warn('Could not extract visible EPUB text:', error);
            setReadPage({ key, text: '', atEnd: location.atEnd });
          }

          if (book.locations.length()) {
            const percent = book.locations.percentageFromCfi(cfi);
            if (Number.isFinite(percent)) latestPercent = epubPercent(percent, location.atEnd);
            setCurrentPercent(Math.round(latestPercent));
          } else if (typeof location.start.percentage === 'number') {
            latestPercent = epubPercent(location.start.percentage, location.atEnd);
            setCurrentPercent(Math.round(latestPercent));
          }

          if (saveTimer) clearTimeout(saveTimer);
          saveTimer = setTimeout(() => {
            void flushProgress().catch((err) => console.warn('Could not save EPUB progress:', err));
          }, 500);
        });

        if (initialLocation && !book.spine.get(initialLocation)) initialLocation = undefined;
        await rend.display(initialLocation).catch((error) => {
          if (!initialLocation) throw error;
          return rend.display(book.spine.get(initialLocation)?.href);
        });
        if (isMounted && contentMatch) {
          rend.annotations.underline(contentMatch, {}, undefined, 'vt-content-match', { stroke: '#f59e0b', 'stroke-width': '2' });
        }

        if (isMounted) {
          setRendition(rend);
          setIsLoading(false);
        }

      } catch (err: any) {
        console.error('EPUB load error:', err);
        if (isMounted) {
          setErrorMsg(err?.message || 'Không mở được tệp sách.');
          setIsLoading(false);
        }
      }
    }

    initReader();

    return () => {
      isMounted = false;
      flushProgressRef.current = null;
      void flushProgress().catch((error) => console.warn('Could not save EPUB progress:', error));
      createdRendition?.destroy();
      createdBook?.destroy();
    };
  }, [activeReadingFile?.id, activeReadingFile?.relative_path, readingDestination]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('input, textarea, select, button, [contenteditable]')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        rendition?.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        rendition?.prev();
      } else if (e.key === 'Escape') {
        void handleCloseReader();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    rendition?.on('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      rendition?.off('keydown', handleKeyDown);
    };
  }, [rendition, handleCloseReader]);

  const changeFontSize = (delta: number) => {
    const nextSize = Math.max(70, Math.min(200, fontSize + delta));
    if (nextSize === fontSize) return;
    setPreferences((previous) => ({ ...previous, fontSize: nextSize }));
    rendition?.themes.fontSize(`${nextSize}%`);
    if (rendition && currentCfi) {
      setReadPage(null);
      void rendition.display(currentCfi).catch(console.warn);
    }
  };

  const changeTheme = (newTheme: ReadingTheme) => {
    setPreferences((previous) => ({ ...previous, theme: newTheme }));
    rendition?.themes.select(newTheme);
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col transition-colors duration-200 ${
        theme === 'dark'
          ? 'bg-slate-900 text-slate-100'
          : theme === 'light'
          ? 'bg-white text-slate-900'
          : 'bg-[#fbf0d9] text-[#433422]'
      }`}
    >
      {/* Top Controls Toolbar */}
      <div
        className={`flex items-center justify-between px-4 py-2.5 border-b select-none ${
          theme === 'dark'
            ? 'border-slate-800 bg-slate-950/90'
            : theme === 'light'
            ? 'border-slate-200 bg-slate-50'
            : 'border-[#ebd9b4] bg-[#f5e6c8]'
        }`}
      >
        <div className="flex items-center gap-3 overflow-hidden">
          <button
            onClick={() => void handleCloseReader()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800/40 cursor-pointer"
            title="Quay lại thư viện (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Thư viện</span>
          </button>
          <span className="text-xs font-semibold truncate max-w-sm">
            {activeReadingBook?.book.title}
          </span>
        </div>

        {/* Vietnamese AI TTS Audiobook Bar */}
        <div className="flex-1 max-w-md mx-4 flex justify-center">
          <TtsPlayerBar
            getTextToRead={(automatic) => {
              if (!automatic && rendition) {
                const contents = rendition.getContents();
                const selection = getSelectedEpubText(Array.isArray(contents) ? contents : [contents]);
                if (selection) return selection;
              }
              return readPage?.key === pageKey ? readPage.text : '';
            }}
            onNextPage={() => rendition?.next()}
            onPrevPage={() => rendition?.prev()}
            contentKey={`${activeReadingFile?.id}:${activeReadingFile?.relative_path}:${pageKey}`}
            contentReady={!isLoading && readPage?.key === pageKey}
            canAdvance={!!readPage && !readPage.atEnd}
          />
        </div>

        <div className="flex items-center gap-2">
          {/* TOC Button */}
          <button
            onClick={() => setPanel(panel === 'toc' ? null : 'toc')}
            className={`p-1.5 rounded-lg text-xs cursor-pointer ${
              panel === 'toc' ? 'bg-emerald-600 text-white' : 'hover:bg-slate-800/40'
            }`}
            title="Mục lục"
            aria-pressed={panel === 'toc'}
          >
            <List className="w-4 h-4" />
          </button>
          <button className="rounded-lg p-1.5 hover:bg-emerald-600/20" disabled={!rendition} title="Dấu trang và ghi chú" aria-label="Dấu trang và ghi chú" aria-pressed={panel === 'notes'} onClick={() => setPanel(panel === 'notes' ? null : 'notes')}>
            <Bookmark className="h-4 w-4" />
          </button>
          <button className="rounded-lg p-1.5 hover:bg-emerald-600/20" disabled={!rendition} title="Tìm trong sách" aria-label="Tìm trong sách" aria-pressed={panel === 'search'} onClick={() => setPanel(panel === 'search' ? null : 'search')}>
            <Search className="h-4 w-4" />
          </button>
          <button className="rounded-lg p-1.5 hover:bg-emerald-600/20" disabled={!rendition} title="Chế độ cuộn" aria-label="Chế độ cuộn" aria-pressed={flow === 'scrolled-doc'} onClick={() => {
            const nextFlow = flow === 'paginated' ? 'scrolled-doc' : 'paginated';
            setReadPage(null);
            rendition?.flow(nextFlow);
            setPreferences((previous) => ({ ...previous, flow: nextFlow }));
          }}>
            <ArrowDownUp className="h-4 w-4" />
          </button>

          {/* Font Controls */}
          <div className="flex items-center border border-slate-700/40 rounded-lg overflow-hidden">
            <button
              onClick={() => changeFontSize(-10)}
              className="px-2 py-1 text-xs hover:bg-slate-800/40 cursor-pointer"
              title="Giảm cỡ chữ"
            >
              A-
            </button>
            <span className="px-1.5 text-[11px] font-mono">{fontSize}%</span>
            <button
              onClick={() => changeFontSize(10)}
              className="px-2 py-1 text-xs hover:bg-slate-800/40 cursor-pointer"
              title="Tăng cỡ chữ"
            >
              A+
            </button>
          </div>

          {/* Theme Switcher */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => changeTheme('dark')}
              className={`p-1.5 rounded-lg text-xs cursor-pointer ${
                theme === 'dark' ? 'bg-slate-800 text-emerald-400' : 'hover:bg-slate-800/40'
              }`}
              title="Giao diện tối"
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => changeTheme('light')}
              className={`p-1.5 rounded-lg text-xs cursor-pointer ${
                theme === 'light' ? 'bg-slate-300 text-slate-900' : 'hover:bg-slate-800/40'
              }`}
              title="Giao diện sáng"
            >
              <Sun className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => changeTheme('sepia')}
              className={`p-1.5 rounded-lg text-xs cursor-pointer font-serif ${
                theme === 'sepia' ? 'bg-[#ebd9b4] text-[#433422]' : 'hover:bg-slate-800/40'
              }`}
              title="Giao diện giấy vàng"
            >
              S
            </button>
          </div>
        </div>
      </div>

      {saveError && <div role="alert" className="shrink-0 border-b border-red-800 bg-red-950/80 px-4 py-2 text-center text-xs text-red-200">{saveError}</div>}

      {/* Main Reading Stage */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Table of Contents Sidebar */}
        {panel === 'toc' && (
          <div
            className={`w-72 border-r overflow-y-auto p-4 z-20 shrink-0 ${
              theme === 'dark'
                ? 'bg-slate-950 border-slate-800'
                : theme === 'light'
                ? 'bg-slate-50 border-slate-200'
                : 'bg-[#f5e6c8] border-[#ebd9b4]'
            }`}
          >
            <h4 className="text-xs font-bold uppercase tracking-wider mb-3">Mục lục</h4>
            <div className="space-y-1">
              {toc.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    rendition?.display(item.href);
                    setPanel(null);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded text-xs hover:bg-emerald-600/20 hover:text-emerald-400 truncate cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {bookInstance && rendition && activeReadingFile && (
          <EpubReaderTools
            key={activeReadingFile.id + activeReadingFile.relative_path}
            book={bookInstance}
            rendition={rendition}
            file={activeReadingFile}
            currentCfi={currentCfi}
            panel={panel === 'toc' ? null : panel}
            showNotes={() => setPanel('notes')}
            toc={toc}
          />
        )}

        {/* EPUB Render Container */}
        <div className="relative flex-1 h-full w-full flex items-center justify-center overflow-hidden">
          {isLoading && (
            <div className="flex flex-col items-center justify-center text-slate-400">
              <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
              <p className="text-sm">Đang chuẩn bị trình đọc…</p>
            </div>
          )}

          {errorMsg && (
            <div className="p-6 rounded-xl bg-red-950/40 border border-red-800/60 text-red-200 max-w-md text-center">
              <p className="font-semibold text-sm mb-1">Không đọc được sách</p>
              <p className="text-xs text-red-400">{errorMsg}</p>
            </div>
          )}

          <div
            ref={viewerRef}
            className={`w-full h-full max-w-4xl mx-auto px-8 transition-opacity duration-300 ${
              isLoading || errorMsg ? 'opacity-0' : 'opacity-100'
            }`}
          />

          {/* Navigation Click Hotspots */}
          <button
            onClick={() => rendition?.prev()}
            className="absolute left-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-800/50 hover:bg-slate-800 text-slate-300 hover:text-slate-50 backdrop-blur-xs transition-colors cursor-pointer"
            title="Trang trước (←)"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            onClick={() => rendition?.next()}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-800/50 hover:bg-slate-800 text-slate-300 hover:text-slate-50 backdrop-blur-xs transition-colors cursor-pointer"
            title="Trang tiếp theo (→)"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Bottom Progress Bar */}
      <div
        className={`flex items-center justify-between px-6 py-1.5 border-t text-[11px] font-mono select-none ${
          theme === 'dark'
            ? 'border-slate-800/80 bg-slate-950 text-slate-400'
            : theme === 'light'
            ? 'border-slate-200 bg-slate-100 text-slate-600'
            : 'border-[#ebd9b4] bg-[#f5e6c8] text-[#715c44]'
        }`}
      >
        <span>{currentLocationStr}</span>
        <span>{currentPercent > 0 ? `${currentPercent}%` : ''}</span>
      </div>
    </div>
  );
};
