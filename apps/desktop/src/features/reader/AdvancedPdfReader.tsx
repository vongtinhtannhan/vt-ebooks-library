import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import { includesText } from '../../services/reading-progress';
import type { BookFile } from '../../types';
import { TtsPlayerBar } from './TtsPlayerBar';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Highlighter,
  PenTool,
  StickyNote,
  Search,
  RotateCcw,
  Eraser,
} from 'lucide-react';

// Bundle the worker with the app so PDF reading works offline and stays version-matched.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface StickyAnnotation {
  id: string;
  page: number;
  x: number;
  y: number;
  note: string;
  color: string;
}

interface DrawingPath {
  page: number;
  color: string;
  size: number;
  points: { x: number; y: number }[];
}

export const AdvancedPdfReader: React.FC = () => {
  const { activeReadingBook, activeReadingFile, closeReader } = useLibraryStore();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const drawingCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const annotationIdsRef = useRef<Map<string, string>>(new Map());
  const annotationSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [numPages, setNumPages] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.2);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageRenderError, setPageRenderError] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState('1');
  const [pageText, setPageText] = useState<{ fileKey: string; page: number; text: string } | null>(null);
  const fileKey = `${activeReadingFile?.id}:${activeReadingFile?.relative_path}`;
  const [saveError, setSaveError] = useState<string | null>(null);

  // Search in PDF
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<number[]>([]);
  const [currentMatchIdx, setCurrentMatchIdx] = useState(0);

  // Annotations & Stylus / Apple Pencil drawing
  const [tool, setTool] = useState<'view' | 'pen' | 'highlight' | 'sticky'>('view');
  const [brushColor, setBrushColor] = useState('#22c55e'); // emerald default
  const [drawings, setDrawings] = useState<DrawingPath[]>([]);
  const [currentStroke, setCurrentStroke] = useState<{ x: number; y: number }[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);

  // Sticky notes
  const [stickyNotes, setStickyNotes] = useState<StickyAnnotation[]>([]);
  const [activeNoteText, setActiveNoteText] = useState('');
  const latestAnnotationsRef = useRef({ drawings, stickyNotes });
  const latestProgressRef = useRef({ file: activeReadingFile, currentPage, scale, numPages });
  latestAnnotationsRef.current = { drawings, stickyNotes };
  latestProgressRef.current = { file: activeReadingFile, currentPage, scale, numPages };

  const saveAnnotationPage = (
    file: BookFile,
    page: number,
    pageDrawings: DrawingPath[],
    pageNotes: StickyAnnotation[],
  ): Promise<void> => {
    const save = async () => {
      const saveRecord = async (type: 'draw' | 'sticky', quote: string, note: string) => {
        const annotation = {
          id: annotationIdsRef.current.get(`${type}:${page}`),
          location: { kind: 'pdf_page' as const, page },
          quote,
          note,
          color: '#22c55e',
        };
        const saved = file.source_id === 'external'
          ? await tauriClient.reader.upsertExternalAnnotation({
              ...annotation,
              file_path: file.relative_path,
            })
          : await tauriClient.reader.upsertAnnotation({
              ...annotation,
              book_file_id: file.id,
            });
        annotationIdsRef.current.set(`${type}:${page}`, saved.id);
      };
      await saveRecord('draw', 'vtebooks-pdf-drawings-v1', JSON.stringify(pageDrawings));
      await saveRecord('sticky', 'vtebooks-pdf-sticky-v1', JSON.stringify(pageNotes));
    };

    const nextSave = annotationSaveQueueRef.current.catch(() => undefined).then(save);
    annotationSaveQueueRef.current = nextSave;
    return nextSave;
  };

  const saveAnnotations = async (file: BookFile, allDrawings: DrawingPath[], allNotes: StickyAnnotation[]) => {
    const pages = new Set([
      ...allDrawings.map((item) => item.page),
      ...allNotes.map((item) => item.page),
      ...Array.from(annotationIdsRef.current.keys()).map((key) => Number(key.split(':')[1])),
    ]);
    for (const page of pages) {
      await saveAnnotationPage(
        file,
        page,
        allDrawings.filter((item) => item.page === page),
        allNotes.filter((item) => item.page === page),
      );
    }
  };

  // 1. Load PDF from Rust backend
  useEffect(() => {
    if (!activeReadingFile) return;

    let isMounted = true;
    annotationIdsRef.current.clear();
    setIsLoading(true);
    setLoadError(null);
    setSaveError(null);
    setPageText(null);
    setPdfDoc(null);

    async function loadPdf() {
      try {
        let bytes: Uint8Array;
        const isExternal =
          activeReadingFile!.source_id === 'external' ||
          activeReadingFile!.relative_path.includes(':') ||
          activeReadingFile!.relative_path.startsWith('\\\\');

        if (isExternal) {
          bytes = await tauriClient.reader.readExternalFileBinary(activeReadingFile!.relative_path);
        } else {
          bytes = await tauriClient.reader.readFileBinary(activeReadingFile!.id);
        }

        if (!isMounted) return;

        const data = new Uint8Array(bytes);
        const loadingTask = pdfjsLib.getDocument({ data });
        loadingTaskRef.current = loadingTask;
        const doc = await loadingTask.promise;

        if (!isMounted) return;
        let startPage = 1;
        const progress = isExternal
          ? await tauriClient.reader.getExternalProgress(activeReadingFile!.relative_path)
          : await tauriClient.reader.getProgress(activeReadingFile!.id);
        if (progress) {
          try {
            const location = JSON.parse(progress.locator_json);
            if (location.kind === 'pdf_page' && Number.isInteger(location.page)) {
              startPage = Math.max(1, Math.min(doc.numPages, location.page));
              if (typeof location.zoom === 'number') setScale(Math.max(0.5, Math.min(3, location.zoom)));
            }
          } catch (_) {}
        }
        // Opened from a content search hit.
        const hit = useLibraryStore.getState().readingDestination?.section;
        if (hit != null) startPage = Math.max(1, Math.min(doc.numPages, hit));
        const annotations = isExternal
          ? await tauriClient.reader.listExternalAnnotations(activeReadingFile!.relative_path)
          : await tauriClient.reader.listAnnotations(activeReadingFile!.id);
        const loadedDrawings: DrawingPath[] = [];
        const loadedNotes: StickyAnnotation[] = [];
        for (const annotation of annotations) {
          try {
            const location = JSON.parse(annotation.locator_json);
            if (location.kind !== 'pdf_page' || !annotation.quote || !annotation.note) continue;
            if (annotation.quote === 'vtebooks-pdf-drawings-v1') {
              loadedDrawings.push(...JSON.parse(annotation.note));
              annotationIdsRef.current.set(`draw:${location.page}`, annotation.id);
            } else if (annotation.quote === 'vtebooks-pdf-sticky-v1') {
              loadedNotes.push(...JSON.parse(annotation.note).map((note: Partial<StickyAnnotation>) => ({ ...note, id: note.id || crypto.randomUUID() })));
              annotationIdsRef.current.set(`sticky:${location.page}`, annotation.id);
            }
          }
          catch (_) {}
        }
        setDrawings(loadedDrawings);
        setStickyNotes(loadedNotes);
        setCurrentPage(startPage);
        setPageInput(String(startPage));
        if (!isMounted) return;
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setPdfDoc(doc);
      } catch (err) {
        console.error('Failed to load PDF:', err);
        if (isMounted) {
          setLoadError(err instanceof Error ? err.message : 'Không thể mở tệp PDF. Tệp có thể bị hỏng, được mã hóa hoặc đã bị di chuyển.');
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadPdf();

    return () => {
      isMounted = false;
      void loadingTaskRef.current?.destroy();
      loadingTaskRef.current = null;
      void pdfDocRef.current?.cleanup();
      pdfDocRef.current = null;
    };
  }, [activeReadingFile?.id]);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (!pdfDoc || !activeReadingFile) return;
    const timer = setTimeout(() => {
      const location = { kind: 'pdf_page' as const, page: currentPage, zoom: scale };
      const percent = numPages ? Math.max(0, Math.min(100, (currentPage / numPages) * 100)) : 0;
      const save = activeReadingFile.source_id === 'external'
        ? tauriClient.reader.saveExternalProgress({ file_path: activeReadingFile.relative_path, location, percent })
        : tauriClient.reader.saveProgress({ book_file_id: activeReadingFile.id, location, percent });
      save.catch((err) => {
        console.warn('Could not save PDF progress:', err);
        setSaveError('Không lưu được vị trí đọc. Hãy thử lại trước khi đóng sách.');
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [pdfDoc, activeReadingFile?.id, currentPage, numPages, scale]);

  useEffect(() => {
    if (!pdfDoc || !activeReadingFile) return;
    const timer = setTimeout(() => {
      void saveAnnotations(activeReadingFile, drawings, stickyNotes)
        .then(() => setSaveError(null))
        .catch((error) => {
          console.warn('Could not save PDF annotations:', error);
          setSaveError('Không lưu được ghi chú. Hãy thử lại trước khi đóng sách.');
        });
    }, 600);
    return () => {
      clearTimeout(timer);
    };
  }, [pdfDoc, activeReadingFile?.id, drawings, stickyNotes]);

  useEffect(() => {
    const fileId = activeReadingFile?.id;
    return () => {
      const progress = latestProgressRef.current;
      const annotations = latestAnnotationsRef.current;
      if (!fileId || progress.file?.id !== fileId) return;
      const location = { kind: 'pdf_page' as const, page: progress.currentPage, zoom: progress.scale };
      const percent = progress.numPages ? Math.max(0, Math.min(100, (progress.currentPage / progress.numPages) * 100)) : 0;
      const saveProgress = progress.file.source_id === 'external'
        ? tauriClient.reader.saveExternalProgress({ file_path: progress.file.relative_path, location, percent })
        : tauriClient.reader.saveProgress({ book_file_id: fileId, location, percent });
      void Promise.all([
        saveProgress,
        saveAnnotations(progress.file, annotations.drawings, annotations.stickyNotes),
      ]).catch((error) => console.warn('Could not flush PDF state while closing:', error));
    };
  }, [activeReadingFile?.id]);

  const handleCloseReader = async () => {
    if (pdfDoc && activeReadingFile) {
      try {
        const location = { kind: 'pdf_page' as const, page: currentPage, zoom: scale };
        const percent = numPages ? Math.max(0, Math.min(100, (currentPage / numPages) * 100)) : 0;
        const saveProgress = activeReadingFile.source_id === 'external'
          ? tauriClient.reader.saveExternalProgress({ file_path: activeReadingFile.relative_path, location, percent })
          : tauriClient.reader.saveProgress({ book_file_id: activeReadingFile.id, location, percent });
        await Promise.all([
          saveProgress,
          saveAnnotations(activeReadingFile, drawings, stickyNotes),
        ]);
      } catch (error) {
        console.warn('Could not save the latest PDF reading state:', error);
        setSaveError('Không lưu được tiến độ hoặc ghi chú. Hãy thử đóng lại sau khi kết nối cơ sở dữ liệu hoạt động.');
        return;
      }
    }
    setSaveError(null);
    closeReader();
  };

  // 2. Render Page on canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;

    let isMounted = true;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayer: pdfjsLib.TextLayer | null = null;

    async function renderPage() {
      try {
        setPageRenderError(null);
        const page = await pdfDoc!.getPage(currentPage);
        if (!isMounted) return;

        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current!;
        // Back the canvas with device pixels so text stays sharp on scaled displays.
        const ratio = window.devicePixelRatio || 1;
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.style.height = `${viewport.height}px`;
        canvas.style.width = `${viewport.width}px`;

        // Resize overlay drawing canvas to exact matching size
        if (drawingCanvasRef.current) {
          drawingCanvasRef.current.height = viewport.height;
          drawingCanvasRef.current.width = viewport.width;
          redrawDrawings(viewport.width, viewport.height);
        }

        const renderContext = {
          canvas,
          viewport: viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        };

        renderTask = page.render(renderContext);
        await renderTask.promise;

        // Extract text content for Vietnamese TTS and Fulltext search
        const textContent = await page.getTextContent();
        const container = textLayerRef.current;
        if (isMounted && container) {
          container.replaceChildren();
          container.style.setProperty('--total-scale-factor', String(scale));
          container.style.setProperty('--scale-round-x', '1px');
          container.style.setProperty('--scale-round-y', '1px');
          textLayer = new pdfjsLib.TextLayer({ textContentSource: textContent, container, viewport });
          await textLayer.render();
        }
        const text = textContent.items.map((item: any) => item.str).join(' ');
        if (isMounted) {
          setPageText({ fileKey, page: currentPage, text: text.normalize('NFC') });
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException' && isMounted) {
          console.error('Render page error:', err);
          setPageRenderError(err instanceof Error ? err.message : 'Không thể dựng trang PDF này.');
        }
      }
    }

    renderPage();

    return () => {
      isMounted = false;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, currentPage, scale, drawings]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLButtonElement) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        setCurrentPage((page) => Math.min(numPages, page + 1));
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        setCurrentPage((page) => Math.max(1, page - 1));
      } else if (event.key === 'Escape') {
        void handleCloseReader();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [numPages, handleCloseReader]);

  const jumpToPage = (event: React.FormEvent) => {
    event.preventDefault();
    const requestedPage = Number.parseInt(pageInput, 10);
    if (!Number.isInteger(requestedPage)) {
      setPageInput(String(currentPage));
      return;
    }
    setCurrentPage(Math.max(1, Math.min(numPages, requestedPage)));
  };

  const redrawDrawings = (_w: number, _h: number) => {
    const dCanvas = drawingCanvasRef.current;
    if (!dCanvas) return;
    const ctx = dCanvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, dCanvas.width, dCanvas.height);

    // Draw saved strokes for this page
    const pageDrawings = drawings.filter((d) => d.page === currentPage);
    for (const stroke of pageDrawings) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.moveTo(stroke.points[0].x * dCanvas.width, stroke.points[0].y * dCanvas.height);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x * dCanvas.width, stroke.points[i].y * dCanvas.height);
      }
      ctx.stroke();
    }
  };

  // Touch / Stylus / Mouse Drawing Handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'view') return;

    const rect = drawingCanvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    if (tool === 'sticky') {
      const noteText = prompt('Nhập nội dung ghi chú dán (Sticky Note):');
      if (noteText && noteText.trim()) {
        setStickyNotes((prev) => [
          ...prev,
          {
          id: crypto.randomUUID(),
            page: currentPage,
            x,
            y,
            note: noteText.trim(),
            color: brushColor,
          },
        ]);
      }
      return;
    }

    setIsDrawing(true);
    setCurrentStroke([{ x, y }]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || tool === 'view' || tool === 'sticky') return;

    const rect = drawingCanvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    const updated = [...currentStroke, { x, y }];
    setCurrentStroke(updated);

    // Live render stroke
    const ctx = drawingCanvasRef.current?.getContext('2d');
    if (ctx && updated.length >= 2) {
      ctx.beginPath();
      ctx.strokeStyle = tool === 'highlight' ? `${brushColor}55` : brushColor;
      ctx.lineWidth = tool === 'highlight' ? 18 : 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const prevPt = updated[updated.length - 2];
      ctx.moveTo(prevPt.x * rect.width, prevPt.y * rect.height);
      ctx.lineTo(x * rect.width, y * rect.height);
      ctx.stroke();
    }
  };

  const handlePointerUp = () => {
    if (isDrawing && currentStroke.length > 0) {
      setDrawings((prev) => [
        ...prev,
        {
          page: currentPage,
          color: tool === 'highlight' ? `${brushColor}55` : brushColor,
          size: tool === 'highlight' ? 18 : 3,
          points: currentStroke,
        },
      ]);
      setIsDrawing(false);
      setCurrentStroke([]);
    }
  };

  // Full-text search inside PDF
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfDoc || !searchQuery.trim()) return;

    const query = searchQuery.trim();
    const matches: number[] = [];

    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const text = textContent.items.map((i: any) => i.str).join(' ');
      if (includesText(text, query)) {
        matches.push(p);
      }
    }

    setSearchMatches(matches);
    if (matches.length > 0) {
      setCurrentPage(matches[0]);
      setCurrentMatchIdx(0);
    } else {
      alert(`Không tìm thấy từ khóa "${searchQuery}" trong tệp PDF này.`);
    }
  };

  const navigateSearchMatch = (direction: -1 | 1) => {
    if (searchMatches.length === 0) return;
    const nextIndex = (currentMatchIdx + direction + searchMatches.length) % searchMatches.length;
    setCurrentMatchIdx(nextIndex);
    setCurrentPage(searchMatches[nextIndex]);
  };

  const currentPageNotes = stickyNotes.filter((n) => n.page === currentPage);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100 select-none">
      {/* Top Header Controls */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4 backdrop-blur-md">
        {/* Left: Back & Title */}
        <div className="flex items-center gap-3 overflow-hidden">
          <button
            onClick={() => void handleCloseReader()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Thư viện</span>
          </button>
          <span className="text-xs font-semibold truncate max-w-xs" title={activeReadingBook?.book.title}>
            {activeReadingBook?.book.title}
          </span>
        </div>

        {/* Center: Vietnamese AI TTS Bar */}
        <div className="flex-1 max-w-md mx-4 flex justify-center">
          <TtsPlayerBar
            getTextToRead={(automatic) => (!automatic && window.getSelection()?.toString()?.trim()) || (pageText?.fileKey === fileKey && pageText.page === currentPage ? pageText.text : '')}
            onNextPage={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
            onPrevPage={() => setCurrentPage((p) => Math.max(1, p - 1))}
            contentKey={`${fileKey}:${currentPage}`}
            contentReady={!isLoading && !pageRenderError && pageText?.fileKey === fileKey && pageText.page === currentPage}
            canAdvance={currentPage < numPages}
          />
        </div>

        {/* Right: Search, Tools, Zoom, Pages */}
        <div className="flex items-center gap-2">
          {/* Search form */}
          <form onSubmit={handleSearch} className="flex items-center gap-1">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm trong PDF..."
                className="w-36 pl-8 pr-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            {searchMatches.length > 0 && (
              <div className="flex items-center gap-0.5">
                <button type="button" onClick={() => navigateSearchMatch(-1)} className="p-1 rounded hover:bg-slate-700" title="Kết quả trước">
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] font-mono text-emerald-400 px-1">
                  {currentMatchIdx + 1}/{searchMatches.length}
                </span>
                <button type="button" onClick={() => navigateSearchMatch(1)} className="p-1 rounded hover:bg-slate-700" title="Kết quả sau">
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </form>

          {/* Stylus / Apple Pencil & Highlight Tools */}
          <div className="flex items-center border border-slate-700 rounded-lg p-0.5 bg-slate-800/80">
            <button
              onClick={() => setTool('view')}
              className={`p-1.5 rounded text-xs cursor-pointer ${
                tool === 'view' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Chế độ xem thông thường"
            >
              Xem
            </button>
            <button
              onClick={() => setTool('pen')}
              className={`p-1.5 rounded text-xs cursor-pointer ${
                tool === 'pen' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Vẽ bút Stylus / Apple Pencil"
            >
              <PenTool className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setTool('highlight')}
              className={`p-1.5 rounded text-xs cursor-pointer ${
                tool === 'highlight' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Highlight màu dạ quang"
            >
              <Highlighter className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setTool('sticky')}
              className={`p-1.5 rounded text-xs cursor-pointer ${
                tool === 'sticky' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Thêm Sticky Note ghi chú"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Color palette */}
          {(tool === 'pen' || tool === 'highlight' || tool === 'sticky') && (
            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-lg border border-slate-700">
              {['#22c55e', '#eab308', '#ef4444', '#3b82f6'].map((c) => (
                <button
                  key={c}
                  onClick={() => setBrushColor(c)}
                  className={`w-4 h-4 rounded-full border cursor-pointer ${
                    brushColor === c ? 'border-white scale-110 ring-1 ring-white' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <button
                onClick={() => setDrawings((prev) => prev.filter((d) => d.page !== currentPage))}
                className="p-1 rounded text-slate-400 hover:text-red-400 cursor-pointer"
                title="Xóa nét vẽ trang này"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Zoom Controls */}
          <div className="flex items-center border border-slate-700 rounded-lg overflow-hidden bg-slate-800">
            <button
              onClick={() => setScale((s) => Math.max(0.7, s - 0.2))}
              className="p-1.5 hover:bg-slate-700 cursor-pointer text-slate-300"
              title="Thu nhỏ"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono text-slate-300">{Math.round(scale * 100)}%</span>
            <button
              onClick={() => setScale((s) => Math.min(2.5, s + 0.2))}
              className="p-1.5 hover:bg-slate-700 cursor-pointer text-slate-300"
              title="Phóng to"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Page Selector */}
          <div className="flex items-center gap-1.5 bg-slate-800 px-2 py-1 rounded-lg border border-slate-700 text-xs">
            <button
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="p-1 disabled:opacity-30 hover:bg-slate-700 rounded cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-emerald-400 font-semibold">{currentPage}</span>
            <span className="text-slate-500">/ {numPages}</span>
            <button
              disabled={currentPage >= numPages}
              onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
              className="p-1 disabled:opacity-30 hover:bg-slate-700 rounded cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {saveError && <div role="alert" className="shrink-0 border-b border-red-800 bg-red-950/80 px-4 py-2 text-center text-xs text-red-200">{saveError}</div>}

      {/* Main Canvas Stage */}
      <main className="flex-1 overflow-auto flex items-center justify-center p-6 bg-slate-950">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center text-slate-400">
            <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
            <p className="text-xs">Đang tải và dựng hình tệp PDF...</p>
          </div>
        ) : loadError ? (
          <div role="alert" className="max-w-lg rounded-xl border border-red-800 bg-red-950/60 p-6 text-center">
            <h2 className="mb-2 text-sm font-semibold text-red-200">Không mở được PDF</h2>
            <p className="mb-4 text-xs leading-5 text-red-100/80">{loadError}</p>
            <button onClick={() => void handleCloseReader()} className="rounded-lg bg-slate-700 px-4 py-2 text-xs text-slate-50 hover:bg-slate-600">
              Quay lại thư viện
            </button>
          </div>
        ) : (
          <div className="relative shadow-2xl rounded-lg overflow-hidden border border-slate-700 bg-white">
            {/* Primary Rendered PDF Canvas */}
            <canvas ref={canvasRef} className="block" />

            {/* Invisible text over the page, so it can be selected and copied */}
            <div ref={textLayerRef} className="textLayer" />

            {/* Overlay Annotation / Stylus Apple Pencil Drawing Canvas */}
            <canvas
              ref={drawingCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`absolute inset-0 ${tool !== 'view' ? 'cursor-crosshair' : 'pointer-events-none'}`}
            />

            {/* Sticky Notes Render */}
            {currentPageNotes.map((note) => (
              <div
                key={note.id}
                className="absolute p-2 rounded-lg shadow-lg text-slate-900 text-xs font-sans max-w-xs border border-amber-300"
                style={{
                  left: `${note.x * 100}%`,
                  top: `${note.y * 100}%`,
                  backgroundColor: '#fef08a', // warm yellow sticky note
                }}
              >
                <div className="flex items-center justify-between pb-1 border-b border-amber-300/60 mb-1">
                  <span className="font-bold text-[10px] text-amber-900 flex items-center gap-1">
                    <StickyNote className="w-3 h-3" /> Ghi chú
                  </span>
                  <button
                    onClick={() => setStickyNotes((prev) => prev.filter((n) => n.id !== note.id))}
                    className="text-amber-900 hover:text-red-700 font-bold ml-2 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <p className="whitespace-pre-wrap">{note.note}</p>
              </div>
            ))}
          </div>
        )}
      </main>

      {!isLoading && !loadError && (
        <footer className="flex shrink-0 items-center justify-center gap-3 border-t border-slate-800 bg-slate-900 px-4 py-2.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            title="Trang trước (← / Page Up)"
          >
            <ChevronLeft className="h-4 w-4" /> Trang trước
          </button>
          <form onSubmit={jumpToPage} className="flex items-center gap-2 text-xs text-slate-300">
            <label htmlFor="pdf-page-number">Trang</label>
            <input
              id="pdf-page-number"
              type="number"
              min={1}
              max={numPages}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-emerald-300 outline-none focus:border-emerald-500"
              aria-label="Số trang PDF"
            />
            <span className="font-mono text-slate-400">/ {numPages}</span>
            <button type="submit" className="rounded-md bg-emerald-700 px-2.5 py-1 text-white hover:bg-emerald-600">Đi</button>
          </form>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => setCurrentPage((page) => Math.min(numPages, page + 1))}
            className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            title="Trang tiếp theo (→ / Page Down)"
          >
            Trang tiếp <ChevronRight className="h-4 w-4" />
          </button>
        </footer>
      )}
      {pageRenderError && <div role="alert" className="shrink-0 border-t border-red-800 bg-red-950/80 px-4 py-2 text-center text-xs text-red-200">Không thể hiển thị trang {currentPage}: {pageRenderError}</div>}
    </div>
  );
};
