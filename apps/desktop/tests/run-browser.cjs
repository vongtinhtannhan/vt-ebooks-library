// Uses an isolated headless browser. Set PLAYWRIGHT_MODULE to a bundled Playwright path if needed.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const JSZip = require(require.resolve('jszip', { paths: [path.dirname(require.resolve('epubjs'))] }));

(async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">vt-test-fixture</dc:identifier><dc:title>Kiểm thử tiếng Việt</dc:title><dc:language>vi</dc:language><meta property="dcterms:modified">2026-10-28T00:00:00Z</meta></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="chapter"/></spine></package>');
  zip.file('OPS/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Mục lục</title></head><body><nav epub:type="toc"><ol><li><a href="chapter.xhtml">Chương thử nghiệm</a></li></ol></nav></body></html>');
  zip.file('OPS/chapter.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chương thử nghiệm</title></head><body>' + Array.from({ length: 100 }, (_, i) => `<p>Đoạn ${String(i).padStart(3, '0')}. Tiếng Việt có dấu. Nội dung thử nghiệm chỉ dùng để kiểm tra giới hạn trang và tránh đọc lặp cả chương sách.</p>`).join('') + '</body></html>');
  const epub = await zip.generateAsync({ type: 'nodebuffer' });
  const server = process.env.READER_TEST_URL ? null : await (await import('vite')).createServer({
    server: { host: '127.0.0.1', port: 1428, strictPort: true },
  });
  await server?.listen();
  const executablePath = process.env.BROWSER_EXECUTABLE;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.route('**/tests/generated-vi.epub', route => route.fulfill({ body: epub, contentType: 'application/epub+zip' }));
    await page.goto((process.env.READER_TEST_URL || 'http://127.0.0.1:1428') + '/tests/reader-browser.html');
    try {
      await page.waitForFunction(() => window.__readerResults, undefined, { timeout: 30000 });
    } catch (error) {
      console.error('Browser test progress:', await page.locator('#results').textContent(), errors);
      throw error;
    }
    const results = await page.evaluate(() => window.__readerResults);
    const output = { results, errors };
    if (process.env.READER_TEST_OUTPUT) fs.writeFileSync(process.env.READER_TEST_OUTPUT, JSON.stringify(output, null, 2) + '\n');
    console.log(JSON.stringify(output, null, 2));
    if (errors.length || results.some(result => !result.passed)) process.exitCode = 1;
  } finally { await browser?.close(); await server?.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
