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
  const context = {
    exports: {}, window: {}, console: { error() {}, warn() {}, log() {} },
    require: (name) => (name === 'zustand' ? { create } : { tauriClient: { library: { listBooks: async () => [] } } }),
    ...globals,
  };
  vm.runInNewContext(code, context);
  return context.exports;
}
const storage = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
};

test('pages keep a back and forward history', () => {
  const store = load('stores/useLibraryStore.ts').useLibraryStore;
  const state = () => store.getState();
  state().navigate('sources');
  state().navigate('sources');
  state().navigate('settings');
  state().goBack();
  assert.equal(state().page, 'sources');
  state().goBack();
  assert.equal(state().page, 'library');
  state().goBack();
  assert.equal(state().page, 'library');
  state().goForward();
  assert.equal(state().page, 'sources');
  state().navigate('stats');
  assert.equal(state().futurePages.length, 0);
});

test('view and filter choices survive a restart', () => {
  const localStorage = storage();
  const first = load('stores/useLibraryStore.ts', { localStorage }).useLibraryStore;
  first.getState().setSortBy('title-asc');
  first.getState().setViewMode('list');
  const second = load('stores/useLibraryStore.ts', { localStorage }).useLibraryStore.getState();
  assert.equal(second.sortBy, 'title-asc');
  assert.equal(second.viewMode, 'list');
});

test('theme "system" follows the operating system', () => {
  const { resolveTheme } = load('services/theme.ts');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
});

test('notifications queue up and can be dismissed', () => {
  const store = load('stores/useToastStore.ts', { setTimeout: () => 0 }).useToastStore;
  store.getState().push('Lỗi A', 'error');
  store.getState().push('Xong B');
  const [first] = store.getState().toasts;
  store.getState().dismiss(first.id);
  assert.equal(store.getState().toasts.map((t) => t.message).join(), "Xong B");
});

test('Escape closes only the topmost layer', () => {
  const { pushEscapeLayer, handleEscape } = load('services/escape-stack.ts');
  const closed = [];
  pushEscapeLayer(() => closed.push('dialog'));
  const removeMenu = pushEscapeLayer(() => closed.push('menu'));
  assert.equal(handleEscape(), true);
  removeMenu();
  handleEscape();
  assert.deepEqual(closed, ['menu', 'dialog']);
});
