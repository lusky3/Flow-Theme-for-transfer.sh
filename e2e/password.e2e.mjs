// End-to-end tests for passwords (server-side encryption) on a real transfer.sh
// server: upload with a password, the #encrypted hint, decrypting in the page,
// wrong passwords, non-ASCII passwords that also work with curl, and hostile
// decrypted content.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BROWSER_NAME, PORT, startServer, launchBrowser } from './helpers.mjs';

const run = promisify(execFile);
/** The UTF-8 bytes of a string, one per character (what the theme sends). */
const toHeaderValue = (text) => Buffer.from(text, 'utf8').toString('latin1');
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(join(tmpdir(), 'pw-e2e-'));

let server;
let browser;

before(async () => {
  server = await startServer();
  browser = await launchBrowser();
});

after(async () => {
  await browser?.close();
  server?.stop();
  rmSync(tmp, { recursive: true, force: true });
});

async function newPage() {
  const page = await (await browser.newContext()).newPage();
  page.errors = [];
  page.logs = [];
  page.dialogs = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => page.logs.push(m.text()));
  page.on('dialog', (d) => {
    page.dialogs.push(d.message());
    void d.dismiss();
  });
  return page;
}

/** Upload with curl: the same bytes a user's shell would send. */
async function curlPut(name, body, headers = []) {
  const file = join(tmp, `src-${Math.random().toString(36).slice(2)}`);
  writeFileSync(file, body);
  const args = ['-s', '--fail'];
  for (const h of headers) args.push('-H', h);
  args.push('--upload-file', file, `${BASE}/${encodeURIComponent(name)}`);
  return (await run('curl', args)).stdout.trim();
}

async function curlGet(url, headers = []) {
  const out = join(tmp, `out-${Math.random().toString(36).slice(2)}`);
  const args = ['-s', '-o', out, '-w', '%{http_code}'];
  for (const h of headers) args.push('-H', h);
  args.push(url);
  const code = (await run('curl', args)).stdout.trim();
  return { code, body: readFileSync(out) };
}

async function uploadViaUi(page, name, text, password) {
  await page.goto(`${BASE}/`);
  await page.getByText('Options', { exact: true }).click();
  if (password) await page.getByLabel('Password (optional)').fill(password);
  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text),
  });
  const link = page
    .getByRole('list', { name: 'Uploaded files' })
    .getByRole('link', { name, exact: true });
  await link.waitFor({ timeout: 15000 });
  return link.getAttribute('href');
}

async function decrypt(page, password) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  const download = page.waitForEvent('download', { timeout: 5000 });
  await page.getByRole('button', { name: 'Decrypt and download' }).click();
  return download;
}

describe('upload with a password', () => {
  test('stores PGP, links carry the hint, and nothing leaks into the URL, storage or console', async () => {
    const page = await newPage();
    const secret = 'correct horse 42';
    const href = await uploadViaUi(page, 'note.txt', 'top secret\n', secret);
    assert.ok(href.endsWith('/note.txt#encrypted'), href);
    assert.ok(!href.includes('horse'));
    const raw = await fetch(href.replace('#encrypted', ''));
    const text = await raw.text();
    assert.match(text, /^-----BEGIN PGP MESSAGE-----/);
    assert.ok(!text.includes('top secret'));
    assert.match(raw.headers.get('content-type'), /^text\/plain/);
    const { code, body } = await curlGet(href.replace('#encrypted', ''), [
      `X-Decrypt-Password: ${secret}`,
    ]);
    assert.equal(code, '200');
    assert.equal(body.toString(), 'top secret\n');
    await page.getByText(/Password protected \(share the password separately\)/).waitFor();
    assert.ok(!page.url().includes('horse'));
    assert.equal(
      await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
      '{}'
    );
    assert.ok(page.logs.every((l) => !l.includes('horse')));
    assert.deepEqual(page.errors, []);
  });

  test('warns on a page that is not https', async () => {
    const page = await newPage();
    await page.goto(`${BASE}/`);
    await page.getByText('Options', { exact: true }).click();
    await page.getByText(/not using HTTPS/).waitFor();
    await page.getByText(/the server sees both the password and the file/).waitFor();
  });

  test('a non-ASCII password from the page decrypts with curl, and the other way round', async () => {
    const pw = 'pässwörd-パス🔑';
    const page = await newPage();
    const href = await uploadViaUi(page, 'uni.txt', 'unicode ok\n', pw);
    const plain = href.replace('#encrypted', '');
    const viaCurl = await curlGet(plain, [`X-Decrypt-Password: ${pw}`]);
    if (viaCurl.code !== '200' && BROWSER_NAME === 'webkit') {
      // WebKit on Linux (libsoup) re-encodes header characters as UTF-8, so the
      // byte string the page sends arrives double-encoded. Prove that is the
      // cause, then check the page still decrypts what it uploaded itself.
      const doubled = await curlGet(plain, [`X-Decrypt-Password: ${toHeaderValue(pw)}`]);
      assert.equal(doubled.code, '200', 'neither the raw nor the double-encoded password works');
      assert.equal(doubled.body.toString(), 'unicode ok\n');
      console.log(
        'NOTE: this WebKit build sends non-ASCII header characters as UTF-8 (double-encoded)'
      );
      const same = await newPage();
      await same.goto(href);
      const download = await decrypt(same, pw);
      assert.equal(readFileSync(await download.path()).toString(), 'unicode ok\n');
      return;
    }
    assert.equal(viaCurl.code, '200');
    assert.equal(viaCurl.body.toString(), 'unicode ok\n');

    const url = await curlPut('curl-made.txt', 'from curl\n', [`X-Encrypt-Password: ${pw}`]);
    const view = await newPage();
    await view.goto(`${url}#encrypted`);
    const download = await decrypt(view, pw);
    assert.equal(download.suggestedFilename(), 'curl-made.txt');
    assert.equal(readFileSync(await download.path()).toString(), 'from curl\n');
  });
});

describe('download page', () => {
  test('with the hint it asks first, decrypts, saves under the name and previews', async () => {
    const url = await curlPut('letter.txt', 'dear reader\n', ['X-Encrypt-Password: sesame']);
    const page = await newPage();
    const gets = [];
    page.on(
      'request',
      (r) =>
        r.method() === 'GET' &&
        r.resourceType() !== 'document' &&
        r.url().startsWith(url) &&
        gets.push(r.url())
    );
    await page.goto(`${url}#encrypted`);
    await page.getByRole('heading', { name: 'This file has a password' }).waitFor();
    assert.deepEqual(gets, [], 'no GET (and so no download used) before the password is entered');
    const download = await decrypt(page, 'sesame');
    assert.equal(download.suggestedFilename(), 'letter.txt');
    assert.equal(readFileSync(await download.path()).toString(), 'dear reader\n');
    await page.getByText('dear reader').waitFor();
    assert.deepEqual(page.errors, []);
  });

  test('a wrong password shows a clear message and the right one still works', async () => {
    const url = await curlPut('w.txt', 'right answer\n', ['X-Encrypt-Password: good']);
    const page = await newPage();
    await page.goto(`${url}#encrypted`);
    await page.getByLabel('Password', { exact: true }).fill('bad');
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await page
      .getByRole('alert')
      .getByText(/Wrong password/)
      .waitFor();
    const download = await decrypt(page, 'good');
    assert.equal(readFileSync(await download.path()).toString(), 'right answer\n');
  });

  test('a wrong password uses up a download of a limited file, and the page says so beforehand', async () => {
    const url = await curlPut('lim.txt', 'limited\n', [
      'X-Encrypt-Password: good',
      'Max-Downloads: 3',
    ]);
    const page = await newPage();
    await page.goto(`${url}#encrypted`);
    await page.getByText('3 downloads left').waitFor();
    await page.getByText(/A wrong password still uses up one download/).waitFor();
    await page.getByLabel('Password', { exact: true }).fill('bad');
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await page
      .getByRole('alert')
      .getByText(/Wrong password/)
      .waitFor();
    await page.getByText('2 downloads left').waitFor({ timeout: 8000 });
  });

  test('without the hint, PGP armour in a loaded preview switches to the password prompt', async () => {
    const url = await curlPut('nohint.txt', 'no hint\n', ['X-Encrypt-Password: pw']);
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('heading', { name: 'This file has a password' }).waitFor();
    assert.ok(!(await page.content()).includes('BEGIN PGP MESSAGE'));
  });

  test('a limited file without the hint offers the password button instead of loading it', async () => {
    const url = await curlPut('lim2.txt', 'x\n', ['X-Encrypt-Password: pw', 'Max-Downloads: 2']);
    const page = await newPage();
    await page.goto(url);
    await page.getByRole('button', { name: 'This file has a password' }).click();
    await page.getByRole('heading', { name: 'This file has a password' }).waitFor();
    const download = await decrypt(page, 'pw');
    assert.equal(readFileSync(await download.path()).toString(), 'x\n');
  });

  test('hostile decrypted HTML and SVG are shown as text or not at all, and never run', async () => {
    const html =
      '<!doctype html><script>window.__pwned=1;alert("html")</script><img src=x onerror="window.__pwned=2;alert(2)"><h1 id="evil">evil</h1>';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__pwned=3;alert(3)"><script>alert(4)</script></svg>';
    for (const [name, body] of [
      ['evil.html', html],
      ['evil.svg', svg],
    ]) {
      const url = await curlPut(name, body, ['X-Encrypt-Password: pw']);
      const page = await newPage();
      await page.goto(`${url}#encrypted`);
      const download = await decrypt(page, 'pw');
      assert.equal(readFileSync(await download.path()).toString(), body);
      await page.waitForTimeout(800);
      assert.equal(await page.evaluate(() => globalThis.__pwned), undefined, name);
      assert.deepEqual(page.dialogs, [], name);
      assert.equal(
        await page.locator('#evil, iframe, object, embed, svg[onload]').count(),
        0,
        name
      );
      assert.equal(await page.locator('img[src^="blob:"]').count(), 0, name);
      assert.ok(page.url().startsWith(url), 'no navigation to a blob URL');
      assert.deepEqual(page.errors, []);
    }
  });
});

describe('archives', () => {
  test('an archive holds the encrypted PGP text, and the page labels the links', async () => {
    const page = await newPage();
    await page.goto(`${BASE}/`);
    await page.getByText('Options', { exact: true }).click();
    await page.getByLabel('Password (optional)').fill('pw');
    const files = [
      { name: 'p1.txt', mimeType: 'text/plain', buffer: Buffer.from('protected one') },
    ];
    await page.locator('input[type=file]').setInputFiles(files);
    await page.getByRole('link', { name: 'p1.txt', exact: true }).waitFor();
    await page.getByLabel('Password (optional)').fill('');
    await page
      .locator('input[type=file]')
      .setInputFiles([{ name: 'p2.txt', mimeType: 'text/plain', buffer: Buffer.from('open two') }]);
    await page.getByRole('link', { name: 'p2.txt', exact: true }).waitFor();
    await page.getByText(/holds password-protected files as encrypted PGP text/).waitFor();
    const zip = await page.getByRole('link', { name: 'Download all as ZIP' }).getAttribute('href');
    const buf = Buffer.from(await (await fetch(new URL(zip, BASE))).arrayBuffer());
    // stored (not deflated) entries: the protected file is PGP text, the other is plain
    assert.ok(buf.includes('BEGIN PGP MESSAGE'));
    assert.ok(!buf.includes('protected one'));
    assert.ok(buf.includes('open two'));
  });
});
