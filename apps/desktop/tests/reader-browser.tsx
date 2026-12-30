import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ePub from 'epubjs';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { TtsPlayerBar } from '../src/features/reader/TtsPlayerBar';
import { EpubReaderTools } from '../src/features/reader/EpubReaderTools';
import { IllustratedBookReader } from '../src/features/reader/IllustratedBookReader';
import { vietnameseTts } from '../src/services/vietnamese-tts';
import { getVisibleEpubText } from '../src/services/epub-visible-text';
import { searchEpubSection } from '../src/services/epub-search';
import { extractBookContent, parseContentHit } from '../src/services/content-index';
import { fb2ImageSource, parseFb2, rasterMime } from '../src/services/illustrated-books';
import { useLibraryStore } from '../src/stores/useLibraryStore';
import type { BookFile } from '../src/types';

(window as any).IS_REACT_ACT_ENVIRONMENT = true;
const results: { name: string; passed: boolean; error?: string }[] = [];
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
async function test(name: string, run: () => Promise<void>) {
  try { await run(); results.push({ name, passed: true }); }
  catch (error) { results.push({ name, passed: false, error: String(error) }); }
  document.querySelector('#results')!.textContent = JSON.stringify(results, null, 2);
}

type Props = React.ComponentProps<typeof TtsPlayerBar>;
async function withPlayer(run: (h: ReturnType<typeof makePlayer>) => Promise<void>) {
  const h = makePlayer();
  try { await run(h); }
  finally { await act(async () => h.root.unmount()); h.container.remove(); }
}
function makePlayer() {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const calls: { text: string; options: any }[] = [];
  let stops = 0;
  vietnameseTts.speak = (text, options) => { calls.push({ text, options }); };
  vietnameseTts.stop = () => { stops++; };
  vietnameseTts.pause = () => true;
  vietnameseTts.resume = async () => true;
  let props: Props = { contentKey: 1, contentReady: true, getTextToRead: () => 'Trang một.', canAdvance: false };
  const render = () => root.render(<TtsPlayerBar {...props} />);
  return { root, container, calls, get stops() { return stops; },
    async update(next: Partial<Props> = {}) { props = { ...props, ...next }; await act(async () => render()); },
    navigate(next: Partial<Props>) { props = { ...props, ...next }; render(); },
    async click(title: string) {
      const button = container.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
      check(button, `Missing button: ${title}`);
      check(!button!.disabled, `Disabled button: ${title}`);
      await act(async () => button!.click());
    },
    async ended(index = calls.length - 1) { await act(async () => calls[index].options.onEnd()); },
  };
}

await test('PDF chậm và hai trang cùng độ dài: chỉ phát khi đúng văn bản đã sẵn sàng', () => withPlayer(async h => {
  let moves = 0;
  await h.update({ canAdvance: true, onNextPage: () => {
    moves++; h.navigate({ contentKey: 2, contentReady: false, canAdvance: false });
  } });
  await h.click('Bắt đầu đọc trang này'); await h.ended();
  await new Promise(resolve => setTimeout(resolve, 650));
  check(moves === 1 && h.calls.length === 1, 'Old text was spoken while page 2 was loading');
  await h.update({ contentReady: true, getTextToRead: () => 'Trang hai.' });
  check(h.calls.length === 2 && h.calls[1].text === 'Trang hai.', 'Fresh text was not spoken exactly once');
  await h.ended(); check(moves === 1, 'Advanced past the final page');
}));

await test('Đổi trang ngoài thanh TTS dừng phiên cũ và bỏ callback đến muộn', () => withPlayer(async h => {
  let moves = 0;
  await h.update({ canAdvance: true, onNextPage: () => { moves++; } });
  await h.click('Bắt đầu đọc trang này'); const before = h.stops;
  await h.update({ contentKey: 3, getTextToRead: () => 'Trang ba.' });
  check(h.stops > before, 'Manual navigation did not stop audio');
  await h.ended(0); check(moves === 0, 'Stale callback navigated');
}));

await test('Dừng trong khi chờ trang mới hủy tự đọc', () => withPlayer(async h => {
  await h.update({ canAdvance: true, onNextPage: () => h.navigate({ contentKey: 2, contentReady: false }) });
  await h.click('Bắt đầu đọc trang này'); await h.ended();
  await h.click('Dừng đọc');
  await h.update({ contentReady: true, getTextToRead: () => 'Trang hai.' });
  check(h.calls.length === 1, 'Stop did not cancel pending auto read');
}));

await test('Điều hướng tiếp trong lúc chờ không kích hoạt lại tự đọc', () => withPlayer(async h => {
  await h.update({ canAdvance: true, onNextPage: () => h.navigate({ contentKey: 2, contentReady: false }) });
  await h.click('Bắt đầu đọc trang này'); await h.ended();
  await h.update({ contentKey: 3, contentReady: true, getTextToRead: () => 'Trang ba.' });
  check(h.calls.length === 1, 'Manual second navigation continued auto read');
}));

await test('Trang không có lớp văn bản hiển thị lỗi và kết thúc chuỗi đọc', () => withPlayer(async h => {
  await h.update({ canAdvance: true, onNextPage: () => h.navigate({ contentKey: 2, getTextToRead: () => '' }) });
  await h.click('Bắt đầu đọc trang này'); await h.ended();
  check(h.calls.length === 1, 'Empty page was submitted for speech');
  check(h.container.querySelector('[role="alert"]')?.textContent?.includes('OCR'), 'Missing actionable empty-page message');
}));

await test('Lỗi tiếp tục phát không làm giao diện báo đang đọc', () => withPlayer(async h => {
  await h.update(); await h.click('Bắt đầu đọc trang này'); await h.click('Tạm dừng đọc');
  vietnameseTts.resume = async () => { h.calls[0].options.onError('Lỗi phát thử nghiệm'); return false; };
  await h.click('Bắt đầu đọc trang này');
  check(h.container.querySelector('[role="alert"]')?.textContent === 'Lỗi phát thử nghiệm', 'Error was swallowed');
  check(!h.container.querySelector('button[title="Tạm dừng đọc"]'), 'UI falsely reports playback');
}));

await test('Lỗi điều hướng được hiển thị và không để trạng thái chờ mắc kẹt', () => withPlayer(async h => {
  await h.update({ canAdvance: true, onNextPage: () => Promise.reject(new Error('test navigation failure')) });
  await h.click('Bắt đầu đọc trang này'); await h.ended();
  check(h.container.querySelector('[role="alert"]'), 'Missing navigation error');
  const button = h.container.querySelector<HTMLButtonElement>('button[title="Bắt đầu đọc trang này"]');
  check(button && !button.disabled, 'Player remains stuck waiting');
}));

await test('EPUB thật nhiều trang: CFI giới hạn đúng vùng hiển thị và trang kế khác nội dung', async () => {
  const host = document.createElement('div'); host.style.cssText = 'width:500px;height:360px'; document.body.append(host);
  const bytes = await (await fetch('/tests/generated-vi.epub')).arrayBuffer();
  const book = ePub(bytes);
  let rendition: ReturnType<typeof book.renderTo> | undefined;
  try {
    await book.ready;
    rendition = book.renderTo(host, { width: 500, height: 360, spread: 'none' });
    const relocated = () => new Promise<any>(resolve => rendition!.once('relocated', resolve));
    let arrived = relocated(); await rendition.display(); const firstLocation = await arrived;
    const first = getVisibleEpubText(rendition, firstLocation.start.cfi, firstLocation.end.cfi);
    check(first.includes('Đoạn 000'), 'First page is empty or starts outside its range');
    check(!first.includes('Đoạn 099'), 'Read the entire chapter instead of the visible page');
    arrived = relocated(); await rendition.next(); const secondLocation = await arrived;
    const second = getVisibleEpubText(rendition, secondLocation.start.cfi, secondLocation.end.cfi);
    check(second.length > 0 && second !== first && !second.includes('Đoạn 000'), 'Next page repeats chapter start');
  } finally { rendition?.destroy(); book.destroy(); host.remove(); }
});

await test('Vùng EPUB qua hai tài liệu chỉ lấy cuối chương đầu và đầu chương sau', async () => {
  const first = document.implementation.createHTMLDocument(), last = document.implementation.createHTMLDocument();
  first.body.textContent = 'Bỏ qua. Cuối chương.'; last.body.textContent = 'Đầu chương. Bỏ qua.';
  const start = first.createRange(); start.setStart(first.body.firstChild!, 8); start.collapse(true);
  const end = last.createRange(); end.setStart(last.body.firstChild!, 11); end.collapse(true);
  const text = getVisibleEpubText({ getRange: cfi => cfi === 'start' ? start : end }, 'start', 'end');
  check(text === 'Cuối chương.\nĐầu chương.', `Unexpected spread text: ${text}`);
});

await test('Tìm EPUB tiếng Việt tạo CFI vùng mở được trong EPUB.js', async () => {
  const bytes = await (await fetch('/tests/generated-vi.epub')).arrayBuffer();
  const book = ePub(bytes);
  try {
    await book.ready;
    const chapter = book.spine.get(0);
    const accentSensitive = await searchEpubSection(book, chapter, 'doan 041', false, 2);
    check(accentSensitive.length === 0, 'Exact mode matched an accentless query');
    const matches = await searchEpubSection(book, chapter, 'doan 041', true, 2);
    check(matches.length === 1, 'Accentless search did not match Đ and Vietnamese accents');
    const range = await book.getRange(matches[0].cfi);
    check(range.toString() === 'Đoạn 041', 'The stored CFI range did not preserve the original text');
    const decomposed = await searchEpubSection(book, chapter, 'Tiếng Việt'.normalize('NFD'), false, 3);
    check(decomposed.length === 3 && decomposed.every((match) => match.text === 'Tiếng Việt'), 'Normalization or the result limit lost the matched text');
  } finally {
    book.destroy();
  }
});

await test('Chỉ mục EPUB và TXT dùng đúng tọa độ văn bản gốc', async () => {
  const bytes = new Uint8Array(await (await fetch('/tests/generated-vi.epub')).arrayBuffer());
  const abort = new AbortController();
  const chunks = await extractBookContent(bytes, 'epub', abort.signal);
  const chunk = chunks.find((item) => item[2].includes('Đoạn 041'))!;
  check(chunk?.[0] === 0, 'Missing source chapter');
  const marked = chunk[2].replace('Đoạn 041', '\x01Đoạn 041\x02');
  const hit = parseContentHit(['book', 'file', 'Tiếng Việt', 'epub', chunk[0], chunk[1], marked])!;
  const book = ePub(bytes.buffer);
  try {
    await book.ready;
    const [match] = await searchEpubSection(book, book.spine.get(0), hit.destination.quote, false, 1, hit.destination.offset);
    check((await book.getRange(match.cfi)).toString() === 'Đoạn 041', 'Search result does not resolve to the original EPUB text');
  } finally {
    book.destroy();
  }
  const [txt] = await extractBookContent(new TextEncoder().encode('🎵\r\nĐất Việt'), 'txt', abort.signal);
  const result = parseContentHit(['book', 'file', 'Tiếng Việt', 'txt', null, txt[1], txt[2].replace('Đất Việt', '\x01Đất Việt\x02')]);
  check(result?.destination.offset === 3, 'TXT locator must count UTF-16 code units after normalizing line breaks');
});

await test('FB2 giữ mục lục và ảnh raster nội bộ, từ chối ảnh bên ngoài', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
    <body><section><title><p>Đất Việt</p></title><p>Tiếng Việt</p>
    <section><title><p>Hình minh họa</p></title><image l:href="#cover"/><image l:href="https://example.invalid/img.png"/></section>
    </section></body><binary id="cover">iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2h0AAAAASUVORK5CYII=</binary></FictionBook>`;
  const fb2 = parseFb2(new TextEncoder().encode(xml));
  check(fb2.sections[0].label === 'Đất Việt' && fb2.sections[1].depth === 1, 'Nested Vietnamese chapter titles were lost');
  const images = fb2.sections[1].nodes.filter((node): node is Element => node.nodeType === Node.ELEMENT_NODE && (node as Element).localName === 'image');
  check(fb2ImageSource(images[0], fb2.images)?.startsWith('data:image/png;'), 'Embedded PNG missing');
  check(!fb2ImageSource(images[1], fb2.images), 'External image not allowed');
  check(rasterMime(new TextEncoder().encode('<svg/>')) === null, 'SVG should not be a CBZ raster page');
});

await test('Trình đọc CBZ mở lại trang đã lưu và lưu khi chuyển trang', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const png = await new Promise<ArrayBuffer>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) void blob.arrayBuffer().then(resolve, reject);
      else reject(new Error('Could not create a raster fixture'));
    }, 'image/png');
  });
  const file = { id: 'external-file', source_id: 'external', relative_path: 'C:/fixture.cbz', format: 'cbz' } as BookFile;
  const saved: number[] = [];
  const fetched: number[] = [];
  mockIPC((command, args) => {
    if (command === 'reader_get_external_progress') return { locator_json: '{"kind":"comic_page","page":1}', percent: 67 };
    if (command === 'reader_comic') {
      const page = (args as { page?: number }).page;
      if (page === undefined) return new Uint8Array([3, 0, 0, 0]).buffer;
      fetched.push(page);
      return png;
    }
    if (command === 'reader_save_external_progress') {
      saved.push((args as { input: { location: { page: number } } }).input.location.page);
      return;
    }
    throw new Error(`Unexpected IPC command: ${command}`);
  });
  const settle = async (page: number) => {
    for (let attempt = 0; attempt < 20 && !saved.includes(page); attempt++) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 15)));
    }
  };
  try {
    useLibraryStore.setState({ activeReadingFile: file, activeReadingBook: null });
    await act(async () => root.render(<IllustratedBookReader />));
    await settle(1);
    check(fetched[0] === 1 && saved.includes(1), 'Reader did not restore saved page');
    const next = container.querySelector<HTMLButtonElement>('button[aria-label="Trang sau"]')!;
    await act(async () => next.click());
    await settle(2);
    check(fetched[1] === 2 && saved.includes(2), 'Reader did not load and save the next page');
  } finally {
    await act(async () => root.unmount());
    useLibraryStore.setState({ activeReadingFile: null });
    clearMocks();
    container.remove();
  }
});

await test('Đổi chế độ EPUB giữ vùng văn bản đang đọc', async () => {
  const host = document.createElement('div');
  host.style.cssText = 'width:500px;height:360px';
  document.body.append(host);
  const bytes = await (await fetch('/tests/generated-vi.epub')).arrayBuffer();
  const book = ePub(bytes);
  let rendition: ReturnType<typeof book.renderTo> | undefined;
  try {
    await book.ready;
    rendition = book.renderTo(host, { width: 500, height: 360, spread: 'none', flow: 'paginated' });
    const section = book.spine.get(0);
    const [match] = await searchEpubSection(book, section, 'Đoạn 041', false, 1);
    const nextLocation = () => new Promise<any>((resolve) => rendition!.once('relocated', resolve));
    let pending = nextLocation();
    await rendition.display(match.cfi);
    await pending;
    pending = nextLocation();
    rendition.flow('scrolled-doc');
    const location = await pending;
    const visible = getVisibleEpubText(rendition, location.start.cfi, location.end.cfi);
    check(/Đoạn 04[01]/.test(visible), 'Scrolled mode did not remain near the original paragraph');
  } finally {
    rendition?.destroy();
    book.destroy();
    host.remove();
  }
});

await test('Ghi chú EPUB mở ngoài được tạo, khôi phục và xóa qua IPC', async () => {
  const viewer = document.createElement('div');
  viewer.style.cssText = 'width:500px;height:360px';
  const tools = document.createElement('div');
  document.body.append(tools, viewer);
  const root = createRoot(tools);
  const bytes = await (await fetch('/tests/generated-vi.epub')).arrayBuffer();
  const book = ePub(bytes);
  const file = { id: 'external', source_id: 'external', relative_path: 'C:/test.epub' } as BookFile;
  let rendition: ReturnType<typeof book.renderTo> | undefined;
  let saved: Record<string, unknown> | undefined;
  mockIPC((command, args) => {
    switch (command) {
      case 'reader_list_external_annotations':
        check((args as { filePath: string }).filePath === file.relative_path, 'Wrong external path');
        return saved ? [saved] : [];
      case 'reader_upsert_external_annotation': {
        const { location, ...data } = (args as { input: Record<string, unknown> }).input;
        saved = { ...data, locator_json: JSON.stringify(location) };
        return saved;
      }
      case 'reader_delete_external_annotation':
        check((args as { id: string }).id === saved?.id, 'Wrong annotation deleted');
        saved = undefined;
        return;
      default:
        throw new Error(`Unexpected IPC command: ${command}`);
    }
  });
  const click = async (label: string) => {
    const control = Array.from(tools.querySelectorAll('button')).find((item) => item.textContent?.trim() === label);
    check(control && !control.disabled, `Missing or disabled control: ${label}`);
    await act(async () => control!.click());
  };
  try {
    await book.ready;
    rendition = book.renderTo(viewer, { width: 500, height: 360, spread: 'none' });
    await rendition.display();
    const [match] = await searchEpubSection(book, book.spine.get(0), 'Đoạn 000', false, 1);
    const render = (key: number) => root.render(<EpubReaderTools key={key} book={book} rendition={rendition!} file={file} currentCfi={match.cfi} panel="notes" showNotes={() => {}} toc={[]} />);
    await act(async () => render(0));
    const [contents] = rendition.getContents() as unknown as import('epubjs/types/contents').default[];
    const selection = contents.window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(rendition.getRange(match.cfi));
    await act(async () => rendition!.emit('selected', match.cfi, contents));
    await click('Tô sáng');
    check(saved?.annotation_kind === 'highlight' && saved.quote === 'Đoạn 000', 'The selected highlight was not persisted');
    // A new rendition represents reopening the book, with a fresh annotation layer.
    await act(async () => root.render(null));
    rendition.destroy();
    rendition = book.renderTo(viewer, { width: 500, height: 360, spread: 'none' });
    await rendition.display();
    await act(async () => render(1));
    check(tools.textContent?.includes('Đoạn 000'), 'The highlight was not restored to the sidebar');
    await click('Xóa');
    check(!saved && tools.textContent?.includes('Chưa có dấu trang'), 'The highlight was not removed');
  } finally {
    await act(async () => root.unmount());
    rendition?.destroy();
    book.destroy();
    clearMocks();
    tools.remove();
    viewer.remove();
  }
});

(window as any).__readerResults = results;
