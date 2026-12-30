import { parseFb2, type Fb2Section } from './illustrated-books';
import { markdownBlocks, rtfText, type Block, type Run } from './document-text';
import { decodeBookText } from './text-decoder';

const PAGE_MARK = '<!--vt-page-->';
const MAX_BLOCKS_PER_SECTION = 400;

export interface DocumentBook {
  sections: Fb2Section[];
  images: Map<string, string>;
}

/** Builds the same elements the FB2 renderer knows, so book markup is never injected. */
function sectionsOf(pages: Block[][]): Fb2Section[] {
  const xml = document.implementation.createDocument(null, 'book');
  const element = (block: Block) => {
    const node = xml.createElement(block.kind === 'heading' ? ((block.level ?? 1) <= 2 ? 'title' : 'subtitle') : block.kind === 'pre' ? 'code' : 'p');
    for (const run of block.runs) {
      let child: Node = xml.createTextNode(run.text);
      for (const [wanted, tag] of [[run.bold, 'strong'], [run.italic, 'emphasis']] as const) {
        if (!wanted) continue;
        const wrapper = xml.createElement(tag);
        wrapper.append(child);
        child = wrapper;
      }
      node.append(child);
    }
    return node;
  };

  const sections: Fb2Section[] = [];
  for (const blocks of pages) {
    let current: Block[] = [];
    const flush = () => {
      if (!current.length) return;
      const heading = current.find((block) => block.kind === 'heading');
      const label = heading?.runs.map((run) => run.text).join('').trim() || `Mục ${sections.length + 1}`;
      sections.push({ label, depth: Math.max(0, (heading?.level ?? 1) - 1), nodes: current.map(element) });
      current = [];
    };
    for (const block of blocks) {
      if ((block.kind === 'heading' && (block.level ?? 1) <= 2 && current.length) || current.length >= MAX_BLOCKS_PER_SECTION) flush();
      current.push(block);
    }
    flush();
  }
  if (!sections.length) throw new Error('Tài liệu không có văn bản để đọc.');
  return sections;
}

const textBlocks = (text: string): Block[] =>
  text.split('\n').filter((line) => line.trim()).map((line) => ({ kind: 'p', runs: [{ text: line }] }));

function htmlBlocks(html: string): Block[] {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  parsed.querySelectorAll('script,style,iframe,object,embed,template,noscript').forEach((node) => node.remove());
  const blocks: Block[] = [];
  let runs: Run[] = [];
  const flush = (kind: Block['kind'] = 'p', level?: number) => {
    if (runs.some((run) => run.text.trim())) blocks.push({ kind, level, runs });
    runs = [];
  };
  const container = /^(address|article|aside|blockquote|body|br|caption|dd|div|dl|dt|figure|footer|header|hr|li|main|nav|ol|p|section|table|tbody|thead|tr|ul)$/;
  const visit = (node: Node, bold: boolean, italic: boolean, depth: number) => {
    if (depth > 200) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.nodeValue ?? '').replace(/\s+/g, ' ');
      if (text) runs.push({ text, bold, italic });
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.localName;
    const heading = tag.match(/^h([1-6])$/);
    if (tag === 'pre') {
      flush();
      runs.push({ text: node.textContent ?? '' });
      flush('pre');
      return;
    }
    if (heading || container.test(tag)) flush();
    if (tag === 'li') runs.push({ text: '• ' });
    if (tag === 'td' || tag === 'th') runs.push({ text: ' ' });
    node.childNodes.forEach((child) => visit(child, bold || tag === 'b' || tag === 'strong', italic || tag === 'i' || tag === 'em', depth + 1));
    if (heading) flush('heading', Number(heading[1]));
    else if (container.test(tag)) flush();
  };
  visit(parsed.body, false, false, 0);
  flush();
  return blocks;
}

function htmlText(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const charset = head.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  if (charset) {
    try { return new TextDecoder(charset).decode(bytes); }
    catch { /* Unknown charset name: detect it below. */ }
  }
  return decodeBookText(bytes).text;
}

function xmlOf(bytes: Uint8Array): Document {
  const parsed = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  if (parsed.querySelector('parsererror')) throw new Error('Nội dung tài liệu bị hỏng.');
  return parsed;
}

const children = (element: Element, name: string) => Array.from(element.children).filter((child) => child.localName === name);

function docxBlocks(bytes: Uint8Array): Block[] {
  return Array.from(xmlOf(bytes).getElementsByTagNameNS('*', 'p'), (paragraph): Block => {
    const style = children(paragraph, 'pPr').flatMap((properties) => children(properties, 'pStyle'))[0]?.getAttribute('w:val') ?? '';
    const heading = style.match(/^(?:heading|u)?\s*([1-6])$|^heading\s*([1-6])/i);
    const level = style === 'Title' ? 1 : heading ? Number(heading[1] ?? heading[2]) : 0;
    const runs = Array.from(paragraph.getElementsByTagNameNS('*', 'r'), (run): Run => {
      const properties = children(run, 'rPr')[0];
      const on = (name: string) => Boolean(properties && children(properties, name).some((flag) => !['0', 'false'].includes(flag.getAttribute('w:val') ?? '')));
      const text = Array.from(run.children, (part) => part.localName === 't' ? part.textContent : part.localName === 'tab' ? '\t' : part.localName === 'br' ? '\n' : '').join('');
      return { text, bold: on('b'), italic: on('i') };
    });
    return level ? { kind: 'heading', level, runs } : { kind: 'p', runs };
  }).filter((block) => block.runs.some((run) => run.text.trim()));
}

function odtBlocks(bytes: Uint8Array): Block[] {
  return Array.from(xmlOf(bytes).getElementsByTagNameNS('*', '*'))
    .filter((element) => element.localName === 'h' || element.localName === 'p')
    .map((element): Block => element.localName === 'h'
      ? { kind: 'heading', level: Number(element.getAttribute('text:outline-level')) || 1, runs: [{ text: element.textContent ?? '' }] }
      : { kind: 'p', runs: [{ text: element.textContent ?? '' }] })
    .filter((block) => block.runs[0].text.trim());
}

export function parseDocument(format: string, bytes: Uint8Array): DocumentBook {
  if (format === 'fb2') return parseFb2(bytes);
  let pages: Block[][];
  if (format === 'docx') pages = [docxBlocks(bytes)];
  else if (format === 'odt') pages = [odtBlocks(bytes)];
  else if (format === 'md') pages = [markdownBlocks(decodeBookText(bytes).text)];
  else if (format === 'rtf') pages = [textBlocks(rtfText(new TextDecoder('latin1').decode(bytes)))];
  else pages = htmlText(bytes).split(PAGE_MARK).map(htmlBlocks);
  return { sections: sectionsOf(pages), images: new Map() };
}
