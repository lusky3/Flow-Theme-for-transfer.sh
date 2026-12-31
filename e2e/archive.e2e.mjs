// End-to-end tests, on a real transfer.sh server, for the archive viewer: the list of what is inside
// ZIP and TAR.GZ files, how many bytes and downloads that takes, a limited file, a password, a path
// prefix, a file deleted before it loads, and a large ZIP read in a few small parts.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PORT, launchBrowser, startPrefixProxy, startServer } from './helpers.mjs';
import { SAMPLE_FILES, largeZip, sampleTarGz, sampleZip } from './archive-fixtures.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_ARCHIVE_PREFIXED_PORT || 18088);
const PROXY = Number(process.env.E2E_ARCHIVE_PROXY_PORT || 18089);
const BASE = `http://127.0.0.1:${BACKEND}`;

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

async function newPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.errors = [];
  page.requests = [];
  page.bytes = 0;
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('request', (r) => {
    if (r.url().startsWith('http')) {
      page.requests.push({
        method: r.method(),
        url: r.url(),
        nav: r.isNavigationRequest(),
        range: r.headers().range ?? null,
      });
    }
  });
  page.on('response', async (res) => {
    if (res.request().headers().range) {
      page.bytes += Number(res.headers()['content-length'] ?? 0);
    }
  });
  return page;
}

async function upload(name, body, type, headers = {}) {
  const res = await fetch(`${BASE}/${encodeURIComponent(name)}`, {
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

const names = (page) => page.getByRole('table').locator('tbody tr td:first-child').allInnerTexts();

const listed = (page) => page.getByRole('table').waitFor({ timeout: 20000 });

describe('archive viewer on the real server', () => {
  test('a ZIP is listed from its end with range requests only', async () => {
    const { url } = await upload('sample.zip', sampleZip(), 'application/zip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await listed(page);
    const text = (await names(page)).join('\n');
    for (const name of ['readme.txt', 'src/main.c', '日本語.txt'])
      assert.ok(text.includes(name), name);
    await page.getByText(/entries, .* when unpacked/).waitFor();
    const gets = fileGets(page, 'sample.zip');
    assert.ok(gets.length >= 1 && gets.length <= 3, `${gets.length} requests`);
    assert.ok(
      gets.every((r) => r.range?.startsWith('bytes=')),
      'every request is a range'
    );
    assert.deepEqual(page.errors, []);
  });

  test('a TAR.GZ is listed as a stream with one GET', async () => {
    const { url } = await upload('sample.tar.gz', sampleTarGz(), 'application/gzip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await listed(page);
    const text = (await names(page)).join('\n');
    assert.ok(text.includes('src/main.c') && text.includes('日本語.txt'));
    assert.equal(fileGets(page, 'sample.tar.gz').length, 1);
    assert.deepEqual(page.errors, []);
  });

  test('a file with a download limit uses exactly one download, after the visitor agrees', async () => {
    const { url } = await upload('limited.zip', sampleZip(), 'application/zip', {
      'Max-Downloads': '3',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'limited.zip'), [], 'nothing is fetched before');
    await page.getByRole('button', { name: /uses one download/ }).click();
    await listed(page);
    assert.ok((await names(page)).join('\n').includes('readme.txt'));
    assert.equal(fileGets(page, 'limited.zip').length, 1, 'one GET');
    assert.equal(fileGets(page, 'limited.zip')[0].range, null, 'a whole GET, no range');
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.headers.get('x-remaining-downloads'), '2');
    assert.deepEqual(page.errors, []);
  });

  test('an encrypted upload is decrypted in the page and listed from memory', async () => {
    const { url } = await upload('sealed.zip', sampleZip(), 'application/zip', {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    await listed(page);
    assert.ok((await names(page)).join('\n').includes('readme.txt'));
    assert.equal(fileGets(page, 'sealed.zip').length, 1, 'one GET: the encrypted file');
    assert.deepEqual(page.errors, []);
  });

  test('a ZIP under a path prefix is listed through the prefix', async () => {
    const created = await fetch(`http://127.0.0.1:${PREFIXED_BACKEND}/pfx.zip`, {
      method: 'PUT',
      body: sampleZip(),
      headers: { 'Content-Type': 'application/zip' },
    });
    const path = new URL((await created.text()).trim()).pathname.replace(/^\/ts/, '');
    const page = await newPage();
    await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
    await listed(page);
    assert.ok((await names(page)).join('\n').includes('readme.txt'));
    assert.deepEqual(proxy.outside, []);
    assert.ok(fileGets(page, 'pfx.zip').every((r) => r.url.includes('/ts/')));
    assert.deepEqual(page.errors, []);
  });

  test('an archive deleted before it loads says it is gone', async () => {
    const { url, deleteUrl } = await upload('gone.zip', sampleZip(), 'application/zip', {
      'Max-Downloads': '5',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(/Preview not available: this file is no longer available/).waitFor({
      timeout: 20000,
    });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('a large ZIP is read in a few small requests', async () => {
    const big = largeZip(120);
    assert.ok(big.length > 120 * 1024 * 1024);
    const { url } = await upload('big.zip', big, 'application/zip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await listed(page);
    assert.ok((await names(page)).join('\n').includes('zeros.bin'));
    const gets = fileGets(page, 'big.zip');
    assert.ok(gets.length <= 3, `${gets.length} requests`);
    assert.ok(page.bytes < 200 * 1024, `${page.bytes} bytes were requested of ${big.length}`);
    assert.deepEqual(page.errors, []);
  });

  test('a damaged archive shows the card and Download still works', async () => {
    const zip = sampleZip();
    const { url } = await upload('cut.zip', zip.subarray(0, zip.length - 40), 'application/zip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/Preview not available/).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('names that hide their ending are written out', async () => {
    const files = { ...SAMPLE_FILES };
    delete files['src/deep/日本語.txt'];
    files[`invoice‮fdp.exe`] = 'x';
    const { url } = await upload('rlo.zip', sampleZip(files), 'application/zip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await listed(page);
    const text = (await names(page)).join('\n');
    assert.ok(text.includes('[U+202E]'), text);
    assert.ok(!text.includes('‮'));
  });
});
