export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

export interface Block {
  kind: 'heading' | 'p' | 'pre';
  level?: number;
  runs: Run[];
}

function inline(text: string): Run[] {
  const plain = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`([^`]*)`/g, '$1');
  const runs: Run[] = [];
  let last = 0;
  for (const match of plain.matchAll(/\*\*(.+?)\*\*|\*(\S(?:.*?\S)?)\*/g)) {
    if (match.index! > last) runs.push({ text: plain.slice(last, match.index) });
    runs.push(match[1] !== undefined ? { text: match[1], bold: true } : { text: match[2], italic: true });
    last = match.index! + match[0].length;
  }
  if (last < plain.length) runs.push({ text: plain.slice(last) });
  return runs;
}

/** The everyday parts of Markdown: headings, paragraphs, lists, quotes and fenced code. */
export function markdownBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'p', runs: inline(paragraph.join(' ')) });
    paragraph = [];
  };
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) {
      flush();
      if (code) blocks.push({ kind: 'pre', runs: [{ text: code.join('\n') }] });
      code = code ? null : [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    const item = line.match(/^\s*(?:[-*+]|(\d+\.))\s+(.*)$/);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1].length, runs: inline(heading[2]) });
    } else if (item) {
      flush();
      blocks.push({ kind: 'p', runs: inline(`${item[1] ?? '•'} ${item[2]}`) });
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line.replace(/^\s*>\s?/, '').trim());
    }
  }
  flush();
  if (code) blocks.push({ kind: 'pre', runs: [{ text: code.join('\n') }] });
  return blocks;
}

const SKIPPED = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'object', 'themedata', 'datastore', 'listtable', 'listoverridetable']);
const SYMBOLS: Record<string, string> = {
  par: '\n', line: '\n', sect: '\n', page: '\n', row: '\n', tab: '\t', cell: '\t',
  emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”',
};

/** Plain text of an RTF document. */
export function rtfText(source: string): string {
  const codePage = source.match(/\\ansicpg(\d+)/)?.[1] ?? '1252';
  let decoder: InstanceType<typeof TextDecoder>;
  try { decoder = new TextDecoder(`windows-${codePage}`); }
  catch { decoder = new TextDecoder('windows-1252'); }

  const token = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([\s\S])|([{}])|[\r\n]+|([^\\{}\r\n]+)/g;
  const stack: { skip: boolean; fallback: number }[] = [];
  let state = { skip: false, fallback: 1 };
  // Characters that follow \u are the fallback for readers without Unicode.
  let pending = 0;
  let out = '';
  const emit = (text: string) => { if (!state.skip) out += text; };
  for (const [, word, argument, hex, symbol, brace, text] of source.matchAll(token)) {
    if (brace === '{') {
      stack.push({ ...state });
      pending = 0;
    } else if (brace === '}') {
      state = stack.pop() ?? state;
      pending = 0;
    } else if (word) {
      if (word === 'u') {
        emit(String.fromCharCode((Number(argument) + 65536) % 65536));
        pending = state.fallback;
      } else if (word === 'uc') state.fallback = Number(argument);
      else if (SKIPPED.has(word)) state.skip = true;
      else if (SYMBOLS[word]) emit(SYMBOLS[word]);
    } else if (hex) {
      if (pending) pending--;
      else emit(decoder.decode(new Uint8Array([parseInt(hex, 16)])));
    } else if (symbol) {
      if (symbol === '*') state.skip = true;
      else if (pending) pending--;
      else emit(symbol === '~' ? '\u00a0' : '{}\\'.includes(symbol) ? symbol : '');
    } else if (text) {
      const used = Math.min(pending, text.length);
      pending -= used;
      emit(text.slice(used));
    }
  }
  return out;
}
