// End-to-end tests, on a real transfer.sh server and a real browser, for the TIFF decoder: every kind
// that is promised is shown with the pixels libtiff decodes from the same file (the expected pixels
// come from e2e/photo-fixtures/make-tiffs.py), and every kind that is not promised is refused with a
// reason and never drawn wrong. Chromium has no TIFF decoder, so it is the worker that decodes here.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { PORT, launchBrowser, startServer } from './helpers.mjs';

const BASE = `http://127.0.0.1:${PORT}`;
const dir = fileURLToPath(new URL('./photo-fixtures/tiff/', import.meta.url));
const manifest = JSON.parse(readFileSync(`${dir}manifest.json`, 'utf8'));
const expectedOf = (name) => readFileSync(`${dir}expected/${name}.rgba`);

let server;
let browser;
let page;

before(async () => {
  server = await startServer({ port: PORT });
  browser = await launchBrowser();
  page = await (await browser.newContext()).newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
});

after(async () => {
  await browser?.close();
  server?.stop();
});

async function upload(name, body) {
  const res = await fetch(`${BASE}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': 'image/tiff' },
  });
  assert.ok(res.ok, `PUT ${name} -> ${res.status}`);
  return (await res.text()).trim();
}

/** Opens a file and returns what is on the page: the picture's pixels, or the text of the card. */
async function open(file, body = readFileSync(`${dir}${file}`)) {
  const url = await upload(file, body);
  await page.goto(url, { waitUntil: 'load' });
  const img = page.getByRole('img', { name: file });
  const card = page.getByText(/Preview not available: /);
  const winner = await Promise.race([
    img.waitFor({ timeout: 30000 }).then(() => 'img'),
    card.waitFor({ timeout: 30000 }).then(() => 'card'),
  ]);
  if (winner === 'card') return { card: await card.first().innerText() };
  return img.evaluate(async (el) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(el, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, pixels: [...data] };
  });
}

/** The largest difference of a channel; colour is compared only where the pixel is opaque. */
function largestDifference(shown, expected, alpha) {
  let largest = 0;
  for (let i = 0; i < expected.length; i++) {
    const isAlpha = i % 4 === 3;
    const opaque = !alpha || expected[i - (i % 4) + 3] === 255;
    if (isAlpha || opaque) largest = Math.max(largest, Math.abs(shown[i] - expected[i]));
  }
  return largest;
}

async function assertShown(entry) {
  const shown = await open(entry.file);
  assert.equal(shown.card, undefined, `${entry.file}: ${shown.card}`);
  assert.deepEqual([shown.width, shown.height], [entry.width, entry.height], entry.file);
  const expected = expectedOf(entry.expected);
  const largest = largestDifference(shown.pixels, expected, entry.alpha);
  // 16-bit and CMYK pictures are converted by rounding, so one step is allowed
  assert.ok(largest <= Math.max(entry.tolerance, 1), `${entry.file}: pixels differ by ${largest}`);
}

/** A little-endian TIFF of one strip or tile; `tags` are LONG values, and `data` and `size` are filled in. */
function tiffOf(tags, body) {
  const head = 8 + 2 + tags.length * 12 + 4;
  const out = Buffer.alloc(head + body.length);
  out.write('II');
  out.writeUInt16LE(42, 2);
  out.writeUInt32LE(8, 4);
  out.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, value], i) => {
    const at = 10 + i * 12;
    out.writeUInt16LE(tag, at);
    out.writeUInt16LE(4, at + 2);
    out.writeUInt32LE(1, at + 4);
    out.writeUInt32LE({ data: head, size: body.length }[value] ?? value, at + 8);
  });
  body.copy(out, head);
  return out;
}

const shownBy = (pattern) => manifest.shown.filter((entry) => pattern.test(entry.file));

describe('TIFF files in a real browser', () => {
  test('a deflate TIFF is shown, for compression 8 and 32946, with and without predictor 2', async () => {
    for (const file of [
      'rgb8-strips-deflate8-le.tif',
      'rgb8-strips-deflate32946-le.tif',
      'rgb8-strips-deflate8-pred-le.tif',
      'rgb8-strips-deflate32946-pred-le.tif',
    ]) {
      await assertShown(manifest.shown.find((entry) => entry.file === file));
    }
    assert.deepEqual(page.errors, []);
  });

  test('a deflate strip that is stored with more rows than are left is not dropped', async () => {
    await assertShown(
      manifest.shown.find((entry) => entry.file === 'rgb8-strips-deflate8-padded-last-le.tif')
    );
  });

  const groups = [
    ['8-bit RGB', /^rgb8-/],
    ['8-bit RGBA', /^rgba8-/],
    ['8-bit grey and white-is-zero grey', /^grey8w?-/],
    ['8-bit palette', /^pal8-/],
    ['8-bit CMYK', /^cmyk8-/],
    ['16-bit RGB', /^rgb16-/],
    ['16-bit grey', /^grey16-/],
    ['1-bit, black or white is zero, with CCITT G4', /^bilevelw?-/],
    ['JPEG', /-jpeg-/],
  ];
  for (const [label, pattern] of groups) {
    test(`${label}: every file is shown with libtiff's pixels`, async () => {
      const entries = shownBy(pattern).filter(
        (entry) => label === 'JPEG' || !/-jpeg-/.test(entry.file)
      );
      assert.ok(entries.length > 0, label);
      for (const entry of entries) await assertShown(entry);
      assert.deepEqual(page.errors, []);
    });
  }

  test('every kind that is not verified is refused with its own reason, and Download stays', async () => {
    for (const { file, reason } of manifest.refused) {
      const shown = await open(file);
      assert.ok(shown.card, `${file} was drawn`);
      assert.match(shown.card, /Preview not available: this kind of TIFF \(/, file);
      assert.ok(shown.card.toLowerCase().includes(reason.toLowerCase()), `${file}: ${shown.card}`);
      assert.doesNotMatch(shown.card, /damaged/, file);
      assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    }
    assert.deepEqual(page.errors, []);
  });

  test('a TIFF whose strips lie outside the file is damaged', async () => {
    for (const file of manifest.damaged) {
      const shown = await open(file);
      assert.match(shown.card ?? '', /Preview not available: the file is damaged/, file);
    }
  });

  test('a tiny TIFF cannot make the page unpack hundreds of megabytes', async () => {
    const grey = [
      [256, 64],
      [257, 64],
      [258, 8],
    ];
    // 300 MB of white behind a strip of 4 KB: only the strip is unpacked, and it is shown
    const bomb = tiffOf(
      [...grey, [259, 8], [262, 1], [273, 'data'], [277, 1], [278, 64], [279, 'size']],
      deflateSync(Buffer.alloc(300 * 1024 * 1024, 255))
    );
    const shown = await open('bomb.tif', bomb);
    assert.equal(shown.card, undefined);
    assert.ok(shown.pixels.every((value) => value === 255));
    const tile = tiffOf(
      [
        ...grey,
        [259, 5],
        [262, 1],
        [277, 1],
        [322, 32000],
        [323, 32000],
        [324, 'data'],
        [325, 'size'],
      ],
      Buffer.from([0x80, 0x40, 0x10, 0])
    );
    assert.match((await open('tile.tif', tile)).card ?? '', /very large tiles/);
    assert.deepEqual(page.errors, []);
  });

  test('a chain of directories that loops, or a strip that claims gigabytes, is answered at once', async () => {
    const plain = readFileSync(`${dir}rgb8-strips-lzw-le.tif`);
    const at = plain.readUInt32LE(4);
    const looped = Buffer.from(plain);
    looped.writeUInt32LE(at, at + 2 + plain.readUInt16LE(at) * 12);
    const white = [
      [256, 64],
      [257, 64],
      [258, 8],
      [259, 1],
      [262, 1],
      [273, 'data'],
      [277, 1],
      [278, 64],
      [279, 0xfffffff0],
    ];
    for (const [name, body] of [
      ['loop.tif', looped],
      ['claims.tif', tiffOf(white, Buffer.alloc(64 * 64, 255))],
    ]) {
      const started = Date.now();
      const shown = await open(name, body);
      assert.equal(shown.card, undefined, `${name}: ${shown.card}`);
      // far below the 20 seconds after which the decoder is stopped
      assert.ok(Date.now() - started < 10_000, name);
    }
    assert.deepEqual(page.errors, []);
  });

  test('a BigTIFF is refused by name, not called damaged', async () => {
    const big = Buffer.from([0x49, 0x49, 0x2b, 0, 8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.match((await open('big.tif', big)).card ?? '', /this kind of TIFF \(BigTIFF\)/);
  });
});
