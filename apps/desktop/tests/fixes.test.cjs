const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const srcDir = path.join(__dirname, '../src');
function load(file, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(srcDir, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = { exports: {}, window: {}, ...globals };
  vm.runInNewContext(code, context);
  return context.exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><link href="../Styles/style.css" rel="stylesheet" type="text/css"/><style>p::after{content:" ,"}</style></head>
<body><p class="ghichu" id="n1" title="a ,b">Giá 3.5 đồng , rẻ.Xem&nbsp;www.example.com và TP.HCM</p><!-- x ,y --><p />
<pre>a ,b</pre></body></html>`;

// L01
test('askConfirm waits for the async dialog and returns false on Cancel', async () => {
  const { askConfirm } = load('services/confirm.ts', { window: { confirm: async () => false } });
  assert.equal(await askConfirm('Xóa?'), false);
});

test('no source file uses the confirm dialog without awaiting it', () => {
  const offenders = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    if (!/\.tsx?$/.test(entry.name) || entry.name === 'confirm.ts') return;
    fs.readFileSync(full, 'utf8').split('\n').forEach((line, index) => {
      if (/(^|[^.\w])(window\.)?confirm\(/.test(line)) offenders.push(`${entry.name}:${index + 1}`);
    });
  });
  walk(srcDir);
  assert.deepEqual(offenders, []);
});

// L02
test('punctuation fix only touches text, never markup, URLs or entities', () => {
  const { fixPunctuation } = load('services/epub-cleanup.ts');
  const result = fixPunctuation(xhtml);
  assert.equal(result, xhtml.replace('Giá 3.5 đồng , rẻ.Xem', 'Giá 3.5 đồng, rẻ. Xem'));
  assert.equal(fixPunctuation('<p>Ừ ,đúng!Thật -- vậy</p>'), '<p>Ừ, đúng! Thật — vậy</p>');
  assert.equal(fixPunctuation('<p>a &amp;b mã .NET</p>'), '<p>a &amp;b mã .NET</p>');
});

// L03
test('indent cleanup adds one stylesheet rule and keeps every paragraph attribute', () => {
  const { addIndentStyle } = load('services/epub-cleanup.ts');
  const result = addIndentStyle(xhtml);
  assert.ok(result.includes('<p class="ghichu" id="n1" title="a ,b">'));
  assert.ok(result.includes('<p />'));
  assert.match(result, /<style id="vt-indent"[^>]*>[^<]*text-indent: 1\.5em[^<]*<\/style>\s*<\/head>/);
  assert.equal(addIndentStyle(result), result);
  assert.ok(addIndentStyle('<span style="color: red; font-family: X" class="a">t</span>').includes('<span style="color: red;" class="a">'));
});

// L18
test('OPF metadata keeps creator attributes and writes one creator per author', () => {
  const { setOpfMetadata } = load('services/epub-cleanup.ts');
  const opf = '<package><metadata><dc:title>Cũ</dc:title><dc:creator id="c1">A</dc:creator><dc:creator id="c2">B</dc:creator><meta refines="#c2" property="role">aut</meta></metadata></package>';
  const two = setOpfMetadata(opf, { title: 'Mới & hay', authors: ['Một', 'Hai', 'Ba'], language: '', description: '' });
  assert.ok(two.includes('<dc:title>Mới &amp; hay</dc:title>'));
  assert.ok(two.includes('<dc:creator id="c1">Một</dc:creator>'));
  assert.ok(two.includes('<dc:creator id="c2">Hai</dc:creator>'));
  assert.ok(two.includes('<dc:creator>Ba</dc:creator>'));
  const one = setOpfMetadata(opf, { title: 'Cũ', authors: ['A'], language: 'vi', description: 'd' });
  assert.ok(!one.includes('c2'));
  assert.ok(one.includes('<dc:language>vi</dc:language>'));
});

// L19
test('preview inlines relative stylesheets and images', async () => {
  const { buildPreview } = load('services/epub-cleanup.ts');
  const html = '<head><link href="../Styles/a.css" rel="stylesheet"/></head><body><img src="../Images/b%20c.png"/><img src="https://x/y.png"/></body>';
  const read = [];
  const result = await buildPreview(html, 'OPS/Text/ch1.xhtml',
    async (file) => { read.push(file); return 'p{color:red}'; },
    async (file) => { read.push(file); return 'data:image/png;base64,AA=='; });
  assert.deepEqual(read, ['OPS/Styles/a.css', 'OPS/Images/b c.png']);
  assert.ok(result.includes('<style>p{color:red}</style>'));
  assert.ok(result.includes('src="data:image/png;base64,AA=="'));
  assert.ok(result.includes('src="https://x/y.png"'));
});

// L15, L16
test('finishing a book reaches 100 percent', () => {
  const { chapterPercent, epubPercent } = load('services/reading-progress.ts');
  assert.equal(chapterPercent(9, 0, 10, false), 100);
  assert.equal(chapterPercent(9, 0, 10, true), 90);
  assert.equal(chapterPercent(4, 0, 10, false), 40);
  assert.equal(epubPercent(0.93, true), 100);
  assert.equal(epubPercent(0.93, false), 93);
});

// L22
test('PDF search matches composed and decomposed Vietnamese', () => {
  const { includesText } = load('services/reading-progress.ts');
  assert.ok(includesText('Tiếng Việt'.normalize('NFD'), 'tiếng việt'.normalize('NFC')));
});

// L09
function loadStore(sources) {
  const { create } = require('zustand');
  return load('stores/useLibraryStore.ts', {
    console: { error() {}, warn() {}, log() {} },
    require: (name) => (name === 'zustand' ? { create } : { tauriClient: { sources } }),
  }).useLibraryStore;
}

test('a single-source scan reports failures and does not start twice', async () => {
  let starts = 0;
  const store = loadStore({ startScan: async () => { starts++; throw new Error('Ổ đĩa không sẵn sàng'); } });
  await store.getState().startScan('a');
  assert.match(store.getState().scanError, /Ổ đĩa không sẵn sàng/);

  store.setState({ activeScanJob: { id: 'j', state: 'running' } });
  await store.getState().startScan('b');
  assert.equal(starts, 1);
  assert.ok(store.getState().scanError);
});

test('cancelling a single-source scan asks the backend to stop that job', async () => {
  const cancelled = [];
  const store = loadStore({ cancelScan: async (id) => { cancelled.push(id); return true; } });
  store.setState({ activeScanJob: { id: 'j', state: 'running' } });
  await store.getState().cancelScan();
  assert.deepEqual(plain(cancelled), ['j']);
});
