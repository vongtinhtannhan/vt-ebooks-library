import { useEffect } from 'react';
import { extras } from './extras-client';
import { tauriClient } from './tauri-client';
import { generateCovers, type CoverJob } from './cover-queue';
import { djvuJpeg, openDjvu } from './djvu';
import { rasterMime } from './illustrated-books';
import { useLibraryStore } from '../stores/useLibraryStore';
import type { BookFile } from '../types';

const FAILED_KEY = 'vt_cover_failed';
const WIDTH = 400;

async function toJpeg(canvas: HTMLCanvasElement): Promise<number[]> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Không tạo được ảnh bìa.');
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

/** Page 1 of a PDF. */
async function renderPdf(bytes: ArrayBuffer | Uint8Array): Promise<number[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.min(Math.round(viewport.height), WIDTH * 3);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    return await toJpeg(canvas);
  } finally {
    await task.destroy();
  }
}

/** First page of a comic archive. */
async function renderComic(fileId: string): Promise<number[]> {
  const bytes = await tauriClient.reader.comic({ id: fileId, source_id: '' } as BookFile, 0);
  const mime = rasterMime(new Uint8Array(bytes));
  if (!mime) throw new Error('Trang đầu không phải ảnh.');
  const image = await createImageBitmap(new Blob([bytes], { type: mime }));
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(WIDTH, image.width);
  canvas.height = Math.round((image.height * canvas.width) / image.width);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return toJpeg(canvas);
}

/** Page 1 of a DjVu document. */
async function renderDjvu(bytes: ArrayBuffer | Uint8Array): Promise<number[]> {
  const book = await openDjvu(new Uint8Array(bytes));
  try {
    const blob = await djvuJpeg(await book.render(0), WIDTH);
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  } finally {
    book.close();
  }
}

const render = async (job: CoverJob) => {
  if (job.format === 'pdf') return renderPdf(await tauriClient.reader.readFileBinary(job.fileId));
  if (job.format === 'djvu') return renderDjvu(await tauriClient.reader.readFileBinary(job.fileId));
  return renderComic(job.fileId);
};

/** Gives PDF, DjVu and comic books a cover whenever the library list changes (start-up, scan, import). */
export function useCoverGeneration() {
  useEffect(() => {
    let running = false;
    let again = false;
    let timer: number | undefined;

    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const jobs = (await extras.missingCovers()) ?? [];
        const failed = new Set<string>(JSON.parse(localStorage.getItem(FAILED_KEY) ?? '[]'));
        const done = await generateCovers(jobs, render, extras.saveGeneratedCover, failed);
        localStorage.setItem(FAILED_KEY, JSON.stringify([...failed]));
        if (done) await useLibraryStore.getState().loadBooks();
      } catch (error) {
        console.warn('Could not generate covers:', error);
      } finally {
        running = false;
        if (again) {
          again = false;
          schedule();
        }
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), 1500);
    };

    schedule();
    const stop = useLibraryStore.subscribe((state, previous) => {
      if (state.books !== previous.books) schedule();
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);
}
