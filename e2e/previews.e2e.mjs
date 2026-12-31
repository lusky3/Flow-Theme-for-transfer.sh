// Preview recognition on the real server, behind a path prefix (--proxy-path ts, the proxy routes
// only /ts/* and strips it), over plain http where the page is not a secure context.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canHideMimeTypes,
  lanAddress,
  launchBrowser,
  putFile,
  startPrefixProxy,
  startServer,
} from './helpers.mjs';

const BACKEND_PORT = Number(process.env.E2E_PREVIEWS_BACKEND_PORT || 18088);
const PROXY_PORT = Number(process.env.E2E_PREVIEWS_PROXY_PORT || 18089);

// The server types a file from its own type list. With the host lists hidden it sends no type for
// .mov, .dart and .srt. Where the host cannot hide them (no unprivileged mount namespaces), the
// test forces the empty type by routing the page's HTML, which carries the type the page reads.
const HIDDEN = canHideMimeTypes() && !process.env.E2E_FORCE_EMPTY_TYPE_ROUTE;

// A page the test rewrites is treated as public by Chromium, which then refuses its private-network
// scripts, so the plain-http origin on the LAN address is only used when nothing is rewritten.
const HOST = (HIDDEN && lanAddress()) || '127.0.0.1';
const SITE = `http://${HOST}:${PROXY_PORT}/ts`;

let backend;
let proxy;
let browser;

before(async () => {
  backend = await startServer({
    port: BACKEND_PORT,
    extraArgs: ['--proxy-path', 'ts'],
    hideMimeTypes: HIDDEN,
  });
  proxy = await startPrefixProxy({ prefix: '/ts', targetPort: BACKEND_PORT, port: PROXY_PORT });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  proxy?.stop();
  backend?.stop();
});

async function newPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Requests for the file itself that are not the page: each one is a download the server counts.
  const fileRequests = [];
  page.on('request', (request) => {
    if (!request.isNavigationRequest())
      fileRequests.push(`${request.method()} ${request.url()} ${request.resourceType()}`);
  });
  if (!HIDDEN) {
    await page.route('**/*', async (route) => {
      const request = route.request();
      if (request.resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      const body = (await response.text()).replace(/contentType: '[^']*'/, "contentType: ''");
      const headers = { 'content-type': response.headers()['content-type'] ?? 'text/html' };
      return route.fulfill({ response, headers, body });
    });
  }
  return { page, errors, context, fileRequests };
}

const upload = (name, body, type) => putFile(`http://127.0.0.1:${BACKEND_PORT}`, name, body, type);
const pathOf = (url) => new URL(url).pathname;
/** Requests of one method for one file. */
const only = (requests, method, url) =>
  requests.filter(
    (r) => r.startsWith(`${method} `) && r.includes(pathOf(url).replace(/^\/ts/, ''))
  );
const count = (method, path) => proxy.requests.filter((r) => r === `${method} /ts${path}`).length;

/** The page path without the prefix, e.g. /Ab12/file.sh. */
const filePath = (url) => pathOf(url).replace(/^\/ts/, '');

describe('previews on the real server', () => {
  test('a file with no type is recognised by its name and shown as source', async () => {
    const { url } = await upload('main.dart', 'void main() {\n  print("hi");\n}\n');
    const { page, errors, context, fileRequests } = await newPage();
    await page.goto(`${SITE}${filePath(url)}`);
    await page.getByText('print').first().waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => globalThis.isSecureContext), HOST === '127.0.0.1');
    assert.equal(count('HEAD', filePath(url)), 1, 'one HEAD');
    assert.equal(only(fileRequests, 'GET', url).length, 1, 'one GET of the file');
    assert.deepEqual(proxy.outside, []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('a video with no type gets a player card instead of nothing', async () => {
    const { url } = await upload('clip.mov', Buffer.alloc(65536, 0x41));
    const { page, errors, context, fileRequests } = await newPage();
    await page.goto(`${SITE}${filePath(url)}`);
    // Not a video the browser can play: the card says why instead of a broken player.
    await page
      .getByText(/Preview not available: the browser could not load or play this video/)
      .waitFor({
        timeout: 15000,
      });
    assert.equal(await page.locator('video').count(), 0);
    assert.deepEqual(proxy.outside, []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('a bash file is coloured by a grammar loaded from the prefix', async () => {
    const { url } = await upload(
      'deploy.sh',
      '#!/bin/bash\nif [ -f x ]; then echo "hi"; fi\n',
      'text/plain'
    );
    const { page, errors, context, fileRequests } = await newPage();
    await page.goto(`${SITE}${filePath(url)}`);
    await page.getByText('echo').first().waitFor({ timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('pre span[style*="color"]').length > 3,
      undefined,
      { timeout: 10000 }
    );
    const loaded = (name) => proxy.requests.some((r) => r.startsWith(`GET /ts/scripts/${name}`));
    assert.ok(loaded('prism-bash-'), 'bash grammar chunk requested under /ts/scripts/');
    assert.ok(loaded('CodePreview-'), 'code viewer chunk requested under /ts/scripts/');
    assert.equal(count('HEAD', filePath(url)), 1, 'one HEAD');
    assert.equal(only(fileRequests, 'GET', url).length, 1, 'one GET of the file');
    assert.deepEqual(proxy.outside, []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('a damaged TIFF shows the card with a reason and is not fetched again', async () => {
    const tiff = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const { url } = await upload('scan.tiff', tiff, 'image/tiff');
    const { page, errors, context, fileRequests } = await newPage();
    await page.goto(`${SITE}${filePath(url)}`);
    await page
      .getByText(/Preview not available: the file is damaged or is not a HEIC or TIFF photo/)
      .waitFor({
        timeout: 15000,
      });
    assert.equal(await page.locator('main img').count(), 0);
    assert.equal(only(fileRequests, 'GET', url).length, 1, 'the image was requested once');
    assert.deepEqual(proxy.outside, []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test('the home page loads no viewer chunk', async () => {
    const { page, context } = await newPage();
    const before = proxy.requests.length;
    await page.goto(`${SITE}/`);
    await page.getByText('Options', { exact: true }).waitFor();
    const fresh = proxy.requests.slice(before);
    assert.ok(
      !fresh.some((r) =>
        /scripts\/(CodePreview|MarkdownPreview|ImagePreview|VideoPreview|AudioPreview|prism-)/.test(
          r
        )
      ),
      fresh.join('\n')
    );
    await context.close();
  });
});
