// End-to-end tests, on a real transfer.sh server, for the CSV, TSV and notebook viewers: the table and
// its Table/Source switch, a notebook with output of every kind, no request to any other site, a file
// with a download limit, a password, a path prefix, a file deleted before it loads and a phone screen.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PORT, launchBrowser, startPrefixProxy, startServer } from './helpers.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_TABLES_PREFIXED_PORT || 18090);
const PROXY = Number(process.env.E2E_TABLES_PROXY_PORT || 18091);
const OTHER_SITE = Number(process.env.E2E_TABLES_OTHER_PORT || 18092);
const BASE = `http://127.0.0.1:${BACKEND}`;

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const CSV =
  'name,city,note\r\nAda,London,"said ""hi"""\r\n"Smith, J",Paris,"two\nlines"\r\nBob,Rome,\r\n';

const WIDE = `${Array.from({ length: 30 }, (_, i) => `column_${i}`).join(',')}\n${Array.from(
  { length: 30 },
  (_, i) => `a fairly long value number ${i}`
).join(',')}\n`;

const NOTEBOOK = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { language_info: { name: 'python' } },
  cells: [
    {
      cell_type: 'markdown',
      source: [
        '# Analysis\n',
        'Some **bold** text, a [link](javascript:window.hacked=1) ',
        `and a remote image ![pixel](http://127.0.0.1:${OTHER_SITE}/pixel.png)\n`,
        '<script>window.hacked=2</script>',
      ],
    },
    {
      cell_type: 'code',
      execution_count: 1,
      source: ['import math\n', 'print(math.pi)'],
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['3.14159\n'] },
        { output_type: 'display_data', data: { 'image/png': PNG, 'text/plain': '<Figure>' } },
        {
          output_type: 'display_data',
          data: {
            'text/html': `<script>window.hacked=3</script><img src="http://127.0.0.1:${OTHER_SITE}/x.gif" onerror="window.hacked=4">`,
            'text/plain': 'plain table text',
          },
        },
        {
          output_type: 'error',
          ename: 'ValueError',
          evalue: 'bad',
          traceback: ['\u001b[0;31mValueError\u001b[0m: bad'],
        },
      ],
    },
  ],
});

let server;
let prefixed;
let proxy;
let other;
let browser;
const otherHits = [];

before(async () => {
  server = await startServer({ port: BACKEND });
  prefixed = await startServer({ port: PREFIXED_BACKEND, extraArgs: ['--proxy-path', 'ts'] });
  proxy = await startPrefixProxy({ prefix: '/ts', targetPort: PREFIXED_BACKEND, port: PROXY });
  // Another site: anything it is asked for is a request that left the server.
  other = createServer((req, res) => {
    otherHits.push(req.url);
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => other.listen(OTHER_SITE, '127.0.0.1', resolve));
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  other?.close();
  proxy?.stop();
  prefixed?.stop();
  server?.stop();
});

async function newPage(viewport) {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  page.errors = [];
  page.requests = [];
  page.dialogs = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('dialog', (d) => {
    page.dialogs.push(d.message());
    void d.dismiss();
  });
  page.on('request', (r) => {
    if (r.url().startsWith('http')) {
      page.requests.push({ method: r.method(), url: r.url(), nav: r.isNavigationRequest() });
    }
  });
  return page;
}

async function upload(name, body, type, headers = {}, base = BASE) {
  const res = await fetch(`${base}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': type, ...headers },
  });
  assert.ok(res.ok, `PUT ${name} -> ${res.status}`);
  return { url: (await res.text()).trim(), deleteUrl: res.headers.get('x-url-delete') };
}

/** GETs of the file that are not the page and not the theme's own files: each one is a download. */
const fileGets = (page, name) =>
  page.requests.filter((r) => r.method === 'GET' && !r.nav && r.url.includes(name));

/** Every request the page made went to the server it was opened from. */
function assertNoOutsideRequests(page, origin) {
  const outside = page.requests.filter((r) => !r.url.startsWith(origin));
  assert.deepEqual(outside, [], 'requests that left the server');
  assert.deepEqual(otherHits, [], 'the other site was asked for something');
}

const tableShown = (page) => page.getByRole('table').waitFor({ timeout: 20000 });
const GONE = /Preview not available: this file is no longer available/;

describe('table and notebook viewers on the real server', () => {
  test('a CSV is a table with a fixed header, and Table and Source switch without a request', async () => {
    const { url } = await upload('people.csv', CSV, 'text/csv');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await tableShown(page);
    assert.deepEqual(await page.getByRole('columnheader').allInnerTexts(), [
      'name',
      'city',
      'note',
    ]);
    assert.ok(await page.getByRole('cell', { name: 'Smith, J' }).count());
    assert.ok(await page.getByRole('cell', { name: 'said "hi"' }).count());
    assert.equal(await page.getByRole('row').count(), 4);
    const sticky = await page
      .getByRole('columnheader')
      .first()
      .evaluate((el) => getComputedStyle(el).position);
    assert.equal(sticky, 'sticky');
    await page.getByRole('button', { name: 'Source' }).click();
    await page.getByText(/said ""hi""/).waitFor();
    assert.equal(await page.getByRole('table').count(), 0);
    await page.getByRole('button', { name: 'Table' }).click();
    await tableShown(page);
    assert.equal(fileGets(page, 'people.csv').length, 1, 'one GET');
    assertNoOutsideRequests(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a TSV and a semicolon file are read by what they hold', async () => {
    const tsv = await upload('data.tsv', 'a\tb\n1\t2\n', 'text/tab-separated-values');
    const semi = await upload('euro.csv', 'a;b\n1,5;2\n', 'text/csv');
    const page = await newPage();
    await page.goto(tsv.url, { waitUntil: 'load' });
    await tableShown(page);
    assert.deepEqual(await page.getByRole('columnheader').allInnerTexts(), ['a', 'b']);
    await page.goto(semi.url, { waitUntil: 'load' });
    await tableShown(page);
    assert.ok(await page.getByRole('cell', { name: '1,5' }).count());
  });

  test('a file that is not a table is shown as source', async () => {
    const { url } = await upload('broken.csv', 'a,b\n"never closed,1\n', 'text/csv');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/never closed/).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('table').count(), 0);
    assert.deepEqual(page.errors, []);
  });

  test('a notebook shows its cells and outputs, runs nothing and asks no other site for anything', async () => {
    const { url } = await upload('analysis.ipynb', NOTEBOOK, 'application/x-ipynb+json');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'Analysis' }).waitFor({ timeout: 20000 });
    await page.getByText('3.14159').waitFor();
    await page.getByText('plain table text').waitFor();
    await page.getByText('ValueError: bad').waitFor();
    assert.equal(await page.locator('img[src^="data:image/png;base64,"]').count(), 1);
    assert.equal(await page.locator('img[src^="http"]').count(), 0, 'no image from a site');
    const links = await page.locator('article a[href]').evaluateAll((a) => a.map((x) => x.href));
    assert.deepEqual(links, [`http://127.0.0.1:${OTHER_SITE}/pixel.png`]);
    assert.equal(
      await page
        .locator('script:not([src])')
        .evaluateAll((s) => s.filter((x) => x.textContent.includes('hacked')).length),
      0
    );
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.deepEqual(page.dialogs, []);
    assert.equal(fileGets(page, 'analysis.ipynb').length, 1, 'one GET');
    assertNoOutsideRequests(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a file with a download limit uses exactly one download, after the visitor agrees', async () => {
    const { url } = await upload('limited.csv', CSV, 'text/csv', { 'Max-Downloads': '3' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'limited.csv'), [], 'nothing is fetched before');
    await page.getByRole('button', { name: /uses one download/ }).click();
    await tableShown(page);
    await page.getByRole('button', { name: 'Source' }).click();
    await page.getByRole('button', { name: 'Table' }).click();
    assert.equal(fileGets(page, 'limited.csv').length, 1, 'one GET');
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.headers.get('x-remaining-downloads'), '2');
    assert.deepEqual(page.errors, []);
  });

  test('an encrypted upload is decrypted in the page and shown as a table', async () => {
    const { url } = await upload('sealed.csv', CSV, 'text/csv', {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    await tableShown(page);
    assert.ok(await page.getByRole('cell', { name: 'Smith, J' }).count());
    assert.equal(fileGets(page, 'sealed.csv').length, 1, 'one GET: the encrypted file');
    assert.deepEqual(page.errors, []);
  });

  test('a notebook under a path prefix is shown through the prefix', async () => {
    const created = await upload(
      'pfx.ipynb',
      NOTEBOOK,
      'application/x-ipynb+json',
      {},
      `http://127.0.0.1:${PREFIXED_BACKEND}`
    );
    const path = new URL(created.url).pathname.replace(/^\/ts/, '');
    const page = await newPage();
    await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'Analysis' }).waitFor({ timeout: 20000 });
    assert.deepEqual(proxy.outside, []);
    assert.ok(fileGets(page, 'pfx.ipynb').every((r) => r.url.includes('/ts/')));
    assert.deepEqual(page.errors, []);
  });

  test('a CSV under a path prefix is shown through the prefix', async () => {
    const created = await upload(
      'pfx.csv',
      CSV,
      'text/csv',
      {},
      `http://127.0.0.1:${PREFIXED_BACKEND}`
    );
    const path = new URL(created.url).pathname.replace(/^\/ts/, '');
    const page = await newPage();
    await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
    await tableShown(page);
    assert.deepEqual(proxy.outside, []);
    assert.deepEqual(page.errors, []);
  });

  test('a table deleted before it loads says it is gone, and Download is still there', async () => {
    const { url, deleteUrl } = await upload('gone.csv', CSV, 'text/csv', { 'Max-Downloads': '5' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('a notebook deleted before it loads says it is gone', async () => {
    const { url, deleteUrl } = await upload('gone.ipynb', NOTEBOOK, 'application/x-ipynb+json', {
      'Max-Downloads': '5',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
  });

  test('on a phone a wide table scrolls inside its box and the page does not get wider', async () => {
    const { url } = await upload('wide.csv', WIDE, 'text/csv');
    const page = await newPage({ width: 375, height: 700 });
    await page.goto(url, { waitUntil: 'load' });
    await tableShown(page);
    const box = page.getByRole('region', { name: /Table of wide.csv/ });
    const sizes = await box.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
      page: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    assert.ok(sizes.scroll > sizes.client, 'the table is wider than its box');
    assert.ok(sizes.page <= sizes.view, `the page is ${sizes.page} wide on a ${sizes.view} screen`);
    await box.focus();
    await page.keyboard.press('ArrowRight');
    await box.evaluate(
      (el) =>
        el.scrollLeft > 0 ||
        new Promise((resolve) => el.addEventListener('scroll', resolve, { once: true }))
    );
    assert.ok((await box.evaluate((el) => el.scrollLeft)) > 0, 'the arrow keys scroll the box');
    assert.deepEqual(page.errors, []);
  });

  test('a 9.6 MB notebook shows its first cells within 5 seconds and the page still responds', async () => {
    const source = Array.from(
      { length: 600 },
      (_, i) => `value_${i} = compute(${i}, "text of a line, ok!")\n`
    );
    const cell = { cell_type: 'code', execution_count: 1, source, outputs: [] };
    const big = JSON.stringify({
      nbformat: 4,
      metadata: {},
      cells: Array.from({ length: 300 }, () => cell),
    });
    assert.ok(big.length > 9_000_000, `the notebook is ${big.length} bytes`);
    const { url } = await upload('big.ipynb', big, 'application/x-ipynb+json');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('In [1]:').first().waitFor({ timeout: 5000 });
    await page
      .getByRole('status')
      .filter({ hasText: /Showing the first \d+ of 300 cells/ })
      .waitFor({ timeout: 5000 });
    const answered = await Promise.race([
      page.evaluate(() => 1 + 1),
      new Promise((resolve) => setTimeout(() => resolve('stuck'), 3000)),
    ]);
    assert.equal(answered, 2, 'the page answers');
    assert.ok((await page.locator('*').count()) < 120000, 'a bounded number of page elements');
    assert.deepEqual(page.errors, []);
  });

  test('on a phone a notebook does not get wider than the screen', async () => {
    const long = JSON.stringify({
      nbformat: 4,
      metadata: {},
      cells: [
        { cell_type: 'code', source: `x = "${'w'.repeat(400)}"`, outputs: [] },
        { cell_type: 'markdown', source: 'z'.repeat(300) },
      ],
    });
    const { url } = await upload('long.ipynb', long, 'application/x-ipynb+json');
    const page = await newPage({ width: 375, height: 700 });
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('In [ ]:').waitFor({ timeout: 20000 });
    const sizes = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    assert.ok(sizes.page <= sizes.view, `the page is ${sizes.page} wide on a ${sizes.view} screen`);
  });
});
