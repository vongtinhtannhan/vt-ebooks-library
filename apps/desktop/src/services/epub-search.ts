import type { Book } from 'epubjs';
import type Section from 'epubjs/types/section';

export interface EpubSearchMatch {
  cfi: string;
  chapter: string;
  before: string;
  text: string;
  after: string;
}

function normalizeCharacter(character: string, ignoreAccents: boolean): string {
  const lower = character.toLocaleLowerCase('vi').normalize('NFC');
  return ignoreAccents ? lower.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd') : lower;
}

function mapText(text: string, ignoreAccents: boolean) {
  let normalized = '';
  const offsets: { start: number; end: number }[] = [];
  for (const { 0: character, index: start } of text.matchAll(/\s+|\P{M}\p{M}*|\p{M}+/gu)) {
    const folded = /^\s/u.test(character) ? ' ' : normalizeCharacter(character, ignoreAccents);
    normalized += folded;
    for (let index = 0; index < folded.length; index++) {
      offsets.push({ start, end: start + character.length });
    }
  }
  return { normalized, offsets };
}

export function normalizeEpubQuote(text: string) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function collectEpubText(document: Document) {
  const root = document.body ?? document.querySelector('body');
  const nodes: { node: Text; start: number; end: number }[] = [];
  if (!root) return { text: '', nodes };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const blocks = 'address, article, aside, blockquote, div, figure, h1, h2, h3, h4, h5, h6, li, p, pre, section, td';
  let previousBlock: Element | null = null;
  let text = '';
  for (let child = walker.nextNode(); child; child = walker.nextNode()) {
    const node = child as Text;
    if (!node.length || node.parentElement?.closest('script, style, [hidden]')) continue;
    const block = node.parentElement?.closest(blocks) ?? root;
    if (previousBlock && previousBlock !== block) text += ' ';
    const start = text.length;
    text += node.data;
    nodes.push({ node, start, end: text.length });
    previousBlock = block;
  }
  return { text, nodes };
}

export async function searchEpubSection(
  book: Book,
  section: Section,
  query: string,
  ignoreAccents: boolean,
  limit: number,
  minimumOffset = 0,
): Promise<EpubSearchMatch[]> {
  const sought = mapText(query.trim(), ignoreAccents).normalized;
  if (!sought) return [];
  const document = await book.load(section.url) as Document;
  const { text, nodes } = collectEpubText(document);
  const { normalized, offsets } = mapText(text, ignoreAccents);
  const matches: EpubSearchMatch[] = [];
  let firstNode = 0;
  for (let offset = normalized.indexOf(sought); offset !== -1; offset = normalized.indexOf(sought, offset + sought.length)) {
    const { start } = offsets[offset];
    if (start < minimumOffset) continue;
    const { end } = offsets[offset + sought.length - 1];
    while (nodes[firstNode]?.end <= start) firstNode++;
    const first = nodes[firstNode];
    if (!first || first.start > start) continue;
    let last = firstNode;
    while (nodes[last]?.end < end) last++;
    const final = nodes[last];
    if (!final || final.start >= end) continue;
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(final.node, end - final.start);
    matches.push({
      cfi: section.cfiFromRange(range),
      chapter: section.href,
      before: text.slice(Math.max(0, start - 46), start),
      text: text.slice(start, end),
      after: text.slice(end, end + 46),
    });
    if (matches.length >= limit) break;
  }
  return matches;
}
