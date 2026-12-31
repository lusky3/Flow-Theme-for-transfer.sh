// End-to-end tests, on a real transfer.sh server, for the Word (.docx) and Excel (.xlsx) viewers. The
// files are written by e2e/office-fixtures.mjs. The two large ones (about 2 million characters, and
// 100,000 rows by 20 columns) are made here, uploaded, and timed.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PORT, lanAddress, launchBrowser, startPrefixProxy, startServer } from './helpers.mjs';
import {
  COMPOUND,
  bigDocx,
  bigXlsx,
  bombDocx,
  emptyCellsDocx,
  doctypeDocx,
  linkedImageDocx,
  sampleDocx,
  sampleXlsx,
  xlsx,
  zipOf,
} from './office-fixtures.mjs';

const BACKEND = PORT;
const PREFIXED_BACKEND = Number(process.env.E2E_OFFICE_PREFIXED_PORT || 18105);
const PROXY = Number(process.env.E2E_OFFICE_PROXY_PORT || 18106);
const OTHER_SITE = Number(process.env.E2E_OFFICE_OTHER_PORT || 18107);
const BASE = `http://127.0.0.1:${BACKEND}`;
const LAN = lanAddress();
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The page must show a large file this soon after it is opened. */
const SHOWN_WITHIN_MS = 10_000;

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
const text = (page, name) => page.getByLabel(`Text of ${name}`);
const NOT_AVAILABLE = (reason) => new RegExp(`Preview not available: ${reason}`);

/** How long the page takes to answer a request from the test, which tells whether it is blocked. */
const responseTime = async (page) => {
  const started = Date.now();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(1))));
  return Date.now() - started;
};

describe('Word viewer on the real server', () => {
  test('a Word file is shown with its headings, list, table, picture and links', async () => {
    const { url } = await upload('report.docx', sampleDocx(), DOCX_TYPE);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const article = text(page, 'report.docx');
    await article.waitFor({ timeout: 30000 });
    await page.getByText('Simplified preview: layout and fonts may differ').waitFor();
    assert.equal(await article.getByRole('heading', { name: 'Quarterly report' }).count(), 1);
    assert.equal(await article.getByRole('listitem').count(), 2);
    assert.equal(await article.getByRole('cell', { name: '42' }).count(), 1);
    const image = article.getByRole('img', { name: 'a red pixel' });
    await image.waitFor();
    assert.ok(
      await image.evaluate((el) => el.complete && el.naturalWidth === 1),
      'the picture is drawn'
    );
    const web = article.getByRole('link', { name: 'the web site' });
    assert.equal(await web.getAttribute('href'), 'https://example.org/page');
    assert.equal(await web.getAttribute('target'), '_blank');
    assert.equal(await web.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(
      await page
        .getByText('a bad link')
        .evaluate((el) => el.closest('a')?.hasAttribute('href') ?? false),
      false
    );
    assert.equal(fileGets(page, 'report.docx').length, 1, 'one GET');
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assertNoOutsideRequests(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('a Word file with a name only, and no type, is shown as well', async () => {
    const { url } = await upload('plain.docx', sampleDocx(), 'application/octet-stream');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await text(page, 'plain.docx').waitFor({ timeout: 30000 });
  });

  test('a picture on another site is never asked for', async () => {
    const address = `http://127.0.0.1:${OTHER_SITE}/pixel.png`;
    const { url } = await upload('linked.docx', linkedImageDocx(address), DOCX_TYPE);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await text(page, 'linked.docx').getByText('text after the picture').waitFor({ timeout: 30000 });
    assert.equal(await text(page, 'linked.docx').locator('img').count(), 0);
    await page.waitForTimeout(1000);
    assertNoOutsideRequests(page, BASE);
  });

  test('a file with a document type declaration, a bomb and a password each show the card', async () => {
    const cases = [
      ['dtd.docx', doctypeDocx(), /the file has a document type declaration/],
      ['bomb.docx', bombDocx(), /the file unpacks to more data than is shown here/],
      ['locked.docx', COMPOUND, /the file is protected with a password/],
      [
        'words.docx',
        Buffer.from('this is not a Word file'),
        /the file is damaged or is not a Word/,
      ],
      [
        'not.docx',
        zipOf({ 'ppt/presentation.xml': '<a/>' }),
        /the file is not a Word \(\.docx\) document/,
      ],
    ];
    for (const [name, body, reason] of cases) {
      const { url } = await upload(name, body, DOCX_TYPE);
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByText(reason).waitFor({ timeout: 30000 });
      assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1, name);
      assert.ok((await responseTime(page)) < 2000, `${name}: the page still answers`);
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('old and other Office formats keep the card with no preview', async () => {
    for (const [name, type] of [
      ['old.doc', 'application/msword'],
      ['macros.docm', 'application/vnd.ms-word.document.macroEnabled.12'],
      ['slides.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
      ['text.odt', 'application/vnd.oasis.opendocument.text'],
    ]) {
      const { url } = await upload(name, COMPOUND, type);
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByText('Preview not available for this file type').waitFor({ timeout: 20000 });
      assert.equal(fileGets(page, name).length, 0, `${name}: never fetched`);
    }
  });

  test('a file over 10 MB is not fetched at all', async () => {
    const { url } = await upload('huge.docx', Buffer.alloc(11 * 1024 * 1024), DOCX_TYPE);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page
      .getByText(/larger than 10 MB|too large/i)
      .first()
      .waitFor({ timeout: 20000 });
    assert.equal(fileGets(page, 'huge.docx').length, 0);
  });

  test('a large Word file (about 2 million characters) shows within 10 seconds and the page responds', async () => {
    const file = bigDocx(2_000_000);
    assert.ok(file.length < 10 * 1024 * 1024, `the file is ${file.length} bytes`);
    const { url } = await upload('large.docx', file, DOCX_TYPE);
    const page = await newPage();
    const started = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await text(page, 'large.docx').waitFor({ timeout: SHOWN_WITHIN_MS });
    const elapsed = Date.now() - started;
    const note = page.getByRole('status');
    await note.waitFor();
    assert.match(
      await note.innerText(),
      /Only the first 300,000 of 2,0\d\d,\d{3} characters are shown/
    );
    const shownChars = await text(page, 'large.docx').evaluate((el) => el.textContent.length);
    assert.ok(shownChars > 250_000 && shownChars < 330_000, `${shownChars} characters on the page`);
    const answer = await responseTime(page);
    await page.getByRole('link', { name: 'Download' }).focus();
    console.log(
      `large .docx: ${file.length} bytes, shown after ${elapsed} ms, page answers in ${answer} ms`
    );
    assert.ok(elapsed < SHOWN_WITHIN_MS, `shown after ${elapsed} ms`);
    assert.ok(answer < 1000, `the page answers in ${answer} ms`);
    assert.deepEqual(page.errors, []);
    assertNoOutsideRequests(page, BASE);
  });
});

describe('Excel viewer on the real server', () => {
  test('a cell that shares a formula shows the formula moved to it, or (formula) when it cannot be', async () => {
    const sheet = `<sheetData>
<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*$A$1</f></c></row>
<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/></c></row>
<row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/></c><c r="C3"><f t="shared" si="9"/></c></row>
</sheetData>`;
    const { url } = await upload('shared.xlsx', xlsx([{ name: 'S', xml: sheet }]), XLSX_TYPE);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('cell', { name: '=A3*$A$1' }).waitFor({ timeout: 30000 });
    // the first row of a sheet is its header row
    assert.equal(await page.getByRole('columnheader', { name: '=A1*$A$1' }).count(), 1);
    assert.equal(await page.getByRole('cell', { name: '=A2*$A$1' }).count(), 1);
    assert.equal(await page.getByRole('cell', { name: '(formula)' }).count(), 1);
    assert.deepEqual(page.errors, []);
  });

  test('an Excel file shows one tab per sheet, with only the open one on the page', async () => {
    const { url } = await upload('sales.xlsx', sampleXlsx(), XLSX_TYPE);
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const tabs = page.getByRole('tab');
    await tabs.first().waitFor({ timeout: 30000 });
    assert.deepEqual(await tabs.allInnerTexts(), ['Sales', 'Notes']);
    assert.equal(await page.getByRole('columnheader').count(), 4);
    assert.equal(await page.getByRole('cell', { name: '1234.5' }).count(), 1);
    assert.equal(
      await page.getByRole('cell', { name: '2469' }).count(),
      1,
      'a stored formula result'
    );
    assert.equal(await page.getByRole('cell', { name: '2024-01-01' }).count(), 1, 'a date');
    assert.equal(await page.getByRole('cell', { name: 'TRUE' }).count(), 1);
    assert.equal(await page.getByRole('cell', { name: '30:00:00' }).count(), 2, '30 hours kept');
    assert.equal(await page.getByRole('cell', { name: '15.5%' }).count(), 1, 'a percentage');
    await page
      .getByText('Simplified preview: most number formats and styles are not shown')
      .waitFor();
    assert.equal(await page.getByRole('table').count(), 1, 'one table on the page');
    assert.equal(await page.getByText('Only on the second tab').count(), 0);
    await tabs.nth(1).click();
    await page.getByRole('columnheader', { name: 'Only on the second tab' }).waitFor();
    assert.equal(await page.getByRole('table').count(), 1);
    assert.equal(await page.getByRole('cell', { name: '1234.5' }).count(), 0);
    assert.equal(fileGets(page, 'sales.xlsx').length, 1, 'one GET');
    assertNoOutsideRequests(page, BASE);
    assert.deepEqual(page.errors, []);
  });

  test('the tabs work by keyboard', async () => {
    const { url } = await upload('keys.xlsx', sampleXlsx(), 'application/octet-stream');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    const first = page.getByRole('tab', { name: 'Sales' });
    await first.waitFor({ timeout: 30000 });
    await first.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(
      await page.getByRole('tab', { name: 'Notes' }).getAttribute('aria-selected'),
      'true'
    );
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Notes');
    await page.keyboard.press('Home');
    assert.equal(await first.getAttribute('aria-selected'), 'true');
  });

  test('a password protected workbook and a damaged one show the card', async () => {
    for (const [name, body, reason] of [
      ['locked.xlsx', COMPOUND, /the file is protected with a password/],
      ['broken.xlsx', Buffer.from('not a workbook'), /the file is damaged or is not an Excel/],
    ]) {
      const { url } = await upload(name, body, XLSX_TYPE);
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByText(NOT_AVAILABLE('')).waitFor({ timeout: 30000 });
      await page.getByText(reason).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    }
  });

  test('an old .xls keeps the card with no preview', async () => {
    const { url } = await upload('old.xls', COMPOUND, 'application/vnd.ms-excel');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('Preview not available for this file type').waitFor({ timeout: 20000 });
  });

  test('a large Excel file (100,000 rows by 20 columns) shows within 10 seconds and the page responds', async () => {
    const file = bigXlsx(100_000, 20);
    assert.ok(file.length < 10 * 1024 * 1024, `the file is ${file.length} bytes`);
    const { url } = await upload('large.xlsx', file, XLSX_TYPE);
    const page = await newPage();
    const started = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('columnheader').first().waitFor({ timeout: SHOWN_WITHIN_MS });
    const elapsed = Date.now() - started;
    assert.equal(await page.getByRole('columnheader').count(), 20);
    assert.equal(await page.getByRole('row').count(), 1000, 'the header and 999 rows');
    // this sheet does not state its size and is more than 4 MB of XML, so only a lower bound is known
    await page
      .getByText(
        'Showing the first 1,000 of more than 1,000 rows. Download the file to see all of it.'
      )
      .waitFor();
    const answer = await responseTime(page);
    console.log(
      `large .xlsx: ${file.length} bytes, shown after ${elapsed} ms, page answers in ${answer} ms`
    );
    assert.ok(elapsed < SHOWN_WITHIN_MS, `shown after ${elapsed} ms`);
    assert.ok(answer < 1000, `the page answers in ${answer} ms`);
    assert.deepEqual(page.errors, []);
    assertNoOutsideRequests(page, BASE);
  });
});

describe('large and hostile Office files', () => {
  test('a small Word file with 500,000 empty table cells is cut by its elements, quickly', async () => {
    const file = emptyCellsDocx(5000, 100);
    assert.ok(file.length < 100_000, `the file is ${file.length} bytes`);
    const { url } = await upload('cells.docx', file, DOCX_TYPE);
    const page = await newPage();
    const started = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await text(page, 'cells.docx').waitFor({ timeout: SHOWN_WITHIN_MS });
    const elapsed = Date.now() - started;
    await page
      .getByText(/Only the first part is shown, because the document has more than 20,000 elements/)
      .waitFor();
    const elements = await text(page, 'cells.docx').evaluate(
      (el) => el.querySelectorAll('*').length
    );
    assert.ok(elements <= 20_100, `${elements} elements on the page`);
    const answer = await responseTime(page);
    console.log(
      `500,000 cells: ${file.length} bytes, shown after ${elapsed} ms, page answers in ${answer} ms`
    );
    assert.ok(elapsed < SHOWN_WITHIN_MS, `shown after ${elapsed} ms`);
    assert.ok(answer < 1000, `the page answers in ${answer} ms`);
    assert.deepEqual(page.errors, []);
  });

  test('a sheet written like openpyxl, 100,000 rows by 20 columns, is shown from its first rows', async () => {
    const file = bigXlsx(100_000, 20, { refs: true, dimension: true });
    assert.ok(file.length < 10 * 1024 * 1024, `the file is ${file.length} bytes`);
    const { url } = await upload('openpyxl.xlsx', file, XLSX_TYPE);
    const page = await newPage();
    const started = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('columnheader').first().waitFor({ timeout: SHOWN_WITHIN_MS });
    const elapsed = Date.now() - started;
    assert.equal(await page.getByRole('row').count(), 1000);
    await page
      .getByText('Showing the first 1,000 of 100,000 rows. Download the file to see all of it.')
      .waitFor();
    const answer = await responseTime(page);
    console.log(
      `openpyxl-style .xlsx: ${file.length} bytes, shown after ${elapsed} ms, page answers in ${answer} ms`
    );
    assert.ok(elapsed < SHOWN_WITHIN_MS, `shown after ${elapsed} ms`);
    assert.ok(answer < 1000, `the page answers in ${answer} ms`);
    assert.deepEqual(page.errors, []);
  });
});

describe('rules for every viewer', () => {
  test('a limited Word and Excel file use exactly one download and stay on screen', async () => {
    for (const [name, file, type, shown] of [
      ['limited.docx', sampleDocx(), DOCX_TYPE, (p) => text(p, 'limited.docx')],
      ['limited.xlsx', sampleXlsx(), XLSX_TYPE, (p) => p.getByRole('tab', { name: 'Sales' })],
    ]) {
      const { url } = await upload(name, file, type, { 'Max-Downloads': '3' });
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      await page.getByRole('button', { name: /uses one download/ }).waitFor();
      assert.deepEqual(fileGets(page, name), [], `${name}: nothing is fetched before`);
      assert.equal(
        page.requests.filter((r) => /worker|mammoth|Office/.test(r.url)).length,
        0,
        `${name}: no library code before`
      );
      await page.getByRole('button', { name: /uses one download/ }).click();
      await shown(page).waitFor({ timeout: 30000 });
      await page.waitForTimeout(10000);
      assert.equal(await shown(page).count(), 1, `${name}: still shown after 10 seconds`);
      assert.equal(fileGets(page, name).length, 1, `${name}: one GET`);
      const head = await fetch(url, { method: 'HEAD' });
      assert.equal(head.headers.get('x-remaining-downloads'), '2', name);
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('an encrypted upload is decrypted in the page and shown, with one GET', async () => {
    const { url } = await upload('sealed.docx', sampleDocx(), DOCX_TYPE, {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    await text(page, 'sealed.docx')
      .getByRole('heading', { name: 'Quarterly report' })
      .waitFor({ timeout: 30000 });
    assert.equal(fileGets(page, 'sealed.docx').length, 1, 'one GET: the encrypted file');
    assert.deepEqual(page.errors, []);
  });

  test('an encrypted Excel upload is shown too', async () => {
    const { url } = await upload('sealed.xlsx', sampleXlsx(), XLSX_TYPE, {
      'X-Encrypt-Password': 'hunter2-pass',
    });
    const page = await newPage();
    await page.goto(`${url}#encrypted`, { waitUntil: 'load' });
    await page.getByLabel('Password', { exact: true }).fill('hunter2-pass');
    const download = page.waitForEvent('download', { timeout: 8000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    await download.catch(() => undefined);
    await page.getByRole('tab', { name: 'Sales' }).waitFor({ timeout: 30000 });
  });

  test('files under a path prefix are shown through the prefix, with their worker and libraries', async () => {
    const base = `http://127.0.0.1:${PREFIXED_BACKEND}`;
    for (const [name, file, type, ready] of [
      ['pfx.docx', sampleDocx(), DOCX_TYPE, (p) => text(p, 'pfx.docx')],
      ['pfx.xlsx', sampleXlsx(), XLSX_TYPE, (p) => p.getByRole('tab', { name: 'Sales' })],
    ]) {
      const created = await upload(name, file, type, {}, base);
      const path = new URL(created.url).pathname.replace(/^\/ts/, '');
      const page = await newPage();
      await page.goto(`http://127.0.0.1:${PROXY}/ts${path}`, { waitUntil: 'load' });
      await ready(page).waitFor({ timeout: 30000 });
      assert.deepEqual(proxy.outside, [], name);
      const worker = page.responses.filter((r) => /\/scripts\/(word|sheet)\.worker/.test(r.url));
      assert.ok(
        worker.length >= 1 && worker.every((r) => r.status === 200 && r.url.includes('/ts/')),
        name
      );
      assert.deepEqual(page.errors, [], name);
    }
  });

  test('a file deleted before it loads says it is gone, and Download is still there', async () => {
    const { url, deleteUrl } = await upload('gone.xlsx', sampleXlsx(), XLSX_TYPE, {
      'Max-Downloads': '5',
    });
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByRole('button', { name: /uses one download/ }).waitFor();
    assert.ok((await fetch(deleteUrl, { method: 'DELETE' })).ok);
    await page.getByRole('button', { name: /uses one download/ }).click();
    await page.getByText(GONE).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('link', { name: 'Download' }).count(), 1);
    assert.equal(await page.getByText(/damaged/).count(), 0, 'the file is not blamed');
  });

  test('over plain HTTP both are shown', async (t) => {
    if (!LAN) return t.skip('no non-loopback address');
    const base = `http://${LAN}:${BACKEND}`;
    const word = await upload('lan.docx', sampleDocx(), DOCX_TYPE, {}, base);
    const sheet = await upload('lan.xlsx', sampleXlsx(), XLSX_TYPE, {}, base);
    for (const [url, ready] of [
      [word.url, (p) => text(p, 'lan.docx')],
      [sheet.url, (p) => p.getByRole('tab', { name: 'Sales' })],
    ]) {
      const page = await newPage();
      await page.goto(url, { waitUntil: 'load' });
      assert.equal(await page.evaluate(() => globalThis.isSecureContext), false);
      await ready(page).waitFor({ timeout: 30000 });
      assertNoOutsideRequests(page, base);
      assert.deepEqual(page.errors, []);
    }
  });

  test('a ZIP page loads none of the Word or Excel files', async () => {
    const { url } = await upload('plain.zip', zipOf({ 'a.txt': 'hello' }), 'application/zip');
    const page = await newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.getByText('a.txt').first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1000);
    const loaded = page.requests.filter((r) =>
      /word\.worker|sheet\.worker|WordPreview|SheetPreview|OfficeLoader|mammoth/i.test(r.url)
    );
    assert.deepEqual(loaded, []);
  });

  test('both work on a phone screen, in the dark, and by keyboard', async () => {
    const word = await upload('phone.docx', sampleDocx(), DOCX_TYPE);
    const sheet = await upload('phone.xlsx', sampleXlsx(), XLSX_TYPE);
    for (const [url, ready] of [
      [word.url, (p) => text(p, 'phone.docx')],
      [sheet.url, (p) => p.getByRole('tab', { name: 'Sales' })],
    ]) {
      const page = await newPage({ width: 375, height: 700 });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(url, { waitUntil: 'load' });
      await ready(page).waitFor({ timeout: 30000 });
      const sizes = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        view: window.innerWidth,
      }));
      assert.ok(sizes.page <= sizes.view, `no sideways scroll: ${JSON.stringify(sizes)}`);
      await ready(page).focus();
      assert.equal(await page.evaluate(() => document.activeElement?.tagName !== 'BODY'), true);
    }
  });
});
