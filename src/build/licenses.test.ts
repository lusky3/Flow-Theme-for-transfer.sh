import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PackageCollector, licenseText, licensesText, packageOf } from './licenses';

const ROOT = resolve(import.meta.dirname, '..');

describe('packageOf', () => {
  it('names the package of a module, plain or scoped, and ignores a query', () => {
    expect(packageOf('/p/node_modules/utif2/UTIF.js')).toEqual({
      name: 'utif2',
      dir: '/p/node_modules/utif2',
    });
    expect(packageOf('/p/node_modules/@fontsource-variable/inter/wght.css?inline')?.name).toBe(
      '@fontsource-variable/inter'
    );
    expect(packageOf('\0/p/node_modules/a/node_modules/pako/index.js?commonjs-proxy')).toEqual({
      name: 'pako',
      dir: '/p/node_modules/a/node_modules/pako',
    });
  });

  it('is null for the theme own files and for a path with no file in a package', () => {
    expect(packageOf('/p/src/App.tsx')).toBeNull();
    expect(packageOf('/p/node_modules/react')).toBeNull();
  });
});

describe('PackageCollector', () => {
  it('finds packages in chunks, in assets (relative paths) and across several bundles', () => {
    const found = new PackageCollector(join(ROOT));
    found.addBundle({
      'a.js': {
        type: 'chunk',
        moduleIds: [`${ROOT}/../node_modules/react/index.js`, '/x/src/a.ts'],
      },
      'b.woff2': {
        type: 'asset',
        originalFileNames: ['../node_modules/@fontsource-variable/inter/files/a.woff2'],
      },
    });
    // a worker bundle has its own modules
    found.addBundle({
      'w.js': { type: 'chunk', modules: { [`${ROOT}/../node_modules/pako/index.js`]: {} } },
    });
    // oxlint-disable-next-line unicorn/no-array-sort -- a copy
    expect([...found.found.keys()].sort()).toEqual(['@fontsource-variable/inter', 'pako', 'react']);
  });
});

function packageWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

describe('licensesText', () => {
  it('writes the text of each licence, and says DOMPurify is used under Apache-2.0', () => {
    const pako = packageWith({
      'package.json': '{"version":"1.0.0","license":"MIT"}',
      LICENSE: 'MIT text',
    });
    const purify = packageWith({
      'package.json': '{"version":"3.0.0","license":"(MPL-2.0 OR Apache-2.0)"}',
      'LICENSE.md': 'both',
    });
    const text = licensesText(
      new Map([
        ['pako', { name: 'pako', dir: pako }],
        ['dompurify', { name: 'dompurify', dir: purify }],
      ])
    );
    expect(text).toContain('pako 1.0.0 (MIT)');
    expect(text).toContain('MIT text');
    expect(text).toContain('Dual licensed: used under Apache-2.0.');
  });

  it('leaves out the packages whose licences ship in files of their own, and names those files', () => {
    const text = licensesText(new Map([['three', { name: 'three', dir: '/does/not/exist' }]]));
    expect(text).toContain('three (scripts/model/LICENSE.txt)');
  });

  it('fails when a package has no licence text', () => {
    const bare = packageWith({ 'package.json': '{"version":"1.0.0"}', 'README.md': 'nothing' });
    expect(() => licensesText(new Map([['bare', { name: 'bare', dir: bare }]]))).toThrow(
      /no licence text found for bare/
    );
  });

  it('reads a licence stated in the README only, and the usual file names', () => {
    expect(licenseText(packageWith({ 'README.md': 'x\n## License\nMIT' }))).toBe('## License\nMIT');
    const nested = packageWith({});
    mkdirSync(join(nested, 'LICENSES'));
    expect(licenseText(packageWith({ 'LICENCE-MIT': 'text' }))).toBe('text');
    expect(licenseText(packageWith({ COPYING: 'gpl' }))).toBe('gpl');
  });

  it('has a licence text for every package that the app imports from its dependencies', () => {
    const real = new Map(
      [
        'utif2',
        'pako',
        'react',
        'react-dom',
        'scheduler',
        'dompurify',
        'lucide-react',
        'prismjs',
        'prism-react-renderer',
        '@fontsource-variable/inter',
        '@fontsource-variable/jetbrains-mono',
      ].map((name) => [name, { name, dir: join(ROOT, '..', 'node_modules', name) }])
    );
    const text = licensesText(real);
    for (const name of real.keys()) expect(text).toContain(`${name} `);
  });
});
