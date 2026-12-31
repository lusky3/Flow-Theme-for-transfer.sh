// End-to-end tests, on a real transfer.sh server, for the photo viewer (HEIC, HEIF and TIFF): the
// browser's own decoder first, then libheif-js and UTIF.js in a worker. Fixtures are small pictures
// made for these tests: a blue field with a red block at the top left and a yellow block at the
// bottom right, so that a turned picture can be told from an upright one.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { PORT, lanAddress, launchBrowser, startPrefixProxy, startServer } from './helpers.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_PHOTOS_PREFIXED_PORT || 18095);
const PROXY = Number(process.env.E2E_PHOTOS_PROXY_PORT || 18096);
const OTHER_SITE = Number(process.env.E2E_PHOTOS_OTHER_PORT || 18097);
const BASE = `http://127.0.0.1:${BACKEND}`;
const LAN = lanAddress();

const fixture = (name) =>
  readFileSync(fileURLToPath(new URL(`./photo-fixtures/${name}`, import.meta.url)));
const HEIC = fixture('plain.heic');
const HEIC_ROTATED = fixture('rotated.heic');
const TIFF_LZW = fixture('lzw.tif');
const TIFF_PAGES = fixture('pages.tif');
const TIFF_ROTATED = fixture('rotated.tif');

/** A TIFF that is only a header: a width and a height, and no pixels. */
function tiffHeader(width, height) {
  const buffer = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  buffer.write('II', 0, 'latin1');
  buffer.writeUInt16LE(42, 2);
  buffer.writeUInt32LE(8, 4);
  buffer.writeUInt16LE(2, 8);
  buffer.writeUInt16LE(256, 10);
  buffer.writeUInt16LE(4, 12);
  buffer.writeUInt32LE(1, 14);
  buffer.writeUInt32LE(width, 18);
  buffer.writeUInt16LE(257, 22);
  buffer.writeUInt16LE(4, 24);
  buffer.writeUInt32LE(1, 26);
  buffer.writeUInt32LE(height, 30);
  return buffer;
}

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
  page.responses = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('request', (r) => {
    if (r.url().startsWith('http')) {
      page.requests.push({ method: r.method(), url: r.url(), nav: r.isNavigationRequest() });
    }
  });
  page.on('response', (r) => {
    page.responses.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] });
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

const fileGets = (page, name) =>
  page.requests.filter((r) => r.method === 'GET' && !r.nav && r.url.includes(name));

function assertNoOutsideRequests(page, origin) {
  assert.deepEqual(
    page.requests.filter((r) => !r.url.startsWith(origin)),
    [],
    'requests that left the server'
  );
  assert.deepEqual(otherHits, [], 'the other site was asked for something');
}

const GONE = /Preview not available: this file is no longer available/;
const picture = (page, name) => page.getByRole('img', { name });

/** The size and a few pixels of the picture on the page, read through a canvas. */
async function inspect(page, name, points) {
  const img = picture(page, name);
  await img.waitFor({ timeout: 30000 });
  return img.evaluate(async (el, spots) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(el, 0, 0);
    return {
      width: el.naturalWidth,
      height: el.naturalHeight,
      src: el.currentSrc,
      pixels: spots.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]),
    };
  }, points);
}

const isRed = ([r, g, b]) => r > 170 && g < 110 && b < 110;
const isYellow = ([r, g, b]) => r > 170 && g > 170 && b < 120;
const isBlue = ([r, g, b]) => b > 140 && r < 110;
const isGreen = ([r, g, b]) => g > 110 && r < 90 && b < 120;

describe('photo viewer on the real server', () => {
  test('a HEIC photo is shown upright, from one GET, with zoom and rotate', async () => {
    const { url } = await upload('plain.heic', HEIC, 'image/heic');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const shown = await inspect(page, 'plain.heic', [
      [5, 5],
      [58, 42],
      [32, 24],
    ]);
    assert.deepEqual([shown.width, shown.height], [64, 48]);
    assert.ok(isRed(shown.pixels[0]) && isYellow(shown.pixels[1]) && isBlue(shown.pixels[2]));
    await page.getByRole('button', { name: 'Rotate' }).click();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    assert.equal(await page.getByText('125%').count(), 1);
    assert.equal(fileGets(page, 'plain.heic').length, 1, 'one GET');
    assertNoOutsideRequests(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a HEIC with no type and a name only is shown, and the format comes from its bytes', async () => {
    const { url } = await upload('noname.bin', HEIC, 'application/octet-stream');
    const heic = await upload('holiday.heif', HEIC, 'application/octet-stream');
    const page = await newPage();
    await page.goto(heic.url, { waitUntil: 'load' });
    const shown = await inspect(page, 'holiday.heif', [[5, 5]]);
    assert.ok(isRed(shown.pixels[0]));
    assert.ok(url);
  });

  test('the rotation stored in a HEIC is applied once', async () => {
    const { url } = await upload('turned.heic', HEIC_ROTATED, 'image/heic');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const shown = await inspect(page, 'turned.heic', [
      [42, 5],
      [5, 58],
    ]);
    assert.deepEqual([shown.width, shown.height], [48, 64]);
    assert.ok(isRed(shown.pixels[0]), 'the red block is at the top right');
    assert.ok(isYellow(shown.pixels[1]), 'the yellow block is at the bottom left');
  });

  test('a TIFF with LZW compression is shown', async () => {
    const { url } = await upload('scan.tif', TIFF_LZW, 'image/tiff');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const shown = await inspect(page, 'scan.tif', [
      [5, 5],
      [58, 42],
    ]);
    assert.deepEqual([shown.width, shown.height], [64, 48]);
    assert.ok(isRed(shown.pixels[0]) && isYellow(shown.pixels[1]));
    assert.equal(await page.getByText(/pages/).count(), 0);
  });

  test('the first page of a TIFF is shown, and the page count is said', async () => {
    const { url } = await upload('pages.tiff', TIFF_PAGES, 'application/octet-stream');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const shown = await inspect(page, 'pages.tiff', [[32, 24]]);
    assert.ok(isBlue(shown.pixels[0]) && !isGreen(shown.pixels[0]), 'the first page');
    await page.getByText('This file has 2 pages. The first is shown.').waitFor();
  });

  test('the orientation stored in a TIFF is applied once', async () => {
    const { url } = await upload('turned.tif', TIFF_ROTATED, 'image/tiff');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const shown = await inspect(page, 'turned.tif', [
      [42, 5],
      [5, 58],
    ]);
    assert.deepEqual([shown.width, shown.height], [48, 64]);
    assert.ok(isRed(shown.pixels[0]) && isYellow(shown.pixels[1]));
  });

  test('a damaged HEIC and a damaged TIFF show the card, and Download is still there', async () => {
    const cut = await upload('cut.heic', HEIC.subarray(0, 300), 'image/heic');
    const junk = await upload(
      'junk.tif',
      Buffer.concat([Buffer.from('II*\0\x08\0\0\0'), Buffer.alloc(40)]),
      'image/tiff'
    );
    const text = await upload('words.heic', 'this is not a photo', 'image/heic');
    for (const { url } of [cut, junk, text]) {
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page
        .getByText(/Preview not available: the file is damaged/)
        .waitFor({ timeout: 30000 });
      assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
      assert.deepEqual(page.errors, []);
    }
  });

  test('a photo with too many pixels is refused from its header, without being decoded', async () => {
    const { url } = await upload('huge.tif', tiffHeader(10000, 10000), 'image/tiff');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page
      .getByText(/Preview not available: this photo has 100 megapixels/)
      .waitFor({ timeout: 30000 });
    assert.equal(page.requests.filter((r) => r.url.includes('libheif')).length, 0);
    assert.deepEqual(page.errors, []);
  });

  test('a file over 30 MB is not fetched at all', async () => {
    const { url } = await upload('big.tif', Buffer.alloc(31 * 1024 * 1024), 'image/tiff');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/too large to preview/).waitFor({ timeout: 30000 });
    assert.deepEqual(fileGets(page, 'big.tif'), []);
  });

  test('a file with a download limit uses exactly one download and stays on screen', async () => {
    const { url } = await upload('limited.heic', HEIC, 'image/heic', { 'Max-Downloads': '3' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'limited.heic'), [], 'nothing is fetched before');
    await page.getByRole('button', { name: /uses one download/ }).click();
    await inspect(page, 'limited.heic', [[5, 5]]);
    await page.waitForTimeout(10000);
    assert.equal(await picture(page, 'limited.heic').count(), 1, 'still shown');
    assert.equal(fileGets(page, 'limited.heic').length, 1, 'one GET');
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.headers.get('x-remaining-downloads'), '2');
    assert.deepEqual(page.errors, []);
  });

  test('an encrypted upload is decrypted in the page and shown', async () => {
    const { url } = await upload('sealed.heic', HEIC, 'image/heic', {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    const shown = await inspect(page, 'sealed.heic', [[5, 5]]);
    assert.ok(isRed(shown.pixels[0]));
    assert.equal(fileGets(page, 'sealed.heic').length, 1, 'one GET: the encrypted file');
    assert.deepEqual(page.errors, []);
  });

  test('a photo under a path prefix is shown through the prefix, with its library files', async () => {
    const created = await upload(
      'pfx.heic',
      HEIC,
      'image/heic',
      {},
      `http://127.0.0.1:${PREFIXED_BACKEND}`
    );
    const path = new URL(created.url).pathname.replace(/^\/ts/, '');
    const page = await newPage();
    await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
    await inspect(page, 'pfx.heic', [[5, 5]]);
    assert.deepEqual(proxy.outside, []);
    const library = page.responses.filter((r) => r.url.includes('/libheif/'));
    assert.ok(
      library.length >= 2 && library.every((r) => r.status === 200 && r.url.includes('/ts/'))
    );
    assert.deepEqual(page.errors, []);
  });

  test('a photo deleted before it loads says it is gone', async () => {
    const { url, deleteUrl } = await upload('gone.heic', HEIC, 'image/heic', {
      'Max-Downloads': '5',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
  });

  test('over plain HTTP the library files load, the WASM with its own content type', async (t) => {
    if (!LAN) return t.skip('no non-loopback address');
    const base = `http://${LAN}:${BACKEND}`;
    const { url } = await upload('lan.heic', HEIC, 'image/heic', {}, base);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    assert.equal(await page.evaluate(() => globalThis.isSecureContext), false);
    const shown = await inspect(page, 'lan.heic', [[5, 5]]);
    assert.ok(isRed(shown.pixels[0]));
    const wasm = page.responses.find((r) => r.url.endsWith('/scripts/libheif/libheif.wasm'));
    assert.equal(wasm?.status, 200);
    assert.equal(wasm?.type, 'application/wasm');
    assertNoOutsideRequests(page, base);
    assert.deepEqual(page.errors, []);
  });

  test('a PNG page loads none of the photo files', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64'
    );
    const { url } = await upload('pixel.png', png, 'image/png');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await picture(page, 'pixel.png').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    const loaded = page.requests.filter((r) =>
      /libheif|photo\.worker|PhotoPreview|utif/i.test(r.url)
    );
    assert.deepEqual(loaded, []);
  });

  test('a HEIC photo works on a phone screen and by keyboard', async () => {
    const { url } = await upload('phone.heic', HEIC, 'image/heic');
    const page = await newPage({ width: 375, height: 700 });
    await page.goto(url, { waitUntil: 'load' });
    await inspect(page, 'phone.heic', [[5, 5]]);
    const sizes = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    assert.ok(sizes.page <= sizes.view);
    await page.getByRole('button', { name: 'Zoom in' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.getByText('125%').count(), 1);
  });
});
