// A file that fails to load is explained by what went wrong, not blamed on its format. The server
// is the real transfer.sh; the failures are a file deleted between opening the page and loading the
// preview (real), and a 500 and a dropped connection (routed in the browser). Also a decrypted
// image on a server with no type list.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { canHideMimeTypes, launchBrowser, startServer } from './helpers.mjs';
import { cubeGlb } from './model-fixtures.mjs';
import { makePdf } from './pdf-fixtures.mjs';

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
// without WebGL the 3D viewer shows its card before it asks for the glTF loader
let hasWebGl = false;

before(async () => {
  server = await startServer({ port: PORT_A });
  if (canHideMimeTypes()) noTypes = await startServer({ port: PORT_B, hideMimeTypes: true });
  browser = await launchBrowser();
  const probe = await browser.newPage();
  hasWebGl = await probe.evaluate(() => {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  });
  await probe.close();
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

async function newPage(fileUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  const dialogs = [];
  // The method of every request for the file itself, in order. Every GET is a download the server
  // counts; a media element may repeat its own GET in some browsers, the page must not.
  const events = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  page.on('request', (r) => {
    if (!r.isNavigationRequest() && r.url() === fileUrl) events.push(r.method());
  });
  return { page, context, errors, dialogs, events };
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

/** The failure HEAD is the second HEAD (the first reads the limits): no GET may follow it. */
function assertNoRequestAfterFailure(events, kind) {
  const failure = events.indexOf('HEAD', events.indexOf('HEAD') + 1);
  assert.ok(failure > 0, `the failure HEAD was sent: ${events}`);
  assert.ok(!events.slice(failure).includes('GET'), `no GET after the failure: ${events}`);
  if (kind === 'image') assert.equal(events.filter((m) => m === 'GET').length, 1, `${events}`);
}

describe('a failed request is not blamed on the file format', () => {
  for (const [kind, name, body, type, formatMessage] of FILES) {
    test(`${kind}: deleted after the page loaded, before the preview is requested`, async () => {
      const { url, deleteUrl } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, errors, events } = await newPage(url);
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
      assertNoRequestAfterFailure(events, kind);
      assert.equal(
        events.filter((m) => m === 'HEAD').length,
        3,
        `limits, failure, refresh: ${events}`
      );
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a 500 says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, errors, events } = await newPage(url);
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
      assertNoRequestAfterFailure(events, kind);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a dropped connection says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, { 'Content-Type': type });
      const { page, context, events } = await newPage(url);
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
      assertNoRequestAfterFailure(events, kind);
      await context.close();
    });
  }
});

// Code, Markdown and a file of unknown type (sniffed) load the file with a GET and nothing else: the
// status of that one answer says why it failed, so no HEAD is sent for it and no GET follows it.
const TEXT_FILES = [
  ['code', 'main.py', 'print("hi")\n'],
  ['markdown', 'readme.md', '# Title\n\nbody\n'],
  ['unknown extension', 'NOTES.zzq', 'plain notes\n'],
];

/** One HEAD (the limits), then exactly one GET; the refresh after a gone file adds a HEAD. */
function assertTextRequests(events, expected) {
  assert.deepEqual(events, expected, `requests for the file: ${events}`);
}

describe('a code, Markdown or sniffed preview says why it failed to load', () => {
  for (const [kind, name, body] of TEXT_FILES) {
    test(`${kind}: deleted after the page loaded, before the content is requested`, async () => {
      const { url, deleteUrl } = await upload(BASE, name, body, {
        'Content-Type': 'application/octet-stream',
      });
      const { page, context, errors, events } = await newPage(url);
      let deleted = false;
      await page.route(url, async (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() !== 'HEAD' || deleted) return route.continue();
        const response = await route.fetch();
        deleted = true;
        assert.equal((await fetch(deleteUrl, { method: 'DELETE' })).status, 200);
        return route.fulfill({ response });
      });
      await page.goto(url);
      await page.getByText('Preview not available: this file is no longer available.').waitFor({
        timeout: 15000,
      });
      assert.equal(await page.getByText('Failed to load file').count(), 0);
      await page
        .getByTestId('limits-notice')
        .getByText(/This file is no longer available/)
        .waitFor({ timeout: 15000 });
      assertTextRequests(events, ['HEAD', 'GET', 'HEAD']);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a 500 says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, {
        'Content-Type': 'application/octet-stream',
      });
      const { page, context, errors, events } = await newPage(url);
      await page.route(url, (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() === 'HEAD') return route.continue();
        return route.fulfill({ status: 500, body: 'oops' });
      });
      await page.goto(url);
      await page.getByText('Preview not available: the file could not be loaded.').waitFor({
        timeout: 15000,
      });
      assert.equal(await page.getByText(/This file is no longer available/).count(), 0);
      assertTextRequests(events, ['HEAD', 'GET']);
      assert.deepEqual(errors, []);
      await context.close();
    });

    test(`${kind}: a dropped connection says the file could not be loaded`, async () => {
      const { url } = await upload(BASE, name, body, {
        'Content-Type': 'application/octet-stream',
      });
      const { page, context, errors, events } = await newPage(url);
      await page.route(url, (route) => {
        if (route.request().resourceType() === 'document') return route.continue();
        if (route.request().method() === 'HEAD') return route.continue();
        return route.abort('connectionreset');
      });
      await page.goto(url);
      await page.getByText('Preview not available: the file could not be loaded.').waitFor({
        timeout: 15000,
      });
      assertTextRequests(events, ['HEAD', 'GET']);
      assert.deepEqual(errors, []);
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

// The viewer's own files are what fails here, not the visitor's file: a request that is aborted and
// one that is answered with 404, for the 3D loader, the photo worker, PDF.js and its worker. The
// card must say the viewer could not be loaded, never that the file or the browser is at fault.
const photo = (name) => readFileSync(new URL(`./photo-fixtures/${name}`, import.meta.url));
const VIEWER_FILES = [
  [
    '3D loader',
    'a.glb',
    'application/octet-stream',
    () => cubeGlb(),
    '**/scripts/GLTFLoader-*.js',
    /the 3D viewer could not be loaded/,
  ],
  [
    'photo worker',
    'a.tif',
    'image/tiff',
    () => photo('lzw.tif'),
    '**/scripts/photo.worker-*.js',
    /the photo viewer could not be loaded/,
  ],
  [
    'PDF.js',
    'a.pdf',
    'application/pdf',
    () => makePdf(),
    '**/scripts/pdf-*.js',
    /the PDF viewer could not be loaded/,
  ],
  [
    'PDF.js worker',
    'b.pdf',
    'application/pdf',
    () => makePdf(),
    '**/pdfjs/pdf.worker.min.js',
    /the PDF viewer could not be loaded/,
  ],
];

describe('a viewer file that cannot be loaded is not blamed on the file or the browser', () => {
  for (const [what, name, type, body, pattern, message] of VIEWER_FILES) {
    for (const how of ['aborted', '404']) {
      test(`${what}: ${how}`, async (t) => {
        if (what === '3D loader' && !hasWebGl) return t.skip('no WebGL in this browser');
        const { url } = await upload(BASE, name, body(), { 'Content-Type': type });
        const { page, context } = await newPage(url);
        await page.route(pattern, (route) =>
          how === 'aborted' ? route.abort() : route.fulfill({ status: 404, body: 'gone' })
        );
        await page.goto(url);
        await page.getByText(message).waitFor({ timeout: 30000 });
        assert.equal(
          await page.getByText(/damaged|cannot show this kind|could not open/).count(),
          0
        );
        await context.close();
      });
    }
  }
});

// A connection that drops halfway through the file. Only the answer with the file's own bytes is cut
// (a proxy in front of the real server sends the headers and half of the body, then drops the
// connection); the viewer's scripts and the page come through whole. A cut file must say that the
// file could not be loaded, as it does for every other viewer, and not that the viewer failed.
const PORT_CUT = Number(process.env.E2E_FAILURE_CUT_PORT || 18092);

/** Forwards to the server at `target`; a plain GET for `path` (not the page itself) is cut after half its body. */
function cuttingProxy(target, port, path) {
  const cut = [];
  const proxy = createServer((req, res) => {
    const upstream = httpRequest(
      { host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        const wantsPage = String(req.headers.accept ?? '').includes('text/html');
        if (req.method !== 'GET' || req.url !== path || wantsPage) {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
          return;
        }
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        const half = Math.floor(Number(answer.headers['content-length']) / 2);
        let sent = 0;
        answer.on('data', (chunk) => {
          const part = chunk.subarray(0, Math.max(0, half - sent));
          sent += part.length;
          if (part.length > 0) res.write(part);
          if (sent >= half && !cut.includes(req.url)) {
            cut.push(req.url);
            setTimeout(() => {
              res.destroy();
              upstream.destroy();
            }, 50);
          }
        });
      }
    );
    req.pipe(upstream);
  });
  return new Promise((resolve) => {
    proxy.listen(port, '127.0.0.1', () => resolve({ cut, close: () => proxy.close() }));
  });
}

describe('a file whose connection drops halfway', () => {
  const FILES_CUT = [
    ['3D model', 'cut.glb', 'application/octet-stream', () => cubeGlb()],
    ['PDF', 'cut.pdf', 'application/pdf', () => makePdf()],
    ['photo', 'cut.tif', 'image/tiff', () => photo('lzw.tif')],
  ];
  for (const [kind, name, type, body] of FILES_CUT) {
    test(`${kind}: says the file could not be loaded, with every script of the viewer whole`, async () => {
      const bytes = body();
      const { url } = await upload(BASE, name, bytes, { 'Content-Type': type });
      const path = new URL(url).pathname;
      const proxy = await cuttingProxy(PORT_A, PORT_CUT, path);
      try {
        const { page, context, errors } = await newPage();
        const scripts = [];
        page.on('requestfailed', (r) => {
          if (/\.js$/.test(r.url())) scripts.push(r.url());
        });
        await page.goto(`http://127.0.0.1:${PORT_CUT}${path}`);
        await page.getByText(/Preview not available: /).waitFor({ timeout: 20000 });
        const card = await page
          .getByText(/Preview not available: /)
          .first()
          .innerText();
        assert.deepEqual(proxy.cut, [path], 'the file was cut once');
        assert.deepEqual(scripts, [], 'no script of the viewer was cut');
        assert.match(card, /the file could not be loaded/, card);
        assert.doesNotMatch(card, /viewer failed to load or run/);
        assert.deepEqual(errors, []);
        await context.close();
      } finally {
        proxy.close();
      }
    });
  }
});
