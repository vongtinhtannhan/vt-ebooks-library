const fictionBookNamespace = 'http://www.gribuser.ru/xml/fictionbook/2.0';
const linkNamespace = 'http://www.w3.org/1999/xlink';

export function rasterMime(bytes: Uint8Array): string | null {
  const ascii = (start: number, width: number) => String.fromCharCode(...bytes.subarray(start, start + width));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && ascii(1, 7) === 'PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(4, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 4))) return 'image/avif';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  return null;
}

export interface Fb2Section {
  label: string;
  depth: number;
  nodes: Node[];
}

export function parseFb2(bytes: Uint8Array) {
  const head = new TextDecoder().decode(bytes.subarray(0, 256));
  const declaration = head.match(/^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1];
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined;
  const xml = new TextDecoder(bom ?? declaration ?? 'utf-8', { fatal: true }).decode(bytes);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  if (root.localName !== 'FictionBook' || (root.namespaceURI && root.namespaceURI !== fictionBookNamespace)) {
    throw new Error('Tệp FB2 không hợp lệ.');
  }
  const sections: Fb2Section[] = [];
  const images = new Map<string, string>();
  function addSection(section: Element, depth: number) {
    if (depth > 50 || sections.length >= 5_000) throw new Error('Mục lục FB2 vượt giới hạn.');
    const title = Array.from(section.children).find((child) => child.localName === 'title');
    const children = Array.from(section.childNodes);
    let segment: Node[] = [];
    const label = title?.textContent?.trim().replace(/\s+/g, ' ') || section.getAttribute('name') || `Mục ${sections.length + 1}`;
    const flush = () => {
      if (segment.some((node) => node.nodeType === Node.ELEMENT_NODE || node.textContent?.trim())) {
        sections.push({ label, depth, nodes: segment });
      }
      segment = [];
    };
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE && (child as Element).localName === 'section') {
        flush();
        addSection(child as Element, section.localName === 'body' ? depth : depth + 1);
      } else {
        segment.push(child);
      }
    }
    flush();
  }
  for (const child of root.children) {
    if (child.localName === 'body') addSection(child, 0);
    if (child.localName !== 'binary') continue;
    const id = child.getAttribute('id');
    const encoded = child.textContent?.replace(/\s/g, '');
    if (!id || !encoded || encoded.length > 20_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) continue;
    try {
      const prefix = Uint8Array.from(atob(encoded.slice(0, 32)), (character) => character.charCodeAt(0));
      const mime = rasterMime(prefix);
      if (mime) images.set(id, `data:${mime};base64,${encoded}`);
    } catch { /* An invalid asset does not prevent reading the text. */ }
  }
  if (!sections.length) throw new Error('FB2 không có phần văn bản để đọc.');
  return { sections, images };
}

export function fb2ImageSource(element: Element, images: Map<string, string>) {
  const reference = element.getAttributeNS(linkNamespace, 'href') ?? element.getAttribute('href');
  return reference?.startsWith('#') ? images.get(reference.slice(1)) : undefined;
}
