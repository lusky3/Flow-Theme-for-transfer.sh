// End-to-end tests: the built theme (dist/) served by a real transfer.sh
// binary and driven by Chromium, Firefox or WebKit (E2E_BROWSER). Run with: npm run test:e2e
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_NAME, PORT, lanAddress, launchBrowser, putFile, startServer } from './helpers.mjs';

const LAN = lanAddress();
const BASE = `http://${LAN}:${PORT}`;
const LOCAL = `http://127.0.0.1:${PORT}`;
const HTML = { Accept: 'text/html' };

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHB3xgQAAAABJRU5ErkJggg==',
  'base64'
);

let server;
let browser;

before(async () => {
  assert.ok(LAN, 'no non-loopback IPv4 address found; the plain-http test needs one');
  server = await startServer();
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  server?.stop();
});

async function newPage(origin = BASE) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.errors = errors;
  page.origin = origin;
  return page;
}

async function uploadViaUi(page, files) {
  await page.goto(`${page.origin}/`);
  await page.locator('input[type=file]').setInputFiles(files);
  for (const f of files) {
    await page.getByRole('link', { name: f.name, exact: true }).waitFor({ timeout: 15000 });
  }
  const list = page.getByRole('list', { name: 'Uploaded files' });
  const links = [];
  for (const f of files)
    links.push(await list.getByRole('link', { name: f.name, exact: true }).getAttribute('href'));
  return links;
}

const mem = (name, text, mimeType = 'text/plain') => ({
  name,
  mimeType,
  buffer: Buffer.isBuffer(text) ? text : Buffer.from(text),
});

describe('home page', () => {
  test('curl gets the plain-text home page, robots.txt still works', async () => {
    const res = await fetch(`${BASE}/`, { headers: { 'User-Agent': 'curl/8.0', Accept: '*/*' } });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /Easy file sharing from the command line/);
    assert.ok(text.includes(`curl --upload-file ./hello.txt ${BASE}/hello.txt`), text);
    assert.ok(!text.includes('{{'), 'template fields must be filled in');
    const robots = await fetch(`${BASE}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /User-agent/);
  });

  test('browser gets the themed home page over plain http', async () => {
    const page = await newPage();
    await page.goto(`${BASE}/`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.equal(await page.evaluate(() => globalThis.isSecureContext), false);
    assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined');
    assert.deepEqual(page.errors, []);
  });
});

describe('upload, copy, download, delete (plain http, not a secure context)', () => {
  test('full round trip', async () => {
    const page = await newPage();
    const [href] = await uploadViaUi(page, [mem('hello.txt', 'hello world\n')]);
    assert.ok(href.startsWith(BASE + '/'), href);

    // copy buttons work without navigator.clipboard
    assert.equal(await page.evaluate(() => typeof navigator.clipboard), 'undefined');
    await page.getByRole('button', { name: 'Copy link' }).click();
    await page.getByRole('button', { name: 'Copied!' }).waitFor();

    const token = await page.locator('code').first().innerText();
    assert.match(token, /\S{8,}/);

    // download
    const body = await (await fetch(href)).text();
    assert.equal(body, 'hello world\n');

    // download page: copy + delete through the UI
    await page.goto(href, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'hello.txt' }).waitFor();
    await page.getByRole('button', { name: 'Copy Link' }).click();
    await page.getByRole('button', { name: 'Copied!' }).waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByPlaceholder('Deletion token').fill(token);
    await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await page.getByText('File deleted successfully').waitFor();
    assert.equal((await fetch(href)).status, 404);
    assert.deepEqual(page.errors, []);
  });

  test('a rejected clipboard write does not raise an unhandled error', async () => {
    const page = await newPage(LOCAL);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('NotAllowedError')) },
        configurable: true,
      });
    });
    await uploadViaUi(page, [mem('clip.txt', 'x')]);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await page.waitForTimeout(300);
    assert.deepEqual(page.errors, []);
  });

  test('ZIP and TAR.GZ download of several files', async () => {
    const page = await newPage();
    await uploadViaUi(page, [mem('one.txt', 'first'), mem('two.txt', 'second')]);
    const zip = await page.getByRole('link', { name: 'Download all as ZIP' }).getAttribute('href');
    const res = await fetch(new URL(zip, BASE));
    assert.equal(res.status, 200);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK');
    assert.ok(buf.includes('one.txt') && buf.includes('two.txt'));
    const tgz = await page
      .getByRole('link', { name: 'Download all as TAR.GZ' })
      .getAttribute('href');
    const r2 = await fetch(new URL(tgz, BASE));
    assert.equal(r2.status, 200);
    assert.deepEqual([...Buffer.from(await r2.arrayBuffer()).subarray(0, 2)], [0x1f, 0x8b]);
  });
});

describe('previews (each server template, client-side choice)', () => {
  async function previewPage(name, body, type) {
    const { url } = await putFile(BASE, name, body, type);
    const res = await fetch(url, { headers: HTML });
    assert.equal(res.status, 200, `${name}: preview page returned ${res.status}`);
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('heading', { name }).waitFor();
    return page;
  }

  test('image', async () => {
    const page = await previewPage('pic.png', PNG, 'image/png');
    await page.locator('main img').waitFor();
  });

  test('video', async () => {
    const page = await previewPage('clip.mp4', Buffer.alloc(64), 'video/mp4');
    await page.locator('main video').waitFor({ state: 'attached' });
  });

  test('audio', async () => {
    const page = await previewPage('song.mp3', Buffer.alloc(64), 'audio/mpeg');
    await page.locator('main audio').waitFor({ state: 'attached' });
  });

  test('markdown is rendered', async () => {
    const page = await previewPage(
      'notes.md',
      '# Big title\n\nsome **bold** text\n',
      'text/markdown'
    );
    await page.locator('article h1', { hasText: 'Big title' }).waitFor();
    await page.locator('article strong', { hasText: 'bold' }).waitFor();
  });

  test('plain text is shown as text', async () => {
    const page = await previewPage('plain.txt', 'just some words\n', 'text/plain');
    await page.getByText('just some words').waitFor();
    assert.equal(await page.locator('article').count(), 0);
  });

  test('code (python, served as a sandbox-template text type) is highlighted', async () => {
    const page = await previewPage('script.py', 'def f():\n    return 1\n', 'text/x-python');
    await page.getByText('return').first().waitFor();
    assert.ok((await page.locator('pre span[style]').count()) > 3, 'expected highlighted tokens');
  });

  test('JSON (served by the generic template) is shown as code', async () => {
    const page = await previewPage('data.json', '{"answer": 42}', 'application/json');
    await page.getByText('answer').first().waitFor();
    assert.ok((await page.locator('pre').count()) > 0);
  });

  test('uploaded HTML is shown as source and never rendered', async () => {
    const src = '<h1 id="pwn">rendered?</h1><script>document.title="pwned";alert(1)</script>';
    const { url } = await putFile(BASE, 'page.html', src, 'text/html');
    const page = await newPage();
    let dialog = false;
    page.on('dialog', (d) => {
      dialog = true;
      d.dismiss();
    });
    await page.goto(url);
    await page.getByText('rendered?').first().waitFor();
    assert.equal(await page.locator('#pwn').count(), 0, 'HTML must not be rendered');
    assert.equal(dialog, false);
    assert.notEqual(await page.title(), 'pwned');
    assert.ok((await page.locator('pre').innerText()).includes('<h1 id="pwn">'));
  });

  test('unknown binary types get the generic card', async () => {
    const page = await previewPage('blob.bin', Buffer.alloc(32, 1), 'application/octet-stream');
    await page.getByText('Preview not available').waitFor();
  });

  test('extensionless text with no content type is shown as text, binary is not', async () => {
    const page = await previewPage(
      'NOTES',
      Buffer.from('plain words here\n'),
      'application/octet-stream'
    );
    await page.getByText('plain words here').waitFor({ timeout: 10000 });
    const bin = await previewPage(
      'blob',
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 3]),
      'application/octet-stream'
    );
    await bin.getByText('Preview not available').waitFor();
  });

  test('sniffing an extensionless limited file on request uses one download (Max-Downloads 2 stays usable)', async () => {
    const res = await fetch(`${BASE}/LOG`, {
      method: 'PUT',
      body: 'sniff me\n',
      headers: { 'Content-Type': 'application/octet-stream', 'Max-Downloads': '2' },
    });
    const url = (await res.text()).trim();
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText('sniff me').waitFor({ timeout: 10000 });
    // one GET was spent by the preview; the Download button's GET must still succeed
    assert.equal((await fetch(url)).status, 200);
  });

  test('a file just over the preview limit shows exact sizes', async () => {
    const { url } = await putFile(
      BASE,
      'edge.txt',
      Buffer.alloc(1024 * 1024 + 1, 'a'),
      'text/plain'
    );
    const page = await newPage();
    await page.goto(url);
    await page.getByText('1,048,577 bytes, limit 1,048,576 bytes').waitFor();
  });

  test('large text files are not fetched and show a clear message', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, 'a');
    const { url } = await putFile(BASE, 'big.txt', big, 'text/plain');
    const page = await newPage();
    const fetched = [];
    page.on('request', (r) => r.method() !== 'HEAD' && fetched.push(r.url()));
    await page.goto(url);
    await page.getByText(/too large to preview/).waitFor();
    assert.ok(!fetched.some((u) => u === url && u !== page.url()), 'raw file must not be fetched');
    assert.equal(fetched.filter((u) => u.endsWith('/big.txt')).length, 1, 'only the page itself');
  });
});

describe('files with Max-Downloads (a preview must not use up a download)', () => {
  async function putLimited(name, body, type, max = '1') {
    const res = await fetch(`${BASE}/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body,
      headers: { 'Content-Type': type, 'Max-Downloads': max },
    });
    assert.equal(res.status, 200);
    return (await res.text()).trim();
  }
  const remaining = async (url) =>
    (await fetch(url, { method: 'HEAD' })).headers.get('x-remaining-downloads');

  const cases = [
    ['Markdown', 'limited.md', '# Hello\n', 'text/markdown'],
    ['image', 'limited.png', PNG, 'image/png'],
    ['extensionless', 'LIMITED', 'plain words\n', 'application/octet-stream'],
  ];
  for (const [label, name, body, type] of cases) {
    test(`${label}: opening the page leaves the download unused and Download works`, async () => {
      const url = await putLimited(name, body, type);
      assert.equal(await remaining(url), '1');
      const page = await newPage();
      await page.goto(url);
      await page.getByRole('button', { name: /uses one download/ }).waitFor({ timeout: 10000 });
      // the preview was not loaded: no rendered markdown, no image, no text
      assert.equal(await page.locator('main img, main article').count(), 0);
      assert.equal(await remaining(url), '1', 'the page view must not spend the download');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: /Download/ }).click(),
      ]);
      // Playwright's WebKit reports the download as soon as the click starts it, before
      // the server has answered, so wait for the file to arrive before looking at the count.
      await download.path();
      // WebKit's automation derives the suggested name from the response (here the sniffed
      // type adds ".html") instead of the link's download attribute; the other engines use
      // the attribute. The bytes are what matters, so compare the name only elsewhere.
      if (BROWSER_NAME !== 'webkit') assert.equal(download.suggestedFilename(), name);
      // The server counts the download when it has sent the file; WebKit can hand the file
      // over a moment earlier than that, so poll the count (HEAD does not spend a download).
      for (let i = 0; i < 50 && (await remaining(url)) !== '0'; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal((await fetch(url)).status, 404, 'the one allowed download is now spent');
    });
  }

  test('previewing on request uses one download and shows the file', async () => {
    const url = await putLimited('ask.md', '# Asked\n', 'text/markdown', '2');
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.locator('article h1', { hasText: 'Asked' }).waitFor();
    assert.equal(await remaining(url), '1');
  });

  test('video and audio get no preview and no request', async () => {
    const url = await putLimited('clip.mp4', Buffer.alloc(64), 'video/mp4');
    const page = await newPage();
    await page.goto(url);
    await page.getByText(/no preview/).waitFor({ timeout: 10000 });
    assert.equal(await page.locator('main video').count(), 0);
    assert.equal(await page.getByRole('button', { name: /uses one download/ }).count(), 0);
    assert.equal(await remaining(url), '1');
  });

  test('a file without a limit still previews on its own', async () => {
    const page = await previewPageUnlimited();
    await page.locator('article h1', { hasText: 'Free' }).waitFor();
    assert.equal(await page.getByRole('button', { name: /uses one download/ }).count(), 0);
  });

  async function previewPageUnlimited() {
    const { url } = await putFile(BASE, 'free.md', '# Free\n', 'text/markdown');
    const page = await newPage();
    await page.goto(url);
    return page;
  }
});

describe('special characters in file names', () => {
  const names = [
    'a#b.txt',
    '100% q?.txt',
    'a,b.txt',
    'with space.txt',
    'données été.txt',
    '日本語.txt',
    'par(en).txt',
  ];

  for (const name of names) {
    test(`upload, link, download, delete: ${name}`, async () => {
      const page = await newPage();
      const content = `content of ${name}`;
      const [href] = await uploadViaUi(page, [mem(name, content)]);
      const token = await page.locator('code').first().innerText();
      const shown = decodeURIComponent(new URL(href).pathname.split('/').pop());
      assert.equal(shown, name, `stored name differs: ${href}`);
      assert.equal(await (await fetch(href)).text(), content);

      // transfer.sh itself answers 500 on the preview page for names containing
      // '%' (nil URL in previewHandler), so the page is only checked for other names.
      if (!name.includes('%')) {
        await page.goto(href);
        await page.getByRole('heading', { name, exact: true }).waitFor();
        await page.getByText(content).waitFor();
      }

      const del = await fetch(`${href}/${token}`, { method: 'DELETE' });
      assert.equal(del.status, 200, 'delete failed');
      assert.equal((await fetch(href)).status, 404);
    });
  }

  test('ZIP and TAR.GZ links for special names', async () => {
    const page = await newPage();
    await uploadViaUi(page, [
      mem('a#b.txt', 'one'),
      // A comma cannot be zipped: the server splits the list on commas after
      // decoding it (server limitation, see the PR description).
      mem('s p.txt', 'two'),
      mem('100% q?.txt', 'three'),
    ]);
    const zip = await page.getByRole('link', { name: 'Download all as ZIP' }).getAttribute('href');
    const res = await fetch(new URL(zip, BASE));
    assert.equal(res.status, 200, zip);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK');
    for (const n of ['a#b.txt', '100% q?.txt', 's p.txt'])
      assert.ok(buf.includes(n), `${n} missing in zip`);
    const tgz = await page
      .getByRole('link', { name: 'Download all as TAR.GZ' })
      .getAttribute('href');
    assert.equal((await fetch(new URL(tgz, BASE))).status, 200, tgz);
  });
});
