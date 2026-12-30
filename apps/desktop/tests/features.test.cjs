const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { create } = require('zustand');

function load(file, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = { exports: {}, require: () => ({ create }), Date, ...globals };
  vm.runInNewContext(code, context);
  return context.exports;
}

const note = (title, quote, text) => ({ title, quote, note: text, created_at: '2026-03-04T05:00:00Z', format: 'epub' });

test('notes export groups by book and quotes multi-line highlights', () => {
  const { notesToMarkdown } = load('services/library-extras.ts');
  const md = notesToMarkdown([note('Số đỏ', 'dòng 1\ndòng 2', 'hay'), note('Số đỏ', null, 'ý riêng'), note('Tắt đèn', 'x', null)]);
  assert.equal(md, '# Ghi chú và đánh dấu\n\n## Số đỏ\n\n> dòng 1\n> dòng 2\n\nhay\n\n_2026-03-04_\n\ný riêng\n\n_2026-03-04_\n\n## Tắt đèn\n\n> x\n\n_2026-03-04_\n');
});

test('reading days give today, the streak and the week total', () => {
  const { readingSummary } = load('services/library-extras.ts');
  const days = [['2026-03-01', 600], ['2026-03-03', 120], ['2026-03-04', 1500]];
  const summary = readingSummary(days, '2026-03-04');
  assert.deepEqual([summary.todayMinutes, summary.streak, summary.weekMinutes], [25, 2, 37]);
  assert.equal(readingSummary(days, '2026-03-05').streak, 2, 'today not read yet keeps the streak');
  assert.equal(readingSummary(days, '2026-03-06').streak, 0);
  assert.equal(summary.week.length, 7);
});

test('time counts only while the reader is in use', () => {
  const { countsAsReading } = load('services/library-extras.ts');
  assert.equal(countsAsReading({ visible: true, idleMs: 60_000, speaking: false }), true);
  assert.equal(countsAsReading({ visible: true, idleMs: 600_000, speaking: false }), false);
  assert.equal(countsAsReading({ visible: true, idleMs: 600_000, speaking: true }), true);
  assert.equal(countsAsReading({ visible: false, idleMs: 0, speaking: false }), false);
});

test('a notification can offer to undo', () => {
  const store = load('stores/useToastStore.ts', { setTimeout: () => 0 }).useToastStore;
  let undone = 0;
  store.getState().push('Đã chuyển vào thùng rác', 'success', { label: 'Hoàn tác', run: () => { undone += 1; } });
  const [toast] = store.getState().toasts;
  toast.action.run();
  assert.equal(undone, 1);
});
