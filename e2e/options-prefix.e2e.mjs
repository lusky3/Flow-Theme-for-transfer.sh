// Upload options, limits and passwords behind a path prefix (--proxy-path ts,
// proxy routes only /ts/* and strips it) and on a phone-sized screen.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startPrefixProxy, startServer } from './helpers.mjs';

const BACKEND_PORT = Number(process.env.E2E_OPTIONS_BACKEND_PORT || 18086);
const PROXY_PORT = Number(process.env.E2E_OPTIONS_PROXY_PORT || 18087);
const SITE = `http://127.0.0.1:${PROXY_PORT}/ts`;

let backend;
let proxy;
let browser;

before(async () => {
  backend = await startServer({ port: BACKEND_PORT, extraArgs: ['--proxy-path', 'ts'] });
  proxy = await startPrefixProxy({ prefix: '/ts', targetPort: BACKEND_PORT, port: PROXY_PORT });
  browser = await chromium.launch({ channel: process.env.E2E_CHROMIUM_CHANNEL || undefined });
});

after(async () => {
  await browser?.close();
  proxy?.stop();
  backend?.stop();
});

describe('options, limits and password behind a path prefix at 320 px', () => {
  test('upload with options and a password, then decrypt on the download page', async () => {
    const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto(`${SITE}/`);
    await page.getByText('Options', { exact: true }).click();
    await page.getByLabel('Expires after (days)').fill('4');
    await page.getByLabel('Maximum downloads').fill('5');
    await page.getByLabel('Password (optional)').fill('prefix pw');
    const noOverflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      );
    assert.ok(await noOverflow(), 'options overflow at 320 px');
    await page.locator('input[type=file]').setInputFiles({
      name: 'p.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('behind a prefix\n'),
    });
    const link = page.getByRole('link', { name: 'p.txt', exact: true });
    await link.waitFor({ timeout: 15000 });
    const href = await link.getAttribute('href');
    assert.ok(href.startsWith(`${SITE}/`) && href.endsWith('#encrypted'), href);
    await page.getByText(/Expires after 4 days, up to 5 downloads/).waitFor();
    assert.ok(await noOverflow(), 'upload list overflows at 320 px');

    await page.goto(href);
    await page.getByRole('heading', { name: 'This file has a password' }).waitFor();
    await page.getByText('5 downloads left').waitFor();
    assert.ok(await noOverflow(), 'download page overflows at 320 px');
    await page.getByLabel('Password', { exact: true }).fill('prefix pw');
    const download = page.waitForEvent('download', { timeout: 5000 });
    await page.getByRole('button', { name: 'Decrypt and download' }).click();
    const d = await download;
    assert.equal(d.suggestedFilename(), 'p.txt');
    assert.equal(readFileSync(await d.path()).toString(), 'behind a prefix\n');
    await page.getByText('4 downloads left').waitFor({ timeout: 8000 });
    assert.deepEqual(proxy.outside, [], 'a request went outside the prefix');
    assert.deepEqual(errors, []);
  });
});
