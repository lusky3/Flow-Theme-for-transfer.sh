// Archives for the archive viewer tests, made with the `zip`, `tar` and `gzip` programs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const SAMPLE_FILES = {
  'readme.txt': 'hello archive',
  'src/main.c': 'int main(void) { return 0; }\n',
  'src/deep/日本語.txt': 'non-Latin name',
};

function inFolder(files, make) {
  const dir = mkdtempSync(join(tmpdir(), 'archive-e2e-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    return make(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const run = (dir, command, args) =>
  execFileSync(command, args, {
    cwd: dir,
    env: { ...process.env, LC_ALL: 'C.UTF-8' },
    stdio: 'pipe',
  });

export const sampleZip = (files = SAMPLE_FILES, options = []) =>
  inFolder(files, (dir) => {
    run(dir, 'zip', ['-q', '-r', ...options, 'out.zip', ...Object.keys(files)]);
    return readFileSync(join(dir, 'out.zip'));
  });

export const sampleTarGz = (files = SAMPLE_FILES) =>
  inFolder(files, (dir) => {
    run(dir, 'tar', ['-czf', 'out.tgz', ...Object.keys(files)]);
    return readFileSync(join(dir, 'out.tgz'));
  });

/** A stored (not compressed) ZIP of one file of zeros of `megabytes`, so that the archive is that large. */
export const largeZip = (megabytes) =>
  inFolder({ 'small.txt': 'x' }, (dir) => {
    run(dir, 'sh', ['-c', `head -c ${megabytes}M /dev/zero > zeros.bin`]);
    run(dir, 'zip', ['-q', '-0', 'out.zip', 'small.txt', 'zeros.bin']);
    return readFileSync(join(dir, 'out.zip'));
  });
