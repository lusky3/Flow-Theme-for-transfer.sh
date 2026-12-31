import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

/** The package a file of `node_modules` belongs to, or null for any other file. */
export interface PackageRef {
  readonly name: string;
  readonly dir: string;
}

/** The package that holds `id` (a module path, with or without a query), from its last `node_modules` folder. */
export function packageOf(id: string): PackageRef | null {
  const path = id.replace(/^\0/, '').split('?')[0].replaceAll('\\', '/');
  const marker = '/node_modules/';
  const at = path.lastIndexOf(marker);
  if (at === -1) return null;
  const parts = path.slice(at + marker.length).split('/');
  const length = parts[0].startsWith('@') ? 2 : 1;
  if (parts.length < length + 1) return null;
  const name = parts.slice(0, length).join('/');
  return { name, dir: path.slice(0, at + marker.length) + name };
}

/**
 * Every npm package that ends up in a build, found from what Vite really bundled: the modules of each
 * chunk, and the original files of each asset (fonts, for one). The same collector is given to the
 * plugin of the page build and to the plugin of the worker builds, which have their own plugin list
 * and bundle, so a package that only a worker holds is found too.
 */
export class PackageCollector {
  readonly found = new Map<string, PackageRef>();

  /** `root` is what a relative path of an asset (`../node_modules/...`) is relative to. */
  constructor(private readonly root: string) {}

  add(id: string): void {
    const clean = id.replace(/^\0/, '').split('?')[0];
    const found = packageOf(isAbsolute(clean) ? clean : resolve(this.root, clean));
    if (found && !this.found.has(found.name)) this.found.set(found.name, found);
  }

  /** Reads one finished bundle: `chunk.moduleIds` of chunks and `originalFileNames` of assets. */
  addBundle(bundle: Record<string, unknown>): void {
    for (const output of Object.values(bundle) as Array<{
      type: string;
      moduleIds?: readonly string[];
      modules?: Record<string, unknown>;
      originalFileNames?: readonly string[];
    }>) {
      if (output.type === 'chunk') {
        for (const id of output.moduleIds ?? Object.keys(output.modules ?? {})) this.add(id);
      } else {
        for (const id of output.originalFileNames ?? []) this.add(id);
      }
    }
  }
}

/**
 * Packages whose licences already ship in a file of their own, as the build writes them. They are
 * left out of the general file so that those files stay as they are.
 */
export const SHIPPED_ELSEWHERE: ReadonlyMap<string, string> = new Map([
  ['pdfjs-dist', 'scripts/pdfjs/LICENSE'],
  ['libheif-js', 'scripts/libheif/LICENSE'],
  ['three', 'scripts/model/LICENSE.txt'],
  ['mammoth', 'scripts/office/LICENSES.txt'],
]);

/** A package with two licences to choose from is used under one of them. */
export const USED_UNDER: ReadonlyMap<string, string> = new Map([['dompurify', 'Apache-2.0']]);

const LICENSE_NAME = /^(?:licen[cs]e|copying)(?:[-.].*)?$/i;

/** The text of the licence of the package in `dir`, or null when it has none. */
export function licenseText(dir: string): string | null {
  const file = readdirSync(dir).find((name) => LICENSE_NAME.test(name));
  if (file) return readFileSync(join(dir, file), 'utf8').trim();
  // some packages state the licence in the README only
  const readme = join(dir, 'README.md');
  if (!existsSync(readme)) return null;
  const text = readFileSync(readme, 'utf8');
  const at = text.indexOf('## License');
  return at === -1 ? null : text.slice(at).trim();
}

interface PackageInfo {
  readonly version: string;
  readonly license?: string;
}

/**
 * The licences of every collected package, as one text. A package that has no licence text fails the
 * build, so that a new dependency cannot ship without its licence.
 */
export function licensesText(packages: ReadonlyMap<string, PackageRef>): string {
  // oxlint-disable-next-line unicorn/no-array-sort -- the copy is made here; the target has no toSorted
  const names = [...packages.keys()].sort((a, b) => a.localeCompare(b));
  const covered = names.filter((name) => SHIPPED_ELSEWHERE.has(name));
  const parts = names
    .filter((name) => !SHIPPED_ELSEWHERE.has(name))
    .map((name) => {
      const dir = packages.get(name)?.dir ?? '';
      const info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as PackageInfo;
      const text = licenseText(dir);
      if (!text) throw new Error(`no licence text found for ${name} (${dir})`);
      const used = USED_UNDER.get(name);
      const title = `${name} ${info.version} (${info.license ?? 'unknown'})`;
      const choice = used ? `\nDual licensed: used under ${used}.` : '';
      return `${title}${choice}\n${'='.repeat(60)}\n${text}\n`;
    });
  return [
    'Licences of the npm packages that are in the scripts and workers of this theme (React, the',
    'photo and sheet readers, the syntax colouring, icons and fonts).',
    '',
    ...(covered.length > 0
      ? [
          'The licences of these are in files of their own: ' +
            covered.map((name) => `${name} (${SHIPPED_ELSEWHERE.get(name)})`).join(', ') +
            '.',
          '',
        ]
      : []),
    ...parts,
  ].join('\n');
}
