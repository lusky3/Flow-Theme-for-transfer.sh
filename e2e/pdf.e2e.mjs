// End-to-end tests, on a real transfer.sh server, for the PDF viewer: one GET per preview, nothing
// asked of another site, files that cannot be shown fall back to the card, a download limit is
// respected, passwords, a path prefix and a file deleted before it loads.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PORT, launchBrowser, putFile, startPrefixProxy, startServer } from './helpers.mjs';
import { damagedPdf, jbig2Pdf, jpxPdf, lockedPdf, makePdf, oversizedPdf } from './pdf-fixtures.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_PDF_PREFIXED_PORT || 18086);
const PROXY = Number(process.env.E2E_PDF_PROXY_PORT || 18087);
const BASE = `http://127.0.0.1:${BACKEND}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server;
let prefixed;
let proxy;
let browser;

before(async () => {
  server = await startServer({ port: BACKEND });
  prefixed = await startServer({ port: PREFIXED_BACKEND, extraArgs: ['--proxy-path', 'ts'] });
  proxy = await startPrefixProxy({ prefix: '/ts', targetPort: PREFIXED_BACKEND, port: PROXY });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  proxy?.stop();
  prefixed?.stop();
  server?.stop();
});

async function newPage(contextOptions = {}) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.errors = [];
  page.requests = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('request', (r) => {
    if (r.url().startsWith('http'))
      page.requests.push({ method: r.method(), url: r.url(), nav: r.isNavigationRequest() });
  });
  return page;
}

const upload = (name, body, headers = {}) =>
  fetch(`${BASE}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': 'application/pdf', ...headers },
  }).then(async (res) => {
    assert.ok(res.ok, `PUT ${name} -> ${res.status}`);
    return (await res.text()).trim();
  });

/** GETs that are not the page itself and not the theme's own files: each one is a download. */
const fileGets = (page, name) =>
  page.requests.filter((r) => r.method === 'GET' && !r.nav && r.url.includes(name));

/** Every request went to the server under test. */
const staysHome = (page, origin) =>
  assert.deepEqual(
    page.requests.filter((r) => !r.url.startsWith(origin)).map((r) => r.url),
    []
  );

const pageHost = (page) => page.getByTestId('pdf-page-host');
const textOf = (page) => pageHost(page).locator('.pdf-text-layer');

async function waitForPage(page, text) {
  await textOf(page).getByText(text).first().waitFor({ timeout: 20000 });
  await pageHost(page).locator('canvas').waitFor();
}

describe('PDF viewer on the real server', () => {
  test('a two-page PDF is paged, zoomed and its text can be selected', async () => {
    const url = await upload(
      'two.pdf',
      makePdf({ pages: ['First page text', 'Second page text'] })
    );
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await waitForPage(page, 'First page text');
    assert.equal(await page.getByLabel('Page number').inputValue(), '1');
    await page.getByText('of 2', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Previous page' }).isDisabled(), true);

    // The canvas has been painted (not blank white).
    const painted = await pageHost(page)
      .locator('canvas')
      .evaluate((canvas) => {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        return data.some((v, i) => i % 4 !== 3 && v < 128);
      });
    assert.equal(painted, true, 'text was drawn on the canvas');

    const span = textOf(page).getByText('First page text').first();
    assert.equal(await span.evaluate((el) => getComputedStyle(el).userSelect), 'text');

    const before = await page.getByText(/^\d+%$/).textContent();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForFunction((b) => document.body.innerText.match(/(\d+)%/)?.[0] !== b, before);
    await page.getByRole('button', { name: 'Fit to width' }).click();

    await page.getByRole('button', { name: 'Next page' }).click();
    await waitForPage(page, 'Second page text');
    assert.equal(await page.getByLabel('Page number').inputValue(), '2');
    assert.equal(await page.getByRole('button', { name: 'Next page' }).isDisabled(), true);

    // Keyboard: the viewer takes focus, Page Up goes back.
    await page.getByRole('region', { name: /^PDF: two\.pdf/ }).focus();
    await page.keyboard.press('PageUp');
    await waitForPage(page, 'First page text');

    assert.equal(fileGets(page, 'two.pdf').length, 1, 'one GET of the file');
    staysHome(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a link in a PDF opens in a new tab and only http, https and mailto links work', async () => {
    const good = await upload('link.pdf', makePdf({ link: 'https://example.com/docs' }));
    const page = await newPage();
    await page.goto(good, { waitUntil: 'load' });
    await waitForPage(page, 'Page one');
    const anchor = pageHost(page).locator('.pdf-link-layer a');
    await anchor.waitFor();
    assert.equal(await anchor.getAttribute('href'), 'https://example.com/docs');
    assert.equal(await anchor.getAttribute('target'), '_blank');
    assert.equal(await anchor.getAttribute('rel'), 'noopener noreferrer');

    const bad = await upload('script.pdf', makePdf({ link: 'javascript:alert(1)' }));
    const other = await newPage();
    await other.goto(bad, { waitUntil: 'load' });
    await waitForPage(other, 'Page one');
    assert.equal(await pageHost(other).locator('.pdf-link-layer a').count(), 0);
    assert.deepEqual([...page.errors, ...other.errors], []);
  });

  test('a damaged PDF shows the card and Download still works', async () => {
    const url = await upload('broken.pdf', damagedPdf());
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/Preview not available: the file is damaged or is not a PDF/).waitFor({
      timeout: 20000,
    });
    const link = page.getByRole('link', { name: 'Download' });
    assert.ok((await link.getAttribute('href')).includes('broken.pdf'));
    assert.equal(fileGets(page, 'broken.pdf').length, 1);
    staysHome(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a PDF with its own password says so and offers Download', async () => {
    const url = await upload('locked.pdf', lockedPdf());
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('This PDF needs a password. Download it to open it.').waitFor({
      timeout: 20000,
    });
    await page.getByText(/Preview not available/).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.equal(fileGets(page, 'locked.pdf').length, 1);
    assert.deepEqual(page.errors, []);
  });

  test('a PDF over 25 MB is not fetched', async () => {
    const url = await upload('huge.pdf', oversizedPdf());
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/too large to preview/).waitFor();
    await page.getByText(/limit 26,214,400 bytes/).waitFor();
    await sleep(1000);
    assert.deepEqual(fileGets(page, 'huge.pdf'), []);
    assert.equal(
      page.requests.filter((r) => r.url.includes('/scripts/pdf')).length,
      0,
      'no PDF code was loaded'
    );
    assert.deepEqual(page.errors, []);
  });

  test('a PDF with Max-Downloads 1 uses exactly one download and stays on screen', async () => {
    const url = await upload('once.pdf', makePdf({ pages: ['Only once'] }), {
      'Max-Downloads': '1',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'once.pdf'), [], 'nothing fetched before the visitor agrees');
    await page.getByRole('button', { name: /uses one download/ }).click();
    await waitForPage(page, 'Only once');
    const canvas = await pageHost(page).locator('canvas').elementHandle();
    await sleep(10000);
    await page
      .getByText(/no longer available/)
      .first()
      .waitFor();
    assert.equal(await canvas.evaluate((el) => el.isConnected), true, 'the viewer was remounted');
    assert.equal(await textOf(page).getByText('Only once').first().isVisible(), true);
    assert.equal(fileGets(page, 'once.pdf').length, 1, 'exactly one GET');
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 404, 'the one download is used');
    staysHome(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a PDF with a password is decrypted in the page and shown by the same viewer', async () => {
    const url = await upload('sealed.pdf', makePdf({ pages: ['Sealed text'] }), {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    await waitForPage(page, 'Sealed text');
    assert.equal(fileGets(page, 'sealed.pdf').length, 1, 'one GET: the encrypted file');
    staysHome(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a PDF under a path prefix loads its worker, fonts and viewer from the prefix', async () => {
    const { url } = await putFile(
      `http://127.0.0.1:${PREFIXED_BACKEND}`,
      'pfx.pdf',
      makePdf({ pages: ['Under prefix'] }),
      'application/pdf'
    );
    const path = new URL(url).pathname.replace(/^\/ts/, '');
    const page = await newPage();
    await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
    await waitForPage(page, 'Under prefix');
    const seen = (part) =>
      proxy.requests.some((r) => r.startsWith('GET /ts/scripts/') && r.includes(part));
    assert.ok(seen('pdfjs/pdf.worker.min.js'), 'worker came from /ts/scripts/pdfjs/');
    assert.ok(seen('pdfjs/standard_fonts/'), 'font data came from /ts/scripts/pdfjs/');
    assert.deepEqual(proxy.outside, []);
    assert.equal(fileGets(page, 'pfx.pdf').length, 1);
    staysHome(page, `http://127.0.0.1:${PROXY}`);
    assert.deepEqual(page.errors, []);
  });

  test('a PDF deleted before it loads shows the card and says it is gone', async () => {
    const created = await fetch(`${BASE}/gone.pdf`, {
      method: 'PUT',
      body: makePdf(),
      headers: { 'Content-Type': 'application/pdf', 'Max-Downloads': '5' },
    });
    const url = (await created.text()).trim();
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    const del = await fetch(created.headers.get('x-url-delete'), { method: 'DELETE' });
    assert.ok(del.ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(/Preview not available: this file is no longer available/).waitFor({
      timeout: 20000,
    });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  for (const [label, name, pdf, expected] of [
    ['JPEG 2000', 'jpx.pdf', jpxPdf, 128],
    ['JBIG2', 'jbig2.pdf', jbig2Pdf, 0],
  ]) {
    test(`a ${label} image is drawn by the shipped decoder`, async () => {
      const url = await upload(name, pdf());
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await pageHost(page).locator('canvas').waitFor({ timeout: 20000 });
      await page.waitForFunction(() => {
        const c = document.querySelector('[data-testid="pdf-page-host"] canvas');
        if (!c) return false;
        const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data;
        return d[0] !== 255;
      });
      const value = await pageHost(page)
        .locator('canvas')
        .evaluate((c) => c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[0]);
      assert.ok(Math.abs(value - expected) < 4, `${label} drew ${value}, wanted about ${expected}`);
      assert.equal(await page.getByRole('alert').count(), 0);
      assert.deepEqual(page.errors, []);
    });
  }

  test('the decoders for unused features are not shipped', async () => {
    for (const name of ['quickjs-eval.js', 'quickjs-eval.wasm', 'jbig2_nowasm_fallback.js']) {
      const res = await fetch(`${BASE}/scripts/pdfjs/wasm/${name}`);
      assert.notEqual(res.status, 200, name);
    }
    for (const name of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) {
      const res = await fetch(`${BASE}/scripts/pdfjs/wasm/${name}`);
      assert.equal(res.status, 200, name);
    }
  });

  for (const [label, size] of [
    ['a 16:9 slide', [960, 540]],
    ['an A3 page', [842, 1191]],
  ]) {
    test(`${label} fits a 390 px wide phone without scrolling sideways`, async () => {
      const url = await upload('sized.pdf', makePdf({ pages: ['Sized page'], size }));
      const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
      await page.goto(url, { waitUntil: 'load' });
      await pageHost(page).locator('canvas').waitFor({ timeout: 20000 });
      await textOf(page).waitFor({ state: 'attached' });
      const widths = await page.evaluate(() => {
        const area = document.querySelector('section[aria-label^="PDF:"]');
        const canvas = document.querySelector('[data-testid="pdf-page-host"] canvas');
        return {
          document: document.documentElement.scrollWidth,
          area: [area.scrollWidth, area.clientWidth],
          canvas: canvas.getBoundingClientRect().width,
        };
      });
      assert.ok(widths.document <= 390, `page scrolls sideways: ${JSON.stringify(widths)}`);
      assert.ok(
        widths.area[0] <= widths.area[1],
        `viewer scrolls sideways: ${JSON.stringify(widths)}`
      );
      assert.ok(
        widths.canvas <= 390 - 32,
        `page is wider than the space: ${JSON.stringify(widths)}`
      );
      // Zooming in from a fit below 50% still works.
      await page.getByRole('button', { name: 'Zoom in' }).click();
      await page.waitForFunction(() => Number(/(\d+)%/.exec(document.body.innerText)?.[1]) >= 50);
    });
  }

  test('a text file page loads none of the PDF code or data', async () => {
    const url = await upload('note.txt', 'plain words\n', { 'Content-Type': 'text/plain' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('plain words').first().waitFor();
    await sleep(500);
    assert.deepEqual(
      page.requests.filter((r) => /pdfjs|PdfPreview|\/pdf-/.test(r.url)).map((r) => r.url),
      []
    );
    assert.deepEqual(page.errors, []);
  });
});
