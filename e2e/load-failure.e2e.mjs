// A file that fails to load is explained by what went wrong, not blamed on its format. The server
// is the real transfer.sh; the failures are a file deleted between opening the page and loading the
// preview (real), and a 500 and a dropped connection (routed in the browser). Also a decrypted
// image on a server with no type list.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { canHideMimeTypes, launchBrowser, startServer } from './helpers.mjs';

const PORT_A = Number(process.env.E2E_FAILURE_PORT || 18090);
const PORT_B = Number(process.env.E2E_FAILURE_NOTYPES_PORT || 18091);
const BASE = `http://127.0.0.1:${PORT_A}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
  'base64'
);

let server;
let noTypes;
let browser;

before(async () => {
  server = await startServer({ port: PORT_A });
  if (canHideMimeTypes()) noTypes = await startServer({ port: PORT_B, hideMimeTypes: true });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  noTypes?.stop();
  server?.stop();
});

async function upload(base, name, body, headers = {}) {
  const res = await fetch(`${base}/${encodeURIComponent(name)}`, { method: 'PUT', body, headers });
  if (!res.ok) throw new Error(`PUT ${name} -> ${res.status}`);
  return { url: (await res.text()).trim(), deleteUrl: res.headers.get('x-url-delete') };
}

async function newPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  const dialogs = [];
  const gets = [];
  const heads = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  // Requests for the file itself, other than the page: every GET is a download the server counts.
  page.on('request', (r) => {
    if (r.isNavigationRequest()) return;
    if (r.method() === 'GET' && r.resourceType() !== 'script' && r.resourceType() !== 'stylesheet')
      gets.push(r.url());
    if (r.method() === 'HEAD') heads.push(r.url());
  });
  return { page, context, errors, dialogs, gets, heads };
}

const FILES = [
  ['image', 'pic.png', PNG, 'image/png', /the browser could not load or show this image/],
  [
    'video',
    'clip.mp4',
    Buffer.alloc(2048, 1),
    'video/mp4',
    /the browser could not load or play this video/,
  ],
  [
    'audio',
    'song.mp3',
    Buffer.alloc(2048, 1),
    'audio/mpeg',
    /the browser could not load or play this audio/,
  ],
];

describe('a failed request is not blamed on the file format', () => {
  for (const [kind, name, body, type, formatMessage] of FILES) {
    test(`${kind}: deleted after the page loaded, before the preview is requested`, async () => {
      const { url, deleteUrl } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, errors, gets, heads } = await newPage();
      let deleted = false;
      // The page asks for its limits first. Answer it truthfully, then delete the file, so the
      // preview request that follows is the first to find it gone.
      await page.route(url, async (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() !== 'HEAD' || deleted) return route.continue();
        const response = await route.fetch();
        deleted = true;
        assert.equal((await fetch(deleteUrl, { method: 'DELETE' })).status, 200);
        return route.fulfill({ response });
      });
      await page.goto(url);
      await page.getByText(/Preview not available: this file is no longer available/).waitFor({
        timeout: 15000,
      });
      assert.equal(await page.getByText(formatMessage).count(), 0);
      // The page's own notice agrees once the limits are read again.
      await page
        .getByTestId('limits-notice')
        .getByText(/This file is no longer available/)
        .waitFor({ timeout: 15000 });
      assert.equal(gets.length, 1, `one GET of the file: ${gets}`);
      assert.equal(heads.length, 3, `the limits HEAD, the failure HEAD and the refresh: ${heads}`);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a 500 says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, errors, gets } = await newPage();
      let first = true;
      await page.route(url, (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() === 'HEAD' && first) {
          first = false;
          return route.continue();
        }
        return route.fulfill({ status: 500, body: 'oops' });
      });
      await page.goto(url);
      await page.getByText(/Preview not available: the file could not be loaded/).waitFor({
        timeout: 15000,
      });
      assert.equal(await page.getByText(formatMessage).count(), 0);
      assert.equal(gets.length, 1, `one GET of the file: ${gets}`);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a dropped connection says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, gets } = await newPage();
      let first = true;
      await page.route(url, (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() === 'HEAD' && first) {
          first = false;
          return route.continue();
        }
        return route.abort('connectionreset');
      });
      await page.goto(url);
      await page.getByText(/Preview not available: the file could not be loaded/).waitFor({
        timeout: 15000,
      });
      assert.equal(gets.length, 1, `one GET of the file: ${gets}`);
      await context.close();
    });
  }
});

describe('a decrypted image on a server with no type list', () => {
  const skip = !canHideMimeTypes() && 'this host cannot hide the type lists';
  const sent = (name, body) =>
    upload(`http://127.0.0.1:${PORT_B}`, name, body, {
      'X-Encrypt-Password': 'sesame',
    });
  async function decrypt(page, url) {
    await page.goto(`${url}#encrypted`);
    await page.getByLabel('Password', { exact: true }).fill('sesame');
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
  }

  test('a PNG with no stored type is shown', { skip }, async () => {
    const { url } = await sent('pic.png', PNG);
    const { page, context, errors } = await newPage();
    await decrypt(page, url);
    await page.locator('img[src^="blob:"]').waitFor({ timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelector('img[src^="blob:"]').naturalWidth === 1,
      undefined,
      { timeout: 5000 }
    );
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('an SVG is never rendered', { skip }, async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>';
    for (const name of ['evil.svg', 'EVIL.SVG']) {
      const { url } = await sent(name, svg);
      const { page, context, dialogs } = await newPage();
      await decrypt(page, url);
      await page.getByText(/Preview not available/).waitFor({ timeout: 15000 });
      assert.equal(
        await page.locator('main img, main svg[onload], main object, main iframe').count(),
        0
      );
      assert.deepEqual(dialogs, []);
      await context.close();
    }
  });
});
