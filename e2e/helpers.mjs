import { spawn, spawnSync } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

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

/**
 * True when this host lets an unprivileged user bind-mount empty files over the
 * system MIME type lists in a private mount namespace. The server asks those lists
 * for a type by file extension, so hiding them reproduces a server with no type list.
 */
export function canHideMimeTypes() {
  const probe = spawnSync(
    'unshare',
    [
      '-rm',
      'sh',
      '-c',
      'd=$(mktemp -d) && trap "rm -rf $d" EXIT && : > "$d/types" && mount --bind "$d" /usr/share/mime && mount --bind "$d/types" /etc/mime.types',
    ],
    { stdio: 'ignore' }
  );
  return probe.status === 0;
}

export async function startServer({ port = PORT, extraArgs = [], hideMimeTypes = false } = {}) {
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
    `0.0.0.0:${port}`,
    '--web-path',
    webPath,
    ...extraArgs,
  ];
  let command = bin;
  let commandArgs = args;
  if (hideMimeTypes) {
    // Run the server where /usr/share/mime and /etc/mime.types are empty.
    const emptyDir = join(dir, 'empty-mime');
    const emptyFile = join(dir, 'empty-mime.types');
    mkdirSync(emptyDir);
    writeFileSync(emptyFile, '');
    command = 'unshare';
    commandArgs = [
      '-rm',
      'sh',
      '-c',
      'mount --bind "$1" /usr/share/mime && mount --bind "$2" /etc/mime.types && shift 2 && exec "$@"',
      'sh',
      emptyDir,
      emptyFile,
      bin,
      ...args,
    ];
  }
  const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health.html`);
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

/**
 * A reverse proxy that routes only `<prefix>/*` and strips the prefix, like
 * the nginx/Traefik setups that `--proxy-path` is meant for. Everything
 * outside the prefix is a 404, so a page that asks for `/scripts/...` fails
 * the way it does in production.
 */
export async function startPrefixProxy({ prefix, targetPort, port }) {
  const requests = [];
  const outside = [];
  const proxy = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url !== prefix && !req.url.startsWith(`${prefix}/`)) {
      outside.push(`${req.method} ${req.url}`);
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('outside the proxy prefix');
      return;
    }
    const upstream = httpRequest(
      {
        host: '127.0.0.1',
        port: targetPort,
        method: req.method,
        path: req.url.slice(prefix.length) || '/',
        headers: req.headers,
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      }
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  await new Promise((resolveListen) => proxy.listen(port, '0.0.0.0', resolveListen));
  return {
    requests,
    outside,
    stop() {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}

const BROWSERS = { chromium, firefox, webkit };

/** The browser under test, chosen with E2E_BROWSER (chromium by default). */
export const BROWSER_NAME = process.env.E2E_BROWSER || 'chromium';

export async function launchBrowser() {
  const type = BROWSERS[BROWSER_NAME];
  if (!type) throw new Error(`E2E_BROWSER must be one of ${Object.keys(BROWSERS).join(', ')}`);
  const channel = BROWSER_NAME === 'chromium' ? process.env.E2E_CHROMIUM_CHANNEL : undefined;
  return type.launch({ channel: channel || undefined });
}
