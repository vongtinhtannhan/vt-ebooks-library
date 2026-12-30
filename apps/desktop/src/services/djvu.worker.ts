import DjVuDocument from '../vendor/djvujs/DjVuDocument';
import { djvuTextLines } from './djvu-text';

// Decoding a page can take seconds, so it happens off the UI thread.
const scope = self as unknown as {
  onmessage: (event: MessageEvent) => void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
let book: DjVuDocument | null = null;

scope.onmessage = async ({ data }) => {
  const { id, type, buffer, page } = data;
  try {
    if (type === 'open') {
      book = new DjVuDocument(buffer);
      scope.postMessage({ id, result: book.getPagesQuantity() });
      return;
    }
    // DjVu.js counts pages from 1.
    const found = await book!.getPage(page + 1);
    if (type === 'text') {
      scope.postMessage({ id, result: found.getText() });
      return;
    }
    if (type === 'layout') {
      const zone = found.getPageTextZone();
      // The text boxes are not rotated with the picture, so rotated pages get none.
      const usable = zone && found.text && ![2, 5, 6].includes(found.info.flags);
      scope.postMessage({ id, result: usable ? djvuTextLines(zone, found.text!.utf8array, found.info.height) : [] });
      return;
    }
    const image = found.getImageData();
    scope.postMessage({ id, result: image }, [image.data.buffer]);
  } catch (error) {
    scope.postMessage({ id, error: String((error as { message?: string }).message ?? error) });
  }
};
