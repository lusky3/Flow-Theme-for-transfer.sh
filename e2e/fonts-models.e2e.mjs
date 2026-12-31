// End-to-end tests, on a real transfer.sh server, for the font viewer (.ttf .otf .woff .woff2) and the
// 3D model viewer (.stl .obj .glb). The files are written by e2e/font-fixtures.mjs and
// e2e/model-fixtures.mjs. Where a browser has no WebGL (a CI browser may not), the model tests check
// that the card is shown instead, and say so in their output.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PORT, lanAddress, launchBrowser, startPrefixProxy, startServer } from './helpers.mjs';
import { ttf, woff, woff2 } from './font-fixtures.mjs';
import {
  assemblyGlb,
  bigBinaryStl,
  bigObj,
  binaryStl,
  cubeAsciiStl,
  cubeBinaryStl,
  cubeGlb,
  cubeObj,
  dracoGlb,
  externalGlb,
  hugeAccessorGlb,
  manyPrimitivesGlb,
  reusedMeshGlb,
  reusedNodesGlb,
  spreadNodesGlb,
} from './model-fixtures.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_MODELS_PREFIXED_PORT || 18115);
const PROXY = Number(process.env.E2E_MODELS_PROXY_PORT || 18116);
const OTHER_SITE = Number(process.env.E2E_MODELS_OTHER_PORT || 18117);
const BASE = `http://127.0.0.1:${BACKEND}`;
const LAN = lanAddress();
const OCTET = 'application/octet-stream';
/** The page must show a large file this soon after it is opened. */
const SHOWN_WITHIN_MS = 10_000;
const GONE = /Preview not available: this file is no longer available/;
const PASSWORD = 'hunter2-pass';

let server;
let prefixed;
let proxy;
let other;
let browser;
let hasWebGl = false;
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
  const probe = await browser.newPage();
  hasWebGl = await probe.evaluate(() => {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  });
  await probe.close();
  console.log(
    hasWebGl
      ? 'WebGL is available in this browser: the models are drawn and compared'
      : 'NO WebGL in this browser: the model tests check that the card is shown instead'
  );
});

after(async () => {
  await browser?.close();
  other?.close();
  proxy?.stop();
  prefixed?.stop();
  server?.stop();
});

async function newPage(viewport, extra = {}) {
  const context = await browser.newContext({ ...(viewport ? { viewport } : {}), ...extra });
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
    page.responses.push({ url: r.url(), status: r.status() });
  });
  return page;
}

async function upload(name, body, type = OCTET, headers = {}, base = BASE) {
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

/** How long the page takes to answer a request from the test, which tells whether it is blocked. */
const responseTime = async (page) => {
  const started = Date.now();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(1))));
  return Date.now() - started;
};

const download = (page) => page.getByRole('link', { name: 'Download' });
const sample = (page) => page.getByRole('region', { name: 'Uppercase' });
const viewer = (page) => page.getByRole('application');
const NO_WEBGL = /Preview not available: this browser cannot draw 3D graphics/;

/** Waits for a model to be on screen: the viewer with its summary, or, with no WebGL, the card. */
async function modelShown(page, summary, timeout = 30000) {
  if (!hasWebGl) {
    await page.getByText(NO_WEBGL).waitFor({ timeout });
    assert.equal(await download(page).count(), 1, 'Download is still there');
    return false;
  }
  await viewer(page).waitFor({ timeout });
  await page.getByText(summary).waitFor({ timeout });
  return true;
}

/** Screenshots of the picture until two in a row are the same, so a drawing that is still going is not compared. */
/** A key pressed with the picture focused. */
async function press(page, key) {
  await viewer(page).focus();
  await page.keyboard.press(key);
}

/**
 * The share of pixels that differ clearly between two pictures (PNG), decoded in the page. Two
 * drawings of the same view can differ by a few edge pixels, so "the same" means almost none.
 */
async function difference(page, a, b) {
  return page.evaluate(
    async ([first, second]) => {
      const load = (data) =>
        new Promise((resolve) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.src = `data:image/png;base64,${data}`;
        });
      const pixels = async (data) => {
        const image = await load(data);
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      };
      const [p, q] = await Promise.all([pixels(first), pixels(second)]);
      let different = 0;
      for (let i = 0; i < p.length; i += 4) {
        const d =
          Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]);
        if (d > 30) different++;
      }
      return different / (p.length / 4);
    },
    [a.toString('base64'), b.toString('base64')]
  );
}

const SAME_BELOW = 0.002;
const DIFFERENT_ABOVE = 0.005;

async function assertSame(page, a, b, message) {
  const share = await difference(page, a, b);
  assert.ok(share < SAME_BELOW, `${message} (${share} of the pixels differ)`);
}

async function assertChanged(page, a, b, message) {
  const share = await difference(page, a, b);
  assert.ok(share > DIFFERENT_ABOVE, `${message} (${share} of the pixels differ)`);
}

async function stableShot(page) {
  // the canvas alone, so that the ring around the focused picture is not compared
  const picture = page.locator('canvas');
  // nothing focused, so that the ring of the focus does not change the corners of the picture
  await page.evaluate(() => document.activeElement?.blur());
  // always from the same scroll position: a picture that is a pixel off is not the same picture
  await page.evaluate(() => window.scrollTo(0, 0));
  let last = await picture.screenshot();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const next = await picture.screenshot();
    if (next.equals(last)) return next;
    last = next;
  }
  return last;
}

describe('font viewer on the real server', () => {
  test('each kind of font is shown with its alphabet, digits, punctuation and sizes, after one GET', async () => {
    for (const [name, body, type] of [
      ['plain.ttf', ttf(), 'font/ttf'],
      ['plain.otf', ttf(), OCTET],
      ['plain.woff', woff(), 'font/woff'],
      ['plain.woff2', woff2(), 'font/woff2'],
      ['nameonly.woff2', woff2(), OCTET],
    ]) {
      const { url } = await upload(name, body, type);
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await sample(page).waitFor({ timeout: 30000 });
      assert.equal(await page.getByRole('region', { name: 'Lowercase' }).count(), 1, name);
      assert.equal(await page.getByRole('region', { name: 'Digits' }).count(), 1, name);
      assert.equal(await page.getByRole('region', { name: 'Punctuation' }).count(), 1, name);
      assert.equal(
        await page.getByLabel(/^The quick brown fox .* at \d+ pixels$/).count(),
        6,
        name
      );
      assert.equal(fileGets(page, name).length, 1, `${name}: one GET`);
      assert.equal(await download(page).count(), 1);
      assertNoOutsideRequests(page, BASE);
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('the font is loaded under a name of its own and drawn', async () => {
    const { url } = await upload('square.ttf', ttf(), 'font/ttf');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await sample(page).waitFor({ timeout: 30000 });
    const own = () =>
      page.evaluate(() => [...document.fonts].map((f) => `${f.family}:${f.status}`));
    const faces = await own();
    const added = faces.filter(
      (f) => f.startsWith('flow-preview-') || f.startsWith('"flow-preview-')
    );
    assert.equal(added.length, 1, JSON.stringify(faces));
    assert.match(added[0], /:loaded$/);
    // the letter A of this font is a square: wider than the same letter of the page's font
    const widths = await page.evaluate(async () => {
      const family = [...document.fonts].find((f) => f.family.includes('flow-preview-')).family;
      const measure = (font) => {
        const span = document.createElement('span');
        span.style.cssText = `font:40px ${font};position:absolute;visibility:hidden`;
        span.textContent = 'A';
        document.body.append(span);
        const width = span.getBoundingClientRect().width;
        span.remove();
        return width;
      };
      return { own: measure(family), plain: measure('sans-serif') };
    });
    assert.notEqual(widths.own, widths.plain);
  });

  test('you can type your own text, up to 200 characters', async () => {
    const { url } = await upload('type.woff2', woff2(), 'font/woff2');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const box = page.getByLabel('Type your own text');
    await box.waitFor({ timeout: 30000 });
    await box.fill('Hello 123');
    assert.equal(await page.getByLabel('Your text in type.woff2').innerText(), 'Hello 123');
    await box.focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText('x'.repeat(500));
    assert.equal((await box.inputValue()).length, 200);
  });

  test('a file the browser rejects shows the card, with Download', async () => {
    const { url } = await upload(
      'broken.ttf',
      Buffer.from('this is not a font at all'),
      'font/ttf'
    );
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(/Preview not available: the browser could not read this font/).waitFor({
      timeout: 30000,
    });
    assert.equal(await download(page).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('a font over 10 MB is not fetched at all', async () => {
    const { url } = await upload('huge.ttf', Buffer.alloc(11 * 1024 * 1024), 'font/ttf');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page
      .getByText(/larger than 10 MB|too large/i)
      .first()
      .waitFor({ timeout: 20000 });
    assert.equal(fileGets(page, 'huge.ttf').length, 0);
  });

  test('a font with a download limit is not fetched until you agree, then uses one download and stays', async () => {
    const { url } = await upload('limited.woff2', woff2(), 'font/woff2', { 'Max-Downloads': '3' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'limited.woff2'), []);
    assert.equal(page.requests.filter((r) => /FontPreview/.test(r.url)).length, 0);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await sample(page).waitFor({ timeout: 30000 });
    await page.waitForTimeout(10000);
    assert.equal(await sample(page).count(), 1, 'still shown after 10 seconds');
    assert.equal(fileGets(page, 'limited.woff2').length, 1);
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.headers.get('x-remaining-downloads'), '2');
  });

  test('an encrypted font is shown after decryption, with one GET', async () => {
    const { url } = await upload('sealed.woff2', woff2(), 'font/woff2', {
      'X-Encrypt-Password': PASSWORD,
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    const saved = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await saved.catch(() => undefined);
    await sample(page).waitFor({ timeout: 30000 });
    assert.equal(fileGets(page, 'sealed.woff2').length, 1);
    assert.deepEqual(page.errors, []);
  });

  test('a font deleted before it loads says it is gone, and Download is still there', async () => {
    const { url, deleteUrl } = await upload('gone.woff2', woff2(), 'font/woff2', {
      'Max-Downloads': '5',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
    assert.equal(await download(page).count(), 1);
    assert.equal(await page.getByText(/damaged|could not read this font/).count(), 0);
  });
});

describe('3D model viewer on the real server', () => {
  const MODELS = [
    ['cube.stl', cubeBinaryStl, '12 triangles, size 2 × 2 × 2 units'],
    ['ascii.stl', cubeAsciiStl, '12 triangles, size 2 × 2 × 2 units'],
    ['cube.obj', cubeObj, '12 triangles, size 2 × 2 × 2 units'],
    ['cube.glb', cubeGlb, '12 triangles, size 2 × 2 × 2 units'],
  ];

  test('each kind of model is drawn, by keyboard and buttons it turns, zooms and resets, after one GET', async () => {
    for (const [name, make, summary] of MODELS) {
      const { url } = await upload(name, make());
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      if (!(await modelShown(page, summary))) continue;
      await viewer(page).focus();
      const first = await stableShot(page);
      await press(page, 'ArrowRight');
      const turned = await stableShot(page);
      await assertChanged(page, turned, first, `${name}: the picture changes when it is turned`);
      await press(page, '+');
      const closer = await stableShot(page);
      await assertChanged(page, closer, turned, `${name}: and when it is zoomed`);
      await press(page, '0');
      await assertSame(
        page,
        await stableShot(page),
        first,
        `${name}: Reset returns to the first view`
      );
      await page.getByRole('button', { name: 'Rotate down' }).click();
      await assertChanged(page, await stableShot(page), first, `${name}: the buttons turn it`);
      await page.getByRole('button', { name: 'Reset view' }).click();
      await assertSame(page, await stableShot(page), first, `${name}: the button resets`);
      // a drag turns it, and the wheel zooms
      const box = await viewer(page).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await assertChanged(page, await stableShot(page), first, `${name}: a drag turns it`);
      assert.equal(fileGets(page, name).length, 1, `${name}: one GET`);
      assert.equal(page.requests.filter((r) => /\.mtl/.test(r.url)).length, 0, 'no material file');
      assertNoOutsideRequests(page, BASE);
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('the picture has words for a screen reader and the page can still be scrolled', async () => {
    const { url } = await upload('words.glb', cubeGlb());
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    if (!(await modelShown(page, '12 triangles'))) return;
    const label = await viewer(page).getAttribute('aria-label');
    assert.match(label, /3D model words\.glb\. 12 triangles/);
    assert.match(label, /Arrow keys turn it/);
    assert.equal(await page.getByRole('toolbar', { name: 'View controls' }).count(), 1);
    for (const name of [
      'Rotate left',
      'Rotate right',
      'Rotate up',
      'Rotate down',
      'Zoom in',
      'Zoom out',
      'Reset view',
    ]) {
      assert.equal(await page.getByRole('button', { name }).count(), 1, name);
    }
    assert.equal(await page.locator('canvas').getAttribute('aria-hidden'), 'true');
    assert.equal(
      await page.locator('canvas').evaluate((c) => getComputedStyle(c).touchAction),
      'pan-y'
    );
  });

  test('on a phone it fits the width and a finger can scroll the page from the picture', async (t) => {
    const { url } = await upload('phone.stl', cubeBinaryStl());
    const page = await newPage({ width: 375, height: 700 }, { hasTouch: true, isMobile: true });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(url, { waitUntil: 'load' });
    if (!(await modelShown(page, '12 triangles'))) return;
    const sizes = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    assert.ok(sizes.page <= sizes.view, `no sideways scroll: ${JSON.stringify(sizes)}`);
    const box = await viewer(page).boundingBox();
    assert.ok(box.width <= 375, `the picture is ${box.width} wide`);
    if (browser.browserType().name() !== 'chromium') {
      return t.diagnostic('the touch gestures are checked in Chromium');
    }
    const client = await page.context().newCDPSession(page);
    const swipe = async (dx, dy) => {
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      for (let i = 1; i <= 12; i++) {
        const point = { x: x + (dx * i) / 12, y: y + (dy * i) / 12 };
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
        await page.waitForTimeout(16);
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
    };
    // up and down on the picture scrolls the page
    const before = await page.evaluate(() => window.scrollY);
    await swipe(0, -240);
    assert.ok((await page.evaluate(() => window.scrollY)) > before + 50, 'the page scrolled');
    // sideways on the picture turns the model
    await page.evaluate(() => window.scrollTo(0, 0));
    const still = await stableShot(page);
    await swipe(-120, 0);
    await assertChanged(page, await stableShot(page), still, 'a sideways swipe turns the model');
    await viewer(page).focus();
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('role')),
      'application'
    );
  });

  test('a model with a download limit uses exactly one download and stays on screen', async () => {
    const { url } = await upload('limited.glb', cubeGlb(), OCTET, { 'Max-Downloads': '3' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.deepEqual(fileGets(page, 'limited.glb'), []);
    assert.equal(
      page.requests.filter((r) => /ModelPreview|GLTFLoader|three/i.test(r.url)).length,
      0,
      'no library code before'
    );
    await page.getByRole('button', { name: /uses one download/ }).click();
    await modelShown(page, '12 triangles');
    await page.waitForTimeout(10000);
    if (hasWebGl) assert.equal(await viewer(page).count(), 1, 'still shown after 10 seconds');
    assert.equal(fileGets(page, 'limited.glb').length, 1, 'one GET');
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.headers.get('x-remaining-downloads'), '2');
    assert.deepEqual(page.errors, []);
  });

  test('an encrypted model is shown after decryption, with one GET', async () => {
    const { url } = await upload('sealed.stl', cubeBinaryStl(), OCTET, {
      'X-Encrypt-Password': PASSWORD,
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    const saved = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await saved.catch(() => undefined);
    await modelShown(page, '12 triangles');
    assert.equal(fileGets(page, 'sealed.stl').length, 1);
    assert.deepEqual(page.errors, []);
  });

  test('models under a path prefix are shown through it, with their workers and loader', async () => {
    const base = `http://127.0.0.1:${PREFIXED_BACKEND}`;
    for (const [name, make] of [
      ['pfx.glb', cubeGlb],
      ['pfx.stl', cubeBinaryStl],
      ['pfx.obj', cubeObj],
    ]) {
      const created = await upload(name, make(), OCTET, {}, base);
      const path = new URL(created.url).pathname.replace(/^\/ts/, '');
      const page = await newPage();
      await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
      await modelShown(page, '12 triangles');
      assert.deepEqual(proxy.outside, [], name);
      const scripts = page.responses.filter((r) =>
        /\/scripts\/(ModelPreview|GLTFLoader|stl\.worker|obj\.worker)/.test(r.url)
      );
      assert.ok(
        scripts.length >= 1 && scripts.every((r) => r.status === 200 && r.url.includes('/ts/')),
        name
      );
      assert.deepEqual(page.errors, [], name);
    }
    const font = await upload('pfx.woff2', woff2(), 'font/woff2', {}, base);
    const page = await newPage();
    await page.goto(
      `http://127.0.0.1:${PROXY}/ts${new URL(font.url).pathname.replace(/^\/ts/, '')}`,
      {
        waitUntil: 'load',
      }
    );
    await sample(page).waitFor({ timeout: 30000 });
    assert.deepEqual(proxy.outside, []);
  });

  test('a model deleted before it loads says it is gone, and Download is still there', async () => {
    const { url, deleteUrl } = await upload('gone.glb', cubeGlb(), OCTET, { 'Max-Downloads': '5' });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
    assert.equal(await download(page).count(), 1);
    assert.equal(await page.getByText(/damaged/).count(), 0, 'the file is not blamed');
  });

  test('a model over 25 MB is not fetched at all', async () => {
    const { url } = await upload('huge.stl', Buffer.alloc(26 * 1024 * 1024), OCTET);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page
      .getByText(/larger than 25 MB|too large/i)
      .first()
      .waitFor({ timeout: 20000 });
    assert.equal(fileGets(page, 'huge.stl').length, 0);
  });

  test('damaged models, and one with too many triangles in its header, show the card', async () => {
    const cases = [
      ['cut.stl', cubeBinaryStl().subarray(0, 300), /damaged or is not a 3D model/],
      ['lies.stl', binaryStl([], 4_000_000_000), /(no triangles|damaged or is not a 3D model)/],
      ['broken.obj', Buffer.from('v 0 0 0\nf 1 2 9\n'), /damaged or is not a 3D model/],
      ['empty.obj', Buffer.from('# nothing\n'), /no triangles/],
      [
        'broken.glb',
        Buffer.from('not a glb at all, but long enough to be checked'),
        /damaged or is not a 3D model/,
      ],
    ];
    for (const [name, body, reason] of cases) {
      const { url } = await upload(name, body);
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByText(reason).waitFor({ timeout: 30000 });
      assert.equal(await download(page).count(), 1, name);
      assert.ok((await responseTime(page)) < 2000, `${name}: the page still answers`);
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('GLB files that ask for too much, or for other files, show the card at once and load nothing', async () => {
    const cases = [
      ['accessor.glb', hugeAccessorGlb(), /more memory or more parts/],
      ['reused.glb', reusedMeshGlb(), /more memory or more parts/],
      ['primitives.glb', manyPrimitivesGlb(10_000), /more memory or more parts/],
      ['parts.glb', reusedNodesGlb(5001, 2), /more memory or more parts/],
      ['spread-over.glb', spreadNodesGlb(10_001), /more memory or more parts/],
      ['stacked-over.glb', reusedNodesGlb(49_000), /more memory or more parts/],
      ['draco.glb', dracoGlb(), /KHR_draco_mesh_compression/],
      ['external.glb', externalGlb(), /needs files outside it/],
    ];
    for (const [name, body, reason] of cases) {
      assert.ok(body.length < 1_000_000, `${name} is ${body.length} bytes`);
      const { url } = await upload(name, body);
      const page = await newPage();
      const started = Date.now();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByText(reason).waitFor({ timeout: 10000 });
      const elapsed = Date.now() - started;
      assert.ok(elapsed < 5000, `${name}: shown after ${elapsed} ms`);
      assert.equal(await page.locator('canvas').count(), 0, `${name}: nothing was drawn`);
      assert.equal(page.requests.filter((r) => /GLTFLoader|\.bin/.test(r.url)).length, 0, name);
      assert.equal(await download(page).count(), 1, name);
      assert.ok((await responseTime(page)) < 1000, `${name}: the page still answers`);
      assertNoOutsideRequests(page, BASE);
    }
  });

  test('GLB files with as many parts as are accepted are shown, spread out or on top of each other', async () => {
    // The limit of parts is what keeps a redraw from blocking the page for seconds; it was measured
    // (README.md). What is asserted here does not depend on how fast the machine is: the model is
    // shown, the page answers when it is done, nothing fails, and the generous limits only catch a hang.
    const cases = [
      ['spread.glb', spreadNodesGlb(10_000), /^120,000 triangles/],
      ['stacked.glb', reusedNodesGlb(3000), /^36,000 triangles/],
      ['primitives.glb', manyPrimitivesGlb(5000), /^60,000 triangles/],
      // every part covers the whole picture
      ['crowded.glb', reusedNodesGlb(10_000), /^120,000 triangles/],
    ];
    for (const [name, body, summary] of cases) {
      const { url } = await upload(name, body);
      const page = await newPage();
      const started = Date.now();
      await page.goto(url, { waitUntil: 'load' });
      if (hasWebGl) {
        await page.getByText(summary).waitFor({ timeout: 60000 });
        // a screenshot waits for the graphics card, so this is when the picture is really drawn
        const summarised = Date.now() - started;
        await page.locator('canvas').screenshot({ timeout: 60000 });
        console.log(
          `${name}: summary after ${summarised} ms, drawn after ${Date.now() - started} ms`
        );
      } else {
        await page.getByText(NO_WEBGL).waitFor({ timeout: 5000 });
      }
      assert.ok((await responseTime(page)) < 30000, `${name}: the page answers`);
      assert.deepEqual(page.errors, [], name);
      await page.close();
    }
  });

  test('a binary STL and an OBJ close to 25 MB show within 10 seconds and the page responds', async () => {
    for (const [name, body, summary] of [
      ['large.stl', bigBinaryStl(), /^520,000 triangles, size /],
      ['large.obj', bigObj(), /^\d{3},\d{3} triangles, size /],
    ]) {
      assert.ok(
        body.length > 24 * 1000 * 1000 && body.length <= 25 * 1024 * 1024,
        `${name}: ${body.length} bytes`
      );
      const { url } = await upload(name, body);
      const page = await newPage();
      const started = Date.now();
      await page.goto(url, { waitUntil: 'load' });
      if (hasWebGl) {
        await page.getByText(summary).waitFor({ timeout: SHOWN_WITHIN_MS });
      } else {
        await page.getByText(NO_WEBGL).waitFor({ timeout: SHOWN_WITHIN_MS });
      }
      const elapsed = Date.now() - started;
      const answer = await responseTime(page);
      await download(page).focus();
      console.log(
        `${name}: ${body.length} bytes, shown after ${elapsed} ms, page answers in ${answer} ms`
      );
      assert.ok(elapsed < SHOWN_WITHIN_MS, `${name}: shown after ${elapsed} ms`);
      assert.ok(answer < 1000, `${name}: the page answers in ${answer} ms`);
      assert.deepEqual(page.errors, [], name);
      assertNoOutsideRequests(page, BASE);
    }
  });

  test('without WebGL, or with it lost, the card is shown', async () => {
    const { url } = await upload('nogl.stl', cubeBinaryStl());
    const page = await newPage();
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return /webgl/.test(type) ? null : original.call(this, type, ...rest);
      };
    });
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText(NO_WEBGL).waitFor({ timeout: 30000 });
    assert.equal(await download(page).count(), 1);
    assert.deepEqual(page.errors, []);
    if (!hasWebGl) return;
    const lost = await upload('lost.stl', cubeBinaryStl());
    const other = await newPage();
    await other.goto(lost.url, { waitUntil: 'load' });
    await viewer(other).waitFor({ timeout: 30000 });
    await other.getByText('12 triangles').waitFor();
    await other.evaluate(() => {
      const canvas = document.querySelector('canvas');
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
    });
    await other.getByText(/Preview not available: the browser stopped the 3D graphics/).waitFor({
      timeout: 10000,
    });
    assert.equal(await other.locator('canvas').count(), 0, 'the canvas is gone');
  });

  test('over plain HTTP a font and a model are shown', async (t) => {
    if (!LAN) return t.skip('no non-loopback address');
    const base = `http://${LAN}:${BACKEND}`;
    const font = await upload('lan.woff2', woff2(), 'font/woff2', {}, base);
    const model = await upload('lan.glb', cubeGlb(), OCTET, {}, base);
    for (const [url, ready] of [
      [font.url, (p) => sample(p).waitFor({ timeout: 30000 })],
      [model.url, (p) => modelShown(p, '12 triangles')],
    ]) {
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      assert.equal(await page.evaluate(() => globalThis.isSecureContext), false);
      await ready(page);
      assertNoOutsideRequests(page, base);
      assert.deepEqual(page.errors, []);
    }
  });

  test('a text file loads none of the font or model files', async () => {
    const { url } = await upload('notes.txt', 'plain notes', 'text/plain');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('plain notes').first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    const loaded = page.requests.filter((r) =>
      /ModelPreview|FontPreview|GLTFLoader|stl\.worker|obj\.worker|model\/LICENSE/i.test(r.url)
    );
    assert.deepEqual(loaded, []);
  });

  test('the licence of three.js ships with the theme', async () => {
    const res = await fetch(`${BASE}/scripts/model/LICENSE.txt`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /three\.js \d+\.\d+\.\d+ \(MIT\)/);
    assert.match(text, /Permission is hereby granted, free of charge/);
  });

  test('an assembly of 300 parts is sharp once it is still, first view and zoomed, and keeps one size while it moves', async (t) => {
    const { url } = await upload('assembly.glb', assemblyGlb(300), OCTET);
    const page = await newPage({ width: 830, height: 900 });
    await page.goto(url, { waitUntil: 'load' });
    if (!(await modelShown(page, '3,600 triangles'))) return;
    const ratio = () =>
      page.evaluate(() => {
        const canvas = document.querySelector('canvas');
        return canvas.width / canvas.clientWidth;
      });
    const wanted = await page.evaluate(() => Math.min(2, window.devicePixelRatio || 1));
    await page.waitForFunction(
      (full) => {
        const canvas = document.querySelector('canvas');
        return canvas.width / canvas.clientWidth >= full - 0.01;
      },
      wanted,
      { timeout: 3000 }
    );
    assert.ok((await ratio()) >= wanted - 0.01, 'sharp in the first view');
    const box = await viewer(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // the sizes that the picture has while a gesture goes on
    await page.evaluate(() => {
      window.__sizes = new Set();
      window.__last = 0;
      window.addEventListener('wheel', () => (window.__last = performance.now()), true);
      setInterval(() => {
        const canvas = document.querySelector('canvas');
        window.__sizes.add(canvas.width);
      }, 5);
    });
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(30);
    }
    const sizes = await page.evaluate(() => [...window.__sizes]);
    assert.ok(sizes.length <= 3, `one size in the gesture, plus the start and the end: ${sizes}`);
    await page.waitForFunction(
      ([full, last]) => {
        const canvas = document.querySelector('canvas');
        return (
          canvas.width / canvas.clientWidth >= full - 0.01 &&
          performance.now() - window.__last < 20_000 &&
          last >= 0
        );
      },
      [wanted, 0],
      { timeout: 4000 }
    );
    const settledAfter = await page.evaluate(() => performance.now() - window.__last);
    t.diagnostic(`zoomed picture was sharp ${Math.round(settledAfter)} ms after the last zoom`);
    assert.ok((await ratio()) >= wanted - 0.01, 'sharp once zoomed in and still');
    assert.ok(settledAfter < 3000, `within a few seconds of the last zoom (${settledAfter} ms)`);
    await page.context().close();
  });

  test('a font and a model work in the dark and by keyboard', async () => {
    const font = await upload('dark.woff2', woff2(), 'font/woff2');
    const model = await upload('dark.glb', cubeGlb());
    const page = await newPage({ width: 375, height: 700 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(font.url, { waitUntil: 'load' });
    await sample(page).waitFor({ timeout: 30000 });
    await page.getByLabel('Type your own text').focus();
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT');
    const sizes = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      view: window.innerWidth,
    }));
    assert.ok(sizes.page <= sizes.view, `no sideways scroll: ${JSON.stringify(sizes)}`);
    await page.goto(model.url, { waitUntil: 'load' });
    if (await modelShown(page, '12 triangles')) {
      await page.keyboard.press('Tab');
      await viewer(page).focus();
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('role')),
        'application'
      );
    }
  });
});
