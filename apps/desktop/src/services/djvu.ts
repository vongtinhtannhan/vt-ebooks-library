import type { DjvuWord } from './djvu-text';

export interface DjvuBook {
  pages: number;
  /** Page image, counted from 0. */
  render(page: number): Promise<ImageData>;
  text(page: number): Promise<string>;
  /** Where each word sits on the page image, for selecting and copying. */
  layout(page: number): Promise<DjvuWord[][]>;
  close(): void;
}

export async function openDjvu(bytes: Uint8Array): Promise<DjvuBook> {
  const worker = new Worker(new URL('./djvu.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let next = 0;
  const fail = (message: string) => {
    waiting.forEach(({ reject }) => reject(new Error(message)));
    waiting.clear();
  };
  worker.onmessage = ({ data }) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) request?.reject(new Error(`Không đọc được DJVU: ${data.error}`));
    else request?.resolve(data.result as never);
  };
  worker.onerror = () => fail('Trình đọc DJVU gặp lỗi.');
  const ask = <T,>(message: object, transfer: Transferable[] = []) =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, ...message }, transfer);
    });
  const close = () => {
    worker.terminate();
    fail('Đã đóng tài liệu.');
  };

  try {
    const buffer = bytes.slice().buffer;
    const pages = await ask<number>({ type: 'open', buffer }, [buffer]);
    return { pages, close, render: (page) => ask<ImageData>({ type: 'render', page }), text: (page) => ask<string>({ type: 'text', page }), layout: (page) => ask<DjvuWord[][]>({ type: 'layout', page }) };
  } catch (error) {
    close();
    throw error;
  }
}

/** A page as a JPEG, scaled down to `maxWidth`. */
export async function djvuJpeg(image: ImageData, maxWidth: number): Promise<Blob> {
  const full = document.createElement('canvas');
  full.width = image.width;
  full.height = image.height;
  full.getContext('2d')!.putImageData(image, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(maxWidth, image.width);
  canvas.height = Math.round((image.height * canvas.width) / image.width);
  canvas.getContext('2d')!.drawImage(full, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Không dựng được trang DJVU.');
  return blob;
}
