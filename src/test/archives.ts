// Real archives for the tests, made with the `zip`, `tar` and `gzip` programs of the machine the tests
// run on. Each one is built in a fresh temporary folder, read into memory and removed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const UTF8 = { ...process.env, LC_ALL: 'C.UTF-8' };
const RAW = { ...process.env, LC_ALL: 'C' };

/** Files to put in the folder an archive is made from: name (or raw bytes of a name) to content. */
export type Files = Record<string, string | Buffer>;

function run(cwd: string, command: string, args: string[], env: NodeJS.ProcessEnv = UTF8): void {
  execFileSync(command, args, { cwd, env, stdio: 'pipe' });
}

function lay(dir: string, files: Files): void {
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

/** Makes files in a new folder, runs `make` there, returns what it wrote to `out`, and cleans up. */
export function build(files: Files, out: string, make: (dir: string) => void): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), 'archive-test-'));
  try {
    lay(dir, files);
    make(dir);
    return new Uint8Array(readFileSync(join(dir, out)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `zip` of the given files (and folders), with extra options. */
export function zip(
  files: Files,
  inputs: string[],
  options: string[] = [],
  env = UTF8,
  folder = ''
): Uint8Array {
  return build(files, 'out.zip', (dir) => {
    // `out.zip` is made in the folder given, so that inputs may reach out of it with ../
    run(join(dir, folder), 'zip', ['-q', '-r', ...options, join(dir, 'out.zip'), ...inputs], env);
  });
}

/** `tar` in the given format (`ustar`, `gnu`, `pax`), optionally compressed with gzip. */
export function tar(
  files: Files,
  inputs: string[],
  { format = 'gnu', compress = false, extra = [] as string[] } = {}
): Uint8Array {
  return build(files, 'out.tar', (dir) => {
    run(dir, 'tar', [`--format=${format}`, '-cf', 'out.tar', ...extra, ...inputs]);
    if (compress) run(dir, 'gzip', ['-n', '-f', 'out.tar']);
    if (compress) run(dir, 'mv', ['out.tar.gz', 'out.tar']);
  });
}

/** A file made with `gzip`, which keeps the name of the file it compressed unless told not to. */
export function gzip(name: string, content: string | Buffer, keepName: boolean): Uint8Array {
  return build({ [name]: content }, `${name}.gz`, (dir) => {
    run(dir, 'gzip', [keepName ? '-N' : '-n', '-k', name]);
  });
}

/** A ZIP with no files: only the end record. */
export function emptyZip(): Uint8Array {
  const bytes = new Uint8Array(22);
  new DataView(bytes.buffer).setUint32(0, 0x06054b50, true);
  return bytes;
}

/** A gzipped TAR of one very large file of zeros: small to send, a bomb to unpack. */
export function bombTgz(megabytes: number): Uint8Array {
  return build({}, 'bomb.tgz', (dir) => {
    run(dir, 'sh', ['-c', `head -c ${megabytes}M /dev/zero > zeros && tar -czf bomb.tgz zeros`]);
  });
}

export const RAW_NAMES = RAW;
