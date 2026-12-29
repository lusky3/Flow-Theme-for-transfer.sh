// End-to-end tests, on a real transfer.sh server, for content that uses a file's last
// download: it must stay on screen after the page reads the limits again (1.5 s later).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PORT, launchBrowser, putFile, startServer } from './helpers.mjs';

const BASE = `http://127.0.0.1:${PORT}`;
/** The refresh runs 1.5 s after a preview or decrypt; wait well past it. */
const PAST_REFRESH_MS = 3500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A 1x1 PNG, padded past 1 MiB (bytes after IEND are ignored by decoders).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const BIG_PNG = Buffer.concat([PNG, Buffer.alloc(1.5 * 1024 * 1024)]);

let server;
let browser;

before(async () => {
  server = await startServer();
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  server?.stop();
});

async function newPage() {
  const page = await (await browser.newContext()).newPage();
  page.errors = [];
  page.gets = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('request', (r) => {
    if (r.method() === 'GET' && r.resourceType() !== 'document' && !r.url().includes('/scripts/')) {
      page.gets.push(r.url());
    }
  });
  return page;
}

async function put(name, body, headers = {}) {
  const res = await fetch(`${BASE}/${encodeURIComponent(name)}`, { method: 'PUT', body, headers });
  assert.ok(res.ok, `PUT ${name} -> ${res.status}`);
  return (await res.text()).trim();
}

const head = (url) => fetch(url, { method: 'HEAD' }).then((r) => r.status);

async function decrypt(page, password) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  const download = page.waitForEvent('download', { timeout: 8000 });
  await page.getByRole('button', { name: 'Decrypt and download' }).click();
  await download.catch(() => undefined);
}

describe('content that used the last download stays on screen', () => {
  test('an approved preview survives the refresh and is not fetched again', async () => {
    const url = await put('last.md', '# Last one\n', { 'Max-Downloads': '1' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).click();
    const heading = page.getByRole('heading', { name: 'Last one' });
    await heading.waitFor();
    const handle = await heading.elementHandle();
    await sleep(PAST_REFRESH_MS);
    await page.getByText(/no longer available/).waitFor();
    assert.equal(await heading.isVisible(), true);
    assert.equal(await handle.evaluate((el) => el.isConnected), true, 'the preview was remounted');
    assert.equal(page.gets.filter((u) => u.includes('last.md')).length, 1);
    assert.equal(await head(url), 404);
    assert.deepEqual(page.errors, []);
  });

  test('a decrypted preview survives the refresh', async () => {
    const url = await put('sealed.md', '# Sealed text\n', {
      'Max-Downloads': '1',
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await decrypt(page, 'hunter2-pass');
    const heading = page.getByRole('heading', { name: 'Sealed text' });
    await heading.waitFor();
    await sleep(PAST_REFRESH_MS);
    await page.getByText(/no longer available/).waitFor();
    assert.equal(await heading.isVisible(), true);
    assert.equal(await head(url), 404);
    assert.deepEqual(page.errors, []);
  });

  test('a decrypted image from an encrypted file over 1 MiB is shown', async () => {
    const url = await put('pic.png', BIG_PNG, {
      'Content-Type': 'image/png',
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).waitFor();
    assert.equal(await page.getByText(/too large to preview/).count(), 0);
    await decrypt(page, 'hunter2-pass');
    const img = page.locator('img[alt="pic.png"]');
    await img.waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('img[alt="pic.png"]');
      return el?.complete && el.naturalWidth === 1;
    });
    assert.deepEqual(page.errors, []);
  });

  test('a wrong password that uses the last download still says why it failed', async () => {
    const url = await put('wrongpw.txt', 'x\n', {
      'Max-Downloads': '1',
      'X-Encrypt-Password': 'right-pass-1',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await decrypt(page, 'wrong-pass-1');
    await page
      .getByRole('alert')
      .getByText(/Wrong password/)
      .waitFor();
    await sleep(PAST_REFRESH_MS);
    await page.getByText(/no longer available/).waitFor();
    await page
      .getByRole('alert')
      .getByText(/Wrong password/)
      .waitFor();
    assert.equal(await head(url), 404);
    assert.deepEqual(page.errors, []);
  });

  test('a file that others used up before any preview shows only the notice', async () => {
    const url = await put('spent.md', '# Taken by others\n', { 'Max-Downloads': '1' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const approve = page.getByRole('button', { name: /uses one download/ });
    await approve.waitFor();
    // Someone else takes the last download, then the visitor reads the limits again.
    assert.equal((await fetch(url)).status, 200);
    assert.equal(await head(url), 404);
    await page.getByRole('link', { name: 'Download' }).click({ noWaitAfter: true });
    await page.getByText(/no longer available/).waitFor({ timeout: 8000 });
    await sleep(PAST_REFRESH_MS);
    assert.equal(await page.getByRole('heading', { name: 'Taken by others' }).count(), 0);
    assert.equal(await approve.count(), 0);
    assert.deepEqual(
      page.gets.filter((u) => u.includes('spent.md')),
      []
    );
  });

  test('deleting a file updates the notice to say it is no longer available', async () => {
    const { url, deleteUrl } = await putFile(BASE, 'del.txt', 'bye\n');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const token = deleteUrl.split('/').pop();
    await page.getByPlaceholder('Deletion token').fill(token);
    await page.locator('button.bg-red-600').click();
    await page.getByText('File deleted successfully').waitFor();
    await page
      .getByTestId('limits-notice')
      .getByText(/no longer available/)
      .waitFor({ timeout: 8000 });
    assert.equal(await head(url), 404);
    assert.deepEqual(page.errors, []);
  });
});
