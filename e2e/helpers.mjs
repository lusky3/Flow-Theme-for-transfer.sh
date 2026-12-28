import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const PORT = Number(process.env.E2E_PORT || 18080);

/** First non-loopback IPv4 address: a plain-http origin where isSecureContext is false. */
export function lanAddress() {
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return null;
}

export async function startServer() {
  const bin = process.env.TRANSFERSH_BIN;
  if (!bin) throw new Error('Set TRANSFERSH_BIN to a transfer.sh binary');
  const webPath = resolve(process.env.WEB_PATH || 'dist');
  const dir = mkdtempSync(join(tmpdir(), 'transfersh-e2e-'));
  const args = [
    '--provider',
    'local',
    '--basedir',
    join(dir, 'data'),
    '--temp-path',
    join(dir, 'tmp'),
    '--listener',
    `0.0.0.0:${PORT}`,
    '--web-path',
    webPath,
  ];
  const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health.html`);
      if (r.ok) break;
    } catch {
      // not up yet
    }
    if (child.exitCode !== null) throw new Error(`transfer.sh exited early:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    log: () => log,
    stop() {
      child.kill();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Upload with a raw PUT (like curl) and return the link and deletion URL. */
export async function putFile(base, name, body, contentType) {
  const res = await fetch(`${base}/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: contentType ? { 'Content-Type': contentType } : {},
  });
  if (!res.ok) throw new Error(`PUT ${name} -> ${res.status}`);
  return { url: (await res.text()).trim(), deleteUrl: res.headers.get('x-url-delete') };
}
