// End-to-end tests for two deployment shapes the main suite does not cover:
//  1. transfer.sh run with --proxy-path behind a proxy that routes only
//     <prefix>/* and strips it (the theme must work with relative asset URLs);
//  2. a phone-sized viewport (nothing may make the page wider than the screen).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { lanAddress, launchBrowser, putFile, startPrefixProxy, startServer } from './helpers.mjs';

const LAN = lanAddress();
const PLAIN_PORT = Number(process.env.E2E_MOBILE_PORT || 18084);
const BACKEND_PORT = Number(process.env.E2E_PREFIX_BACKEND_PORT || 18082);
const PROXY_PORT = Number(process.env.E2E_PREFIX_PROXY_PORT || 18083);
const PREFIX = '/ts';
const SITE = `http://${LAN}:${PROXY_PORT}${PREFIX}`;
const PLAIN = `http://${LAN}:${PLAIN_PORT}`;

let plain;
let backend;
let proxy;
let browser;

before(async () => {
  assert.ok(LAN, 'no non-loopback IPv4 address found');
  plain = await startServer({ port: PLAIN_PORT });
  backend = await startServer({ port: BACKEND_PORT, extraArgs: ['--proxy-path', 'ts'] });
  proxy = await startPrefixProxy({
    prefix: PREFIX,
    targetPort: BACKEND_PORT,
    port: PROXY_PORT,
  });
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  proxy?.stop();
  backend?.stop();
  plain?.stop();
});

async function newPage(options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.errors = errors;
  return page;
}

const mem = (name, text, mimeType = 'text/plain') => ({
  name,
  mimeType,
  buffer: Buffer.from(text),
});

describe(`behind a path prefix (${PREFIX}, stripped by the proxy)`, () => {
  test('home, upload, preview, download, delete and ZIP all work', async () => {
    const page = await newPage();
    const failed = [];
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
    });

    // home page: the bundle must load (a blank page has no heading)
    await page.goto(`${SITE}/`);
    await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 });
    assert.deepEqual(page.errors, []);

    // examples print a well-formed address (slash after the prefix)
    const body = await page.locator('body').innerText();
    assert.ok(
      body.includes(`curl --upload-file ./hello.txt ${SITE}/hello.txt`),
      body.slice(0, 600)
    );
    assert.ok(!body.includes(`${PREFIX}hello.txt`), 'prefix and file name must be separated');
    assert.equal(
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link')
        .first()
        .getAttribute('href'),
      `${PREFIX}/`
    );

    // upload two files through the UI
    await page
      .locator('input[type=file]')
      .setInputFiles([
        mem('a.txt', 'alpha\n'),
        mem('b.md', '# Beta\n\nhello **there**\n', 'text/markdown'),
      ]);
    const list = page.getByRole('list', { name: 'Uploaded files' });
    await list.getByRole('link', { name: 'a.txt', exact: true }).waitFor({ timeout: 15000 });
    await list.getByRole('link', { name: 'b.md', exact: true }).waitFor({ timeout: 15000 });
    const hrefA = await list.getByRole('link', { name: 'a.txt', exact: true }).getAttribute('href');
    const hrefB = await list.getByRole('link', { name: 'b.md', exact: true }).getAttribute('href');
    assert.ok(hrefA.startsWith(`${SITE}/`), hrefA);

    // ZIP and TAR.GZ links must point under the prefix, with ids relative to it
    const zip = await page.getByRole('link', { name: 'Download all as ZIP' }).getAttribute('href');
    const idA = new URL(hrefA).pathname.slice(PREFIX.length + 1);
    const idB = new URL(hrefB).pathname.slice(PREFIX.length + 1);
    assert.equal(zip, `${PREFIX}/(${idA},${idB}).zip`);
    const zipRes = await fetch(new URL(zip, SITE).href);
    assert.equal(zipRes.status, 200);
    const zipBytes = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBytes.subarray(0, 2).toString(), 'PK');
    assert.ok(zipBytes.includes('a.txt') && zipBytes.includes('b.md'));
    const tgz = await page
      .getByRole('link', { name: /tar\.gz/i })
      .first()
      .getAttribute('href');
    assert.equal((await fetch(new URL(tgz, SITE).href)).status, 200);

    const token = await page.locator('code').first().innerText();

    // markdown preview, then download and delete on the download page
    await page.goto(hrefB, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'b.md' }).waitFor({ timeout: 10000 });
    await page.getByRole('heading', { name: 'Beta' }).waitFor({ timeout: 10000 });
    assert.equal(
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link')
        .first()
        .getAttribute('href'),
      `${PREFIX}/`
    );

    await page.goto(hrefA, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'a.txt' }).waitFor({ timeout: 10000 });
    await page.getByText('alpha').waitFor();
    const download = await page.getByRole('link', { name: 'Download' }).getAttribute('href');
    // the Download link uses /download/ (always the file, never the preview page), under the prefix
    assert.equal(
      new URL(download, hrefA).pathname,
      new URL(hrefA).pathname.replace(`${PREFIX}/`, `${PREFIX}/download/`)
    );
    assert.equal(await (await fetch(new URL(download, hrefA).href)).text(), 'alpha\n');

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByPlaceholder('Deletion token').fill(token);
    await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await page.getByText('File deleted successfully').waitFor();
    assert.equal((await fetch(hrefA)).status, 404);

    assert.deepEqual(proxy.outside, [], 'the page asked for URLs outside the proxy prefix');
    assert.deepEqual(
      failed.filter((f) => !f.endsWith(`${hrefA.slice(SITE.length - PREFIX.length)}`)),
      []
    );
    assert.deepEqual(page.errors, []);
  });

  test('uploaded content is still never run as script', async () => {
    const { url } = await putFile(
      SITE,
      'x.html',
      '<script>globalThis.__pwned = 1</script><p>hi</p>',
      'text/html'
    );
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'x.html' }).waitFor({ timeout: 10000 });
    await page.getByText('globalThis.__pwned').waitFor();
    assert.equal(await page.evaluate(() => globalThis.__pwned), undefined);
  });
});

describe('phone layout (390 px wide)', () => {
  const VIEWPORT = { width: 390, height: 844 };

  async function assertFits(page, what) {
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    assert.ok(
      scroll <= VIEWPORT.width,
      `${what}: scrollWidth ${scroll} > viewport ${VIEWPORT.width} (clientWidth ${client})`
    );
  }

  test('home page fits the screen, with and without the extra examples', async () => {
    const page = await newPage({ viewport: VIEWPORT, isMobile: true });
    await page.goto(`${PLAIN}/`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await assertFits(page, 'home');
    await page.getByRole('button', { name: 'More examples' }).click();
    await assertFits(page, 'home with more examples');
    // the long shell function scrolls inside its own box
    const box = page.locator('pre', { hasText: 'transfer(){' });
    assert.ok(await box.evaluate((el) => el.scrollWidth > el.clientWidth));
  });

  test('download page fits the screen', async () => {
    const { url } = await putFile(PLAIN, 'hello.txt', 'hello world\n', 'text/plain');
    const page = await newPage({ viewport: VIEWPORT, isMobile: true });
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'hello.txt' }).waitFor();
    await page.getByText('hello world').waitFor();
    await assertFits(page, 'download (text)');
  });
});
