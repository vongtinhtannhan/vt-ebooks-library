const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function compile(file) {
  return ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const source = compile('services/vietnamese-tts.ts');
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function setup({ voices = [{ lang: 'vi-VN', name: 'Giọng Việt thử nghiệm' }], rejectInitial = false } = {}) {
  const spoken = [], audios = [], errors = [], listeners = new Set(), timers = new Map();
  let timerId = 0;
  const synth = {
    getVoices: () => voices,
    addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
    speak: utterance => spoken.push(utterance), cancel() {}, pause() {}, resume() {},
  };
  class Audio {
    constructor(url) { this.url = url; this.pauses = 0; this.rejectPlay = rejectInitial; audios.push(this); }
    play() { return this.rejectPlay ? Promise.reject(new Error('synthetic rejection')) : Promise.resolve(); }
    pause() { this.pauses++; }
    removeAttribute() {} load() {}
  }
  const context = { exports: {}, window: { speechSynthesis: synth }, Audio,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id),
  };
  vm.runInNewContext(source, context);
  const service = context.exports.vietnameseTts;
  return { service, voices, spoken, audios, errors, listeners, timers,
    options: { onError: error => errors.push(error) },
    loaded() { for (const fn of [...listeners]) fn(); },
    timeout() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
  };
}

test('cold startup waits for voiceschanged, then reads Vietnamese without false error', async () => {
  const h = setup({ voices: [] });
  h.service.speak('Tiếng Việt.', h.options);
  assert.equal(h.errors.length, 0);
  assert.equal(h.spoken.length, 0);
  h.voices.push({ lang: 'vi-VN', name: 'Vietnamese test' }); h.loaded(); await flush();
  assert.equal(h.spoken.length, 1); assert.equal(h.spoken[0].text, 'Tiếng Việt.');
  assert.equal(h.listeners.size, 0); assert.equal(h.timers.size, 0);
});

test('missing voices time out with an actionable error and no implicit network request', async () => {
  const h = setup({ voices: [] });
  h.service.speak('Xin chào.', h.options); h.timeout(); await flush();
  assert.equal(h.errors.length, 1); assert.match(h.errors[0], /trực tuyến/);
  assert.equal(h.audios.length, 0); assert.equal(h.service.isSpeaking(), false);
});

test('stop cancels pending voice loading and never resumes the old session', async () => {
  const h = setup({ voices: [] });
  h.service.speak('Cũ.', h.options); h.service.stop();
  h.voices.push({ lang: 'vi-VN', name: 'Vietnamese' }); h.loaded(); h.timeout(); await flush();
  assert.equal(h.spoken.length, 0); assert.equal(h.errors.length, 0);
  assert.equal(h.listeners.size, 0); assert.equal(h.timers.size, 0);
});

test('media error and rejected play switch to system speech exactly once', async () => {
  const h = setup({ rejectInitial: true });
  h.service.speak('Xin chào.', { ...h.options, voiceId: 'google-vi-online' });
  const oldError = h.audios[0].onerror; oldError(); await flush(); oldError(); await flush();
  assert.equal(h.spoken.length, 1); assert.equal(h.errors.length, 0);
  assert.equal(h.audios[0].onerror, null);
});

test('stale ended and error callbacks cannot clobber the next audio session', async () => {
  const h = setup();
  h.service.speak('Cũ.', { voiceId: 'google-vi-online' });
  const oldEnd = h.audios[0].onended, oldError = h.audios[0].onerror;
  h.service.speak('Mới.', { voiceId: 'google-vi-online' });
  const current = h.audios[1], before = current.pauses;
  oldEnd(); oldError(); await flush(); h.service.pause();
  assert.equal(current.pauses, before + 1); assert.equal(h.service.isPaused(), true);
  assert.equal(h.audios.length, 2); assert.equal(h.spoken.length, 0);
});

test('resume rejection reports failure and does not keep a false playing state', async () => {
  const h = setup(); h.service.speak('Xin chào.', { ...h.options, voiceId: 'google-vi-online' });
  await flush(); h.service.pause(); h.audios[0].rejectPlay = true;
  assert.equal(await h.service.resume(), false);
  assert.equal(h.errors.length, 1); assert.equal(h.service.isSpeaking(), false);
});

test('stopping while resume is in flight cannot revive an old session', async () => {
  const h = setup(); h.service.speak('Cũ.', { voiceId: 'google-vi-online' }); await flush();
  h.service.pause(); let resolve;
  h.audios[0].play = () => new Promise(done => { resolve = done; });
  const resumed = h.service.resume(); h.service.stop(); resolve();
  assert.equal(await resumed, false); assert.equal(h.service.isSpeaking(), false);
});

test('paused voice loading stays paused until explicit resume', async () => {
  const h = setup({ voices: [] }); h.service.speak('Xin chào.'); h.service.pause();
  h.voices.push({ lang: 'vi-VN', name: 'Vietnamese' }); h.loaded(); await flush();
  assert.equal(h.spoken.length, 0); assert.equal(await h.service.resume(), true);
  assert.equal(h.spoken.length, 1);
});

test('system speech reads bounded chunks, preserves comparisons, and ends once', async () => {
  const h = setup(); let ended = 0;
  const text = 'Nếu 2 < 3 và 5 > 4. ' + 'Tiếng Việt. '.repeat(40) + 'x'.repeat(350);
  h.service.speak(text, { onEnd: () => ended++ }); await flush();
  for (let i = 0; i < h.spoken.length; i++) {
    assert.ok(h.spoken[i].text.length <= 160); h.spoken[i].onend();
  }
  assert.equal(ended, 1); assert.equal(h.service.isSpeaking(), false);
  assert.match(h.spoken[0].text, /2 < 3 và 5 > 4/);
  assert.equal(h.spoken.map(u => u.text).join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

const decoder = { exports: {}, TextDecoder };
vm.runInNewContext(compile('services/text-decoder.ts'), decoder);
const decode = decoder.exports.decodeBookText;
const vietnameseBytes = Uint8Array.from([0x54, 0x69, 0xea, 0xec, 0x6e, 0x67, 0x20, 0x56, 0x69, 0xea, 0xf2, 0x74]);
test('legacy TXT asks for a code page instead of silently corrupting accents', () => {
  const result = decode(vietnameseBytes);
  assert.equal(result.needsEncodingChoice, true); assert.equal(result.text, '');
  assert.equal(decode(vietnameseBytes, 'windows-1258').text, 'Tiếng Việt');
});
test('UTF-8, BOM UTF-16 LE/BE, and explicit Western text remain supported', () => {
  const text = 'Tiếng Việt';
  assert.equal(decode(Buffer.from(text)).text, text);
  const le = Buffer.from(text, 'utf16le');
  assert.equal(decode(Buffer.concat([Buffer.from([255, 254]), le])).text, text);
  const be = Buffer.from(le); be.swap16();
  assert.equal(decode(Buffer.concat([Buffer.from([254, 255]), be])).text, text);
  assert.equal(decode(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]), 'windows-1252').text, 'café');
});
