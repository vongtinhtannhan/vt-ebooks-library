const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = { exports: {}, TextEncoder, ...globals };
  vm.runInNewContext(code, context);
  return context.exports;
}

test('cover queue renders each book once and remembers the ones that fail', async () => {
  const { generateCovers } = load('services/cover-queue.ts');
  const saved = [];
  const failed = new Set(['f-old']);
  const count = await generateCovers(
    [{ bookId: 'a', fileId: 'f-a' }, { bookId: 'b', fileId: 'f-bad' }, { bookId: 'c', fileId: 'f-old' }],
    async ({ fileId }) => { if (fileId === 'f-bad') throw new Error('broken'); return fileId; },
    async (bookId, image) => saved.push(`${bookId}:${image}`),
    failed,
  );
  assert.equal(count, 1);
  assert.deepEqual(saved, ['a:f-a']);
  assert.deepEqual([...failed].sort(), ['f-bad', 'f-old']);
});

const plain = (value) => JSON.parse(JSON.stringify(value));

test('markdown becomes headings, paragraphs, lists and code without HTML', () => {
  const { markdownBlocks } = load('services/document-text.ts');
  assert.deepEqual(plain(markdownBlocks('# Một\n\nDòng **đậm** và *nghiêng*\ntiếp theo.\n\n- mục\n\n```\n# không phải tiêu đề\n```\n')), [
    { kind: 'heading', level: 1, runs: [{ text: 'Một' }] },
    { kind: 'p', runs: [{ text: 'Dòng ' }, { text: 'đậm', bold: true }, { text: ' và ' }, { text: 'nghiêng', italic: true }, { text: ' tiếp theo.' }] },
    { kind: 'p', runs: [{ text: '• mục' }] },
    { kind: 'pre', runs: [{ text: '# không phải tiêu đề' }] },
  ]);
});

test('RTF keeps the text and Vietnamese characters and drops the control data', () => {
  const { rtfText } = load('services/document-text.ts', { TextDecoder });
  const rtf = "{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}{\\*\\generator x;}\\f0 Ti\\u7871?ng Vi\\u7879?t caf\\'e9\\par D\\{2\\}\\tab h\\'e9t\\par}";
  assert.equal(rtfText(rtf), 'Tiếng Việt café\nD{2}\thét\n');
});

test('file names map to the format whose reader opens them', () => {
  const { formatOfName, isReadable } = load('services/formats.ts');
  const names = ['a.FB2.zip', 'a.fbz', 'a.azw', 'a.htm', 'a.markdown', 'a.cbr', 'a.zip', 'a.djv'];
  assert.deepEqual(plain(names.map(formatOfName)), ['fb2', 'fb2', 'azw3', 'html', 'md', 'cbr', 'zip', 'djvu']);
  assert.deepEqual(plain(names.map((name) => isReadable(formatOfName(name)))), [true, true, true, true, true, true, false, true]);
});

test('DjVu text zones become lines of words placed from the top of the page', () => {
  const { djvuTextLines } = load('services/djvu-text.ts', { TextDecoder });
  const bytes = new TextEncoder().encode('Tiếng Việt\nhai');
  const length = (text) => new TextEncoder().encode(text).length;
  const word = (x, y, start, text) => ({ x, y, width: 40, height: 10, textStart: start, textLength: length(text) });
  const second = length('Tiếng ');
  const third = length('Tiếng Việt\n');
  const page = { x: 0, y: 0, width: 200, height: 100, children: [
    { children: [word(5, 80, 0, 'Tiếng '), word(50, 80, second, 'Việt\n')] },
    { children: [word(5, 60, third, 'hai')] },
  ] };
  assert.deepEqual(plain(djvuTextLines(page, bytes, 100)), [
    [{ text: 'Tiếng', x: 5, y: 10, width: 40, height: 10 }, { text: 'Việt', x: 50, y: 10, width: 40, height: 10 }],
    [{ text: 'hai', x: 5, y: 30, width: 40, height: 10 }],
  ]);
});

test('DjVu words that share one box are joined so they do not stack on each other', () => {
  const { djvuTextLines } = load('services/djvu-text.ts', { TextDecoder });
  const bytes = new TextEncoder().encode('one two ');
  const word = (textStart) => ({ x: 5, y: 80, width: 90, height: 10, textStart, textLength: 4 });
  const page = { x: 0, y: 0, width: 200, height: 100, children: [{ children: [word(0), word(4)] }] };
  assert.deepEqual(plain(djvuTextLines(page, bytes, 100)), [[{ text: 'one two', x: 5, y: 10, width: 90, height: 10 }]]);
});
