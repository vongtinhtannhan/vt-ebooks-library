import { DOCUMENT_FORMATS } from './formats';
import type { BookFile } from '../types';
import ePub from 'epubjs';
import type Section from 'epubjs/types/section';
import { collectEpubText } from './epub-search';
import { decodeBookText } from './text-decoder';
import { tauriClient } from './tauri-client';

export type ContentChunk = [section: number | null, offset: number, text: string];
export type ContentHitRow = [bookId: string, fileId: string, title: string, format: string, section: number | null, offset: number, highlighted: string];
export type ContentDestination = { section: number | null; offset: number; quote: string };
export type IndexStatus = { running: boolean; indexed: number; failed: number; error?: string };

function addChunks(chunks: ContentChunk[], text: string, section: number | null) {
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 4_000, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(' ', end);
      if (boundary > start + 3_500) end = boundary;
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    const chunk = text.slice(start, end).replace(/[\x01\x02]/g, ' ');
    if (chunk.trim()) chunks.push([section, start, chunk]);
    if (end === text.length) break;
    start = end - 256;
    if (/[\uDC00-\uDFFF]/.test(text[start])) start--;
  }
}

export async function extractBookContent(bytes: Uint8Array, format: string, signal: AbortSignal): Promise<ContentChunk[]> {
  const chunks: ContentChunk[] = [];
  if (format === 'txt') {
    const decoded = decodeBookText(bytes);
    if (decoded.needsEncodingChoice) throw new Error('TXT cần chọn bảng mã.');
    addChunks(chunks, decoded.text, null);
    return chunks;
  }
  let total = 0;
  const addSection = async (text: string, section: number) => {
    total += text.length;
    if (total > 8_000_000) throw new Error('Nội dung sách vượt giới hạn lập chỉ mục.');
    addChunks(chunks, text, section);
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
  };
  if (format === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
    try {
      const document = await task.promise;
      // Sections are page numbers, as the PDF reader counts them.
      for (let number = 1; number <= document.numPages; number++) {
        const content = await (await document.getPage(number)).getTextContent();
        await addSection(content.items.map((item) => ('str' in item ? item.str : '')).join(' '), number);
      }
      return chunks;
    } finally {
      await task.destroy();
    }
  }
  if (format === 'djvu') {
    const { openDjvu } = await import('./djvu');
    const book = await openDjvu(bytes);
    try {
      // Sections are page indexes, as the page reader counts them.
      for (let page = 0; page < book.pages; page++) await addSection(await book.text(page), page);
      return chunks;
    } finally {
      book.close();
    }
  }
  if (DOCUMENT_FORMATS.includes(format)) {
    const { parseDocument } = await import('./document-books');
    for (const [index, section] of parseDocument(format, bytes).sections.entries()) {
      await addSection(section.nodes.map((node) => node.textContent ?? '').join(' ').replace(/\s+/g, ' '), index);
    }
    return chunks;
  }
  if (format === 'mobi' || format === 'azw3') {
    const { initKf8File, initMobiFile } = await import('@lingo-reader/mobi-parser');
    const parser = format === 'azw3' ? await initKf8File(new Uint8Array(bytes)) : await initMobiFile(new Uint8Array(bytes));
    try {
      for (const [index, chapter] of parser.getSpine().entries()) {
        const html = parser.loadChapter(chapter.id)?.html ?? '';
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        parsed.querySelectorAll('script,style').forEach((node) => node.remove());
        await addSection((parsed.body.textContent ?? '').replace(/\s+/g, ' '), index);
      }
      return chunks;
    } finally {
      parser.destroy();
    }
  }
  const book = ePub();
  try {
    await book.open(new Uint8Array(bytes).buffer, 'binary');
    await book.ready;
    const sections: Section[] = [];
    book.spine.each((section: Section) => sections.push(section));
    let size = 0;
    for (const section of sections) {
      signal.throwIfAborted();
      const document = await book.load(section.url) as Document;
      const { text } = collectEpubText(document);
      size += text.length;
      if (size > 8_000_000) throw new Error('Nội dung EPUB vượt giới hạn lập chỉ mục.');
      addChunks(chunks, text, section.index);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return chunks;
  } finally {
    book.destroy();
  }
}

export async function indexLibraryContent(signal: AbortSignal, update: (status: IndexStatus) => void) {
  let indexed = 0;
  let failed = 0;
  let after = '';
  update({ running: true, indexed, failed });
  try {
    while (!signal.aborted) {
      const batch = await tauriClient.content.pending(after);
      if (!batch.length) break;
      for (const [id, format, version, size] of batch) {
        after = id;
        if (signal.aborted) break;
        try {
          if (size > (format === 'txt' ? 8 : 64) * 1024 * 1024) throw new Error('Tệp vượt giới hạn lập chỉ mục.');
          const bytes = DOCUMENT_FORMATS.includes(format)
            ? await tauriClient.reader.readDocument({ id, source_id: '' } as BookFile)
            : await tauriClient.reader.readFileBinary(id);
          signal.throwIfAborted();
          const chunks = await extractBookContent(new Uint8Array(bytes), format, signal);
          signal.throwIfAborted();
          if (await tauriClient.content.replace(id, version, chunks)) indexed++;
        } catch {
          if (!signal.aborted) failed++;
        }
        update({ running: !signal.aborted, indexed, failed });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    update({ running: false, indexed, failed });
  } catch {
    update({ running: false, indexed, failed, error: 'Không cập nhật được chỉ mục nội dung.' });
  }
}

export function parseContentHit(row: ContentHitRow) {
  const [bookId, fileId, title, format, section, offset, text] = row;
  const start = text.indexOf('\x01');
  const end = text.indexOf('\x02', start + 1);
  if (start < 0 || end < 0) return null;
  const quote = text.slice(start + 1, end);
  return {
    bookId, fileId, title, format,
    before: (start > 60 ? '…' : '') + text.slice(Math.max(0, start - 60), start),
    after: text.slice(end + 1, end + 71).replace(/[\x01\x02]/g, '') + (end + 71 < text.length ? '…' : ''),
    destination: { section, offset: offset + start, quote },
  };
}
