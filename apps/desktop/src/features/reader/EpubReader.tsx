import React, { useEffect, useRef, useState } from 'react';
import ePub, { Book as EPubBook, Rendition } from 'epubjs';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  List,
  Type,
  Sun,
  Moon,
  Bookmark,
} from 'lucide-react';

export const EpubReader: React.FC = () => {
  const { activeReadingBook, activeReadingFile, closeReader } = useLibraryStore();
  const viewerRef = useRef<HTMLDivElement>(null);

  const [bookInstance, setBookInstance] = useState<EPubBook | null>(null);
  const [rendition, setRendition] = useState<Rendition | null>(null);
  const [toc, setToc] = useState<any[]>([]);
  const [isTocOpen, setIsTocOpen] = useState(false);
  const [fontSize, setFontSize] = useState<number>(100);
  const [theme, setTheme] = useState<'dark' | 'light' | 'sepia'>('dark');
  const [currentPercent, setCurrentPercent] = useState<number>(0);
  const [currentLocationStr, setCurrentLocationStr] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!activeReadingFile || !viewerRef.current) return;

    let isMounted = true;
    setIsLoading(true);
    setErrorMsg(null);

    async function initReader() {
      try {
        // 1. Fetch file binary from Rust backend
        const bytes = await tauriClient.reader.readFileBinary(activeReadingFile!.id);
        if (!isMounted) return;

        const arrayBuffer = new Uint8Array(bytes).buffer;
        const book = ePub(arrayBuffer);
        setBookInstance(book);

        // Load TOC
        book.loaded.navigation.then((nav) => {
          if (isMounted) setToc(nav.toc);
        });

        // 2. Fetch last reading progress if available
        const lastProgress = await tauriClient.reader.getProgress(activeReadingFile!.id);

        let initialLocation: string | undefined = undefined;
        if (lastProgress) {
          try {
            const loc = JSON.parse(lastProgress.locator_json);
            if (loc.cfi) {
              initialLocation = loc.cfi;
            }
          } catch (_) {}
        }

        // 3. Render into DOM
        const rend = book.renderTo(viewerRef.current!, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          spread: 'auto',
        });

        // Apply theme styles
        rend.themes.register('dark', {
          body: { background: '#0f172a !important', color: '#f1f5f9 !important' },
          p: { 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.7 !important' },
        });
        rend.themes.register('light', {
          body: { background: '#ffffff !important', color: '#0f172a !important' },
          p: { 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.7 !important' },
        });
        rend.themes.register('sepia', {
          body: { background: '#fbf0d9 !important', color: '#433422 !important' },
          p: { 'font-family': 'Inter, system-ui, sans-serif !important', 'line-height': '1.7 !important' },
        });

        rend.themes.select('dark');

        await rend.display(initialLocation);

        rend.on('relocated', (location: any) => {
          if (!isMounted) return;
          const cfi = location.start.cfi;
          setCurrentLocationStr(location.start.displayed?.page ? `Page ${location.start.displayed.page}` : '');

          if (book.locations.length()) {
            const percent = book.locations.percentageFromCfi(cfi);
            setCurrentPercent(Math.round(percent * 100));
          }

          // Save progress debounced
          tauriClient.reader
            .saveProgress({
              book_file_id: activeReadingFile!.id,
              location: { kind: 'epub_cfi', cfi },
              percent: 0,
            })
            .catch(() => {});
        });

        if (isMounted) {
          setRendition(rend);
          setIsLoading(false);
        }

        // Generate locations for percent calculation
        book.ready.then(() => {
          book.locations.generate(1024);
        });
      } catch (err: any) {
        console.error('EPUB load error:', err);
        if (isMounted) {
          setErrorMsg(err?.message || 'Failed to open book file.');
          setIsLoading(false);
        }
      }
    }

    initReader();

    return () => {
      isMounted = false;
      if (rendition) {
        rendition.destroy();
      }
    };
  }, [activeReadingFile?.id]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        rendition?.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        rendition?.prev();
      } else if (e.key === 'Escape') {
        closeReader();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rendition, closeReader]);

  const changeFontSize = (delta: number) => {
    const nextSize = Math.max(70, Math.min(200, fontSize + delta));
    setFontSize(nextSize);
    rendition?.themes.fontSize(`${nextSize}%`);
  };

  const changeTheme = (newTheme: 'dark' | 'light' | 'sepia') => {
    setTheme(newTheme);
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
            onClick={closeReader}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800/40 cursor-pointer"
            title="Back to Library (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Library</span>
          </button>
          <span className="text-xs font-semibold truncate max-w-sm">
            {activeReadingBook?.book.title}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* TOC Button */}
          <button
            onClick={() => setIsTocOpen(!isTocOpen)}
            className={`p-1.5 rounded-lg text-xs cursor-pointer ${
              isTocOpen ? 'bg-emerald-600 text-white' : 'hover:bg-slate-800/40'
            }`}
            title="Table of Contents"
          >
            <List className="w-4 h-4" />
          </button>

          {/* Font Controls */}
          <div className="flex items-center border border-slate-700/40 rounded-lg overflow-hidden">
            <button
              onClick={() => changeFontSize(-10)}
              className="px-2 py-1 text-xs hover:bg-slate-800/40 cursor-pointer"
              title="Decrease font size"
            >
              A-
            </button>
            <span className="px-1.5 text-[11px] font-mono">{fontSize}%</span>
            <button
              onClick={() => changeFontSize(10)}
              className="px-2 py-1 text-xs hover:bg-slate-800/40 cursor-pointer"
              title="Increase font size"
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
              title="Dark Theme"
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => changeTheme('light')}
              className={`p-1.5 rounded-lg text-xs cursor-pointer ${
                theme === 'light' ? 'bg-slate-300 text-slate-900' : 'hover:bg-slate-800/40'
              }`}
              title="Light Theme"
            >
              <Sun className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => changeTheme('sepia')}
              className={`p-1.5 rounded-lg text-xs cursor-pointer font-serif ${
                theme === 'sepia' ? 'bg-[#ebd9b4] text-[#433422]' : 'hover:bg-slate-800/40'
              }`}
              title="Sepia Theme"
            >
              S
            </button>
          </div>
        </div>
      </div>

      {/* Main Reading Stage */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Table of Contents Sidebar */}
        {isTocOpen && (
          <div
            className={`w-72 border-r overflow-y-auto p-4 z-20 shrink-0 ${
              theme === 'dark'
                ? 'bg-slate-950 border-slate-800'
                : theme === 'light'
                ? 'bg-slate-50 border-slate-200'
                : 'bg-[#f5e6c8] border-[#ebd9b4]'
            }`}
          >
            <h4 className="text-xs font-bold uppercase tracking-wider mb-3">Contents</h4>
            <div className="space-y-1">
              {toc.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    rendition?.display(item.href);
                    setIsTocOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded text-xs hover:bg-emerald-600/20 hover:text-emerald-400 truncate cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* EPUB Render Container */}
        <div className="relative flex-1 h-full w-full flex items-center justify-center overflow-hidden">
          {isLoading && (
            <div className="flex flex-col items-center justify-center text-slate-400">
              <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
              <p className="text-sm">Preparing book reader...</p>
            </div>
          )}

          {errorMsg && (
            <div className="p-6 rounded-xl bg-red-950/40 border border-red-800/60 text-red-200 max-w-md text-center">
              <p className="font-semibold text-sm mb-1">Failed to read book</p>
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
            className="absolute left-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-800/50 hover:bg-slate-800 text-slate-300 hover:text-white backdrop-blur-xs transition-colors cursor-pointer"
            title="Previous page (Left Arrow)"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            onClick={() => rendition?.next()}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-800/50 hover:bg-slate-800 text-slate-300 hover:text-white backdrop-blur-xs transition-colors cursor-pointer"
            title="Next page (Right Arrow)"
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
