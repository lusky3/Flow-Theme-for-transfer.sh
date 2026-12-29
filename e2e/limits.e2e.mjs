// End-to-end tests for the upload options (expiry, download limit) and the
// "what is left" notice on the download page, on a real transfer.sh server.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { PORT, startServer } from './helpers.mjs';

const BASE = `http://127.0.0.1:${PORT}`;
const HTML = { Accept: 'text/html' };

let server;
let browser;

before(async () => {
  server = await startServer();
  browser = await chromium.launch({ channel: process.env.E2E_CHROMIUM_CHANNEL || undefined });
});

after(async () => {
  await browser?.close();
  server?.stop();
});

async function newPage() {
  const page = await (await browser.newContext()).newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  return page;
}

async function setOptions(page, { days = '', downloads = '' }) {
  const summary = page.getByText('Options', { exact: true });
  if (!(await page.getByLabel('Expires after (days)').isVisible())) await summary.click();
  await page.getByLabel('Expires after (days)').fill(days);
  await page.getByLabel('Maximum downloads').fill(downloads);
}

async function uploadWith(page, name, text, options) {
  await page.goto(`${BASE}/`);
  await setOptions(page, options);
  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(text),
  });
  const link = page
    .getByRole('list', { name: 'Uploaded files' })
    .getByRole('link', { name, exact: true });
  await link.waitFor({ timeout: 15000 });
  return link.getAttribute('href');
}

const head = async (url) => {
  const r = await fetch(url, { method: 'HEAD' });
  return {
    status: r.status,
    days: r.headers.get('x-remaining-days'),
    downloads: r.headers.get('x-remaining-downloads'),
  };
};

describe('upload options', () => {
  test('the options are closed by default and the limits reach the server and the list', async () => {
    const page = await newPage();
    await page.goto(`${BASE}/`);
    assert.equal(await page.getByLabel('Maximum downloads').isVisible(), false);
    const href = await uploadWith(page, 'limited.bin', 'payload', { days: '3', downloads: '2' });
    await page.getByText('Expires after 3 days, up to 2 downloads').waitFor({ timeout: 5000 });
    const h = await head(href);
    assert.equal(h.downloads, '2');
    assert.ok(['2', '3'].includes(h.days), `days ${h.days}`);
    assert.deepEqual(page.errors, []);
  });

  test('empty options set no limit', async () => {
    const page = await newPage();
    const href = await uploadWith(page, 'free.bin', 'payload', {});
    await page.getByText('No expiry or download limit set').waitFor();
    const h = await head(href);
    assert.equal(h.downloads, 'n/a');
    assert.equal(h.days, 'n/a');
  });

  test('an invalid value shows an error and uploads nothing', async () => {
    const page = await newPage();
    const puts = [];
    page.on('request', (r) => r.method() === 'PUT' && puts.push(r.url()));
    await page.goto(`${BASE}/`);
    await setOptions(page, { days: '0' });
    await page.getByText(/Days must be a whole number/).waitFor();
    await page.locator('input[type=file]').setInputFiles({
      name: 'nope.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('x'),
    });
    await page
      .getByRole('alert')
      .getByText(/Nothing was uploaded/)
      .waitFor();
    assert.deepEqual(puts, []);
  });
});

describe('download page', () => {
  test('shows what is left, and a page view does not use up a limited file', async () => {
    const page = await newPage();
    const href = await uploadWith(page, 'once.bin', 'only once', { days: '5', downloads: '1' });
    const view = await newPage();
    await view.goto(href, { waitUntil: 'load' });
    await view.getByText('1 download left').waitFor();
    await view.getByText(/Expires in [45] days/).waitFor();
    // The page view, its HEAD check and a reload used no download.
    await view.reload();
    await view.getByText('1 download left').waitFor();
    assert.equal((await fetch(href, { headers: HTML })).status, 200);
    assert.equal((await head(href)).downloads, '1');
    assert.deepEqual(view.errors, []);
  });

  test('updates after a download and says so when none are left', async () => {
    const page = await newPage();
    const href = await uploadWith(page, 'two.bin', 'twice', { downloads: '2' });
    const view = await newPage();
    await view.goto(href, { waitUntil: 'load' });
    await view.getByText('2 downloads left').waitFor();

    let download = view.waitForEvent('download');
    await view.getByRole('link', { name: 'Download' }).click();
    await (await download).path();
    await view.getByText('1 download left').waitFor({ timeout: 8000 });

    download = view.waitForEvent('download');
    await view.getByRole('link', { name: 'Download' }).click();
    await (await download).path();
    await view.getByText(/no longer available/).waitFor({ timeout: 8000 });
    assert.equal((await fetch(href)).status, 404);
  });

  test('a limited file is not touched by the page until a preview is asked for', async () => {
    const page = await newPage();
    const href = await uploadWith(page, 'note.md', '# hi', { downloads: '3' });
    const view = await newPage();
    await view.goto(href, { waitUntil: 'load' });
    await view.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.equal((await head(href)).downloads, '3');
    await view.getByRole('button', { name: /uses one download/ }).click();
    await view.getByRole('heading', { name: 'hi' }).waitFor();
    await view.getByText('2 downloads left').waitFor({ timeout: 8000 });
  });
});
