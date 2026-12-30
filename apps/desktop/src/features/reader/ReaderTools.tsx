import { PAGE_FORMATS } from '../../services/formats';
import { useEffect, useState } from 'react';
import { BookA, ScanText, X } from 'lucide-react';
import { extras, type Definition } from '../../services/extras-client';
import { askConfirm } from '../../services/confirm';
import { countsAsReading, localDay } from '../../services/library-extras';
import { vietnameseTts } from '../../services/vietnamese-tts';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useEscape } from '../../services/useEscape';
import { useTr } from '../../services/use-tr';

const TICK_SECONDS = 30;

/** Adds reading time while a book from the library is open and in use. */
export function useReadingClock() {
  const bookId = useLibraryStore((state) => (state.activeTab === 'reader' ? state.activeReadingBook?.book.id : undefined));
  useEffect(() => {
    if (!bookId || bookId === 'external-book') return;
    let lastInput = Date.now();
    const touched = () => { lastInput = Date.now(); };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll'];
    const watched = new Set<Document>();
    const watch = (target: Document) => {
      if (watched.has(target)) return;
      watched.add(target);
      events.forEach((name) => target.addEventListener(name, touched, true));
    };
    // EPUB pages live in iframes whose events never reach the window.
    const watchFrames = () => {
      watch(document);
      document.querySelectorAll('iframe').forEach((frame) => { if (frame.contentDocument) watch(frame.contentDocument); });
    };
    watchFrames();
    const rescan = setInterval(watchFrames, 3000);
    const tick = setInterval(() => {
      if (countsAsReading({ visible: document.visibilityState === 'visible', idleMs: Date.now() - lastInput, speaking: vietnameseTts.speaking })) {
        void extras.addReadingTime(bookId, localDay(), TICK_SECONDS).catch(console.warn);
      }
    }, TICK_SECONDS * 1000);
    return () => {
      clearInterval(rescan);
      clearInterval(tick);
      watched.forEach((target) => events.forEach((name) => target.removeEventListener(name, touched, true)));
    };
  }, [bookId]);
}

function selectedText() {
  const windows: (Window | null)[] = [window, ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentWindow)];
  for (const candidate of windows) {
    const text = candidate?.getSelection()?.toString().trim();
    if (text) return text;
  }
  return '';
}

/** The page currently on screen, as PNG bytes. */
async function pageImage(): Promise<number[] | null> {
  let best: HTMLCanvasElement | HTMLImageElement | null = null;
  let bestArea = 0;
  document.querySelectorAll<HTMLCanvasElement | HTMLImageElement>('canvas, img').forEach((element) => {
    const rect = element.getBoundingClientRect();
    const width = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    // Drawing overlays are transparent and share the page's size; keep the first.
    if (width * height > bestArea) {
      bestArea = width * height;
      best = element;
    }
  });
  const source = best as HTMLCanvasElement | HTMLImageElement | null;
  if (!source) return null;
  const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  // The Windows engine refuses very large pictures.
  const scale = Math.min(1, 2400 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? Array.from(new Uint8Array(await blob.arrayBuffer())) : null;
}

const DICTIONARY_CONSENT = 'vt_dictionary_consent';

export function ReaderTools() {
  const tr = useTr();
  const format = useLibraryStore((state) => state.activeReadingFile?.format.toLowerCase());
  const [panel, setPanel] = useState<'dictionary' | 'ocr' | null>(null);
  const [word, setWord] = useState('');
  const [definitions, setDefinitions] = useState<Definition[] | null>(null);
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  useEscape(() => setPanel(null), panel !== null);

  const lookUp = async (value: string) => {
    if (!value.trim()) return;
    if (localStorage.getItem(DICTIONARY_CONSENT) !== 'yes') {
      if (!(await askConfirm(tr('Từ cần tra sẽ được gửi tới Wiktionary (en.wiktionary.org). Tiếp tục?', 'The word is sent to Wiktionary (en.wiktionary.org). Continue?')))) return;
      localStorage.setItem(DICTIONARY_CONSENT, 'yes');
    }
    setStatus(tr('Đang tra…', 'Looking up…'));
    setDefinitions(null);
    try {
      const found = await extras.lookUp(value);
      setDefinitions(found);
      setStatus(found.length ? '' : tr('Không tìm thấy từ này.', 'No entry found.'));
    } catch (error) {
      setStatus((error as { message?: string }).message ?? String(error));
    }
  };

  const recognize = async () => {
    setPanel('ocr');
    setText('');
    setStatus(tr('Đang nhận dạng chữ…', 'Recognising text…'));
    try {
      const image = await pageImage();
      if (!image) throw new Error(tr('Không tìm thấy trang để nhận dạng.', 'No page to read.'));
      const result = await extras.ocr(image, 'vi');
      setText(result);
      setStatus(result.trim() ? '' : tr('Không đọc được chữ nào trên trang này.', 'No text found on this page.'));
    } catch (error) {
      setStatus((error as { message?: string }).message ?? String(error));
    }
  };

  const button = 'cursor-pointer rounded-full border border-slate-700 bg-slate-900 p-2.5 text-slate-200 shadow-xl hover:bg-slate-800';
  return (
    <div className="fixed bottom-16 left-3 z-[60] flex flex-col items-start gap-2 text-xs">
      {panel && (
        <div role="dialog" aria-label={panel === 'ocr' ? 'OCR' : tr('Tra từ', 'Dictionary')} className="max-h-[60vh] w-80 select-text overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-3 text-slate-200 shadow-2xl">
          <div className="mb-2 flex items-center justify-between">
            <strong>{panel === 'ocr' ? tr('Chữ trên trang', 'Text on this page') : tr('Tra từ', 'Dictionary')}</strong>
            <button onClick={() => setPanel(null)} aria-label={tr('Đóng', 'Close')} className="cursor-pointer"><X className="h-4 w-4" /></button>
          </div>
          {panel === 'dictionary' && (
            <form onSubmit={(event) => { event.preventDefault(); void lookUp(word); }} className="mb-2 flex gap-2">
              <input autoFocus value={word} onChange={(event) => setWord(event.target.value)} maxLength={80} placeholder={tr('Nhập hoặc bôi đen một từ', 'Type or select a word')} className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5" />
              <button type="submit" className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">{tr('Tra', 'Go')}</button>
            </form>
          )}
          {status && <p role="status" className="text-slate-400">{status}</p>}
          {panel === 'dictionary' && definitions?.map((entry, index) => (
            <div key={index} className="mt-2">
              <p className="font-semibold text-emerald-300">{entry.language} · {entry.part_of_speech}</p>
              <ol className="list-decimal pl-4">{entry.meanings.map((meaning, i) => <li key={i}>{meaning}</li>)}</ol>
            </div>
          ))}
          {panel === 'ocr' && text && (
            <>
              <textarea readOnly value={text} rows={10} className="w-full rounded-lg border border-slate-700 bg-slate-800 p-2" />
              <button onClick={() => void navigator.clipboard.writeText(text)} className="mt-2 cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">{tr('Sao chép', 'Copy')}</button>
            </>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <button
          onClick={() => {
            const selection = selectedText().slice(0, 80);
            setPanel('dictionary');
            setStatus('');
            setDefinitions(null);
            if (selection) { setWord(selection); void lookUp(selection); }
          }}
          title={tr('Tra từ điển', 'Dictionary')}
          aria-label={tr('Tra từ điển', 'Dictionary')}
          className={button}
        >
          <BookA className="h-4 w-4" />
        </button>
        {(format === 'pdf' || PAGE_FORMATS.includes(format ?? '')) && (
          <button onClick={() => void recognize()} title={tr('Nhận dạng chữ trang này (OCR)', 'Read text on this page (OCR)')} aria-label="OCR" className={button}>
            <ScanText className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
