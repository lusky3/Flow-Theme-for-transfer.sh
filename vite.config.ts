import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { PackageCollector, licensesText } from './src/build/licenses.ts';

// transfer.sh picks a template by content type: download.image.html,
// download.video.html, download.audio.html, download.markdown.html,
// download.sandbox.html, or download.html. The page chooses its preview
// client-side, so every name gets the same HTML as download.html.
const SERVER_DOWNLOAD_TEMPLATES = ['image', 'video', 'audio', 'markdown', 'sandbox'];

//
// Asset URLs are relative so the theme works behind a path prefix
// (`--proxy-path /ts` with a proxy that strips it): the page is reached as
// `<prefix>/` or `<prefix>/<id>/<file>`, so `./` or `../` reaches
// `<prefix>/scripts/`. Every server-served download template sits two levels
// deep. `404.html` can be served at any depth (GitHub Pages), so it keeps
// root-absolute URLs. The demo pages sit at the top and keep `./`.
function rewriteAssetUrls(source: string | Uint8Array, to: string): string {
  return String(source).replaceAll(/((?:src|href)=")\.\/((?:scripts|styles)\/)/g, `$1${to}$2`);
}

function transferShTemplates(): Plugin {
  return {
    name: 'transfer-sh-templates',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const source = Object.hasOwn(bundle, 'download.html') ? bundle['download.html'] : undefined;
        if (source?.type !== 'asset') {
          throw new Error('download.html was not emitted; cannot create transfer.sh templates');
        }
        source.source = rewriteAssetUrls(source.source, '../');
        const notFound = Object.hasOwn(bundle, '404.html') ? bundle['404.html'] : undefined;
        if (notFound?.type === 'asset') notFound.source = rewriteAssetUrls(notFound.source, '/');
        for (const name of SERVER_DOWNLOAD_TEMPLATES) {
          this.emitFile({
            type: 'asset',
            fileName: `download.${name}.html`,
            source: source.source,
          });
        }
      },
    },
  };
}

const __dirname = import.meta.dirname;

// PDF.js needs more than its library: a worker, character maps (CJK and other non-Latin fonts),
// the standard fonts, colour profiles and WebAssembly image decoders. The server serves static
// files only from /scripts/, /styles/, /images/, /fonts/ and /ico/, so they go to scripts/pdfjs/.
// The worker is a module with a .js name so that any server types it as JavaScript.
const PDFJS_DIR = resolve(__dirname, 'node_modules/pdfjs-dist');
const PDFJS_FOLDERS = ['cmaps', 'standard_fonts', 'iccs'];

/**
 * The WebAssembly decoders (JPEG 2000, JBIG2, colour management) and their licences, listed by name
 * so that an update of PDF.js cannot add a file unnoticed. Left out on purpose: `quickjs-eval.*`
 * (the PDF JavaScript engine, only used by a scripting sandbox that is not shipped, with its two
 * licences) and the `*_nowasm_fallback.js` scripts (every supported browser has WebAssembly).
 */
const PDFJS_WASM_FILES = [
  'jbig2.wasm',
  'openjpeg.wasm',
  'qcms_bg.wasm',
  'LICENSE_JBIG2',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_JBIG2',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_PDFJS_QCMS',
  'LICENSE_QCMS',
];

function* filesIn(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* filesIn(path);
    else yield path;
  }
}

/** The files to copy, as paths inside PDF.js. A listed file that is missing fails the build. */
function pdfjsFiles(): string[] {
  const files = PDFJS_FOLDERS.flatMap((folder) => [...filesIn(join(PDFJS_DIR, folder))]);
  for (const name of PDFJS_WASM_FILES) {
    const path = join(PDFJS_DIR, 'wasm', name);
    if (!existsSync(path)) {
      throw new Error(
        `PDF.js file missing: wasm/${name} (update PDFJS_WASM_FILES in vite.config.ts)`
      );
    }
    files.push(path);
  }
  return files;
}

function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    generateBundle() {
      const emit = (fileName: string, path: string) => {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
      };
      emit('scripts/pdfjs/pdf.worker.min.js', join(PDFJS_DIR, 'legacy/build/pdf.worker.min.mjs'));
      emit('scripts/pdfjs/LICENSE', join(PDFJS_DIR, 'LICENSE'));
      for (const path of pdfjsFiles()) {
        emit(`scripts/pdfjs/${path.slice(PDFJS_DIR.length + 1)}`, path);
      }
    },
  };
}

// libheif-js (LGPL-3.0) decodes HEIC and HEIF photos. This theme is Apache-2.0, so the library is not
// merged into any of its code: it is copied unmodified, as files of their own that can be replaced,
// to scripts/libheif/, and the photo worker loads it by address when a HEIC file needs it. Only the
// separate WASM build is used (libheif.js and libheif.wasm), never the bundle that holds the binary
// inside a script. The list is fixed, and a file that is missing fails the build.
const LIBHEIF_DIR = resolve(__dirname, 'node_modules/libheif-js');
const LIBHEIF_FILES: ReadonlyArray<readonly [string, string]> = [
  ['libheif-wasm/libheif.js', 'libheif.js'],
  ['libheif-wasm/libheif.wasm', 'libheif.wasm'],
  ['LICENSE', 'LICENSE'],
  ['libheif-wasm/LICENSE', 'LICENSE-libheif'],
];

function libheifNotice(version: string): string {
  return [
    `libheif-js ${version} (LGPL-3.0), unmodified.`,
    'Source: https://github.com/catdad-experiments/libheif-js/tree/v' + version,
    'Package: https://www.npmjs.com/package/libheif-js/v/' + version,
    '',
    'libheif.wasm also contains two libraries that are LGPL-3.0 as well:',
    '',
    '- libheif 1.23.x (https://github.com/strukturag/libheif). The package says its major and minor',
    '  version follow the libheif it builds; the exact release is named in its install script',
    '  (https://github.com/catdad-experiments/libheif-js/blob/v' +
      version +
      '/scripts/install.js).',
    '- libde265 1.0.15, the HEVC decoder (https://github.com/strukturag/libde265). The version is the',
    '  one the WASM file reports. Source: https://github.com/strukturag/libde265/releases/tag/v1.0.15',
    '',
    'libheif.js and libheif.wasm are separate files that the photo viewer loads when it opens a HEIC',
    'or HEIF photo. To use another build of the library, replace these two files with it; nothing',
    'else of the theme has to change. The licence texts are LICENSE and LICENSE-libheif.',
    '',
  ].join('\n');
}

function libheifAssets(): Plugin {
  return {
    name: 'libheif-assets',
    generateBundle() {
      for (const [from, to] of LIBHEIF_FILES) {
        const path = join(LIBHEIF_DIR, from);
        if (!existsSync(path)) {
          throw new Error(
            `libheif-js file missing: ${from} (update LIBHEIF_FILES in vite.config.ts)`
          );
        }
        this.emitFile({
          type: 'asset',
          fileName: `scripts/libheif/${to}`,
          source: readFileSync(path),
        });
      }
      const { version } = JSON.parse(readFileSync(join(LIBHEIF_DIR, 'package.json'), 'utf8')) as {
        version: string;
      };
      this.emitFile({
        type: 'asset',
        fileName: 'scripts/libheif/NOTICE.txt',
        source: libheifNotice(version),
      });
    },
  };
}

// mammoth turns a Word file into HTML in the Word worker, and carries code of other packages with
// it: its own dependencies, and the ones that JSZip's prebuilt script contains. The worker is a
// bundle, so their licence texts ship in one file next to it. Read from the packages, never
// copied by hand, and a package that has no licence file fails the build.
const OFFICE_PACKAGES = [
  'mammoth',
  '@xmldom/xmldom',
  'base64-js',
  'dingbat-to-unicode',
  'jszip',
  'lop',
  'option',
  'underscore',
  'xmlbuilder',
  // inside the prebuilt script of JSZip
  'pako',
  'lie',
  'immediate',
  'readable-stream',
  'setimmediate',
  'core-util-is',
  'inherits',
  'isarray',
  'process-nextick-args',
  'safe-buffer',
  'string_decoder',
  'util-deprecate',
];
const LICENSE_FILES = ['LICENSE', 'LICENSE.txt', 'LICENSE.markdown', 'license.md'];

function licenseText(dir: string): string {
  const file = LICENSE_FILES.find((name) => existsSync(join(dir, name)));
  if (file) return readFileSync(join(dir, file), 'utf8').trim();
  // isarray states its licence in the README only
  const readme = existsSync(join(dir, 'README.md'))
    ? readFileSync(join(dir, 'README.md'), 'utf8')
    : '';
  const at = readme.indexOf('## License');
  if (at === -1) throw new Error(`no licence text found in ${dir}`);
  return readme.slice(at).trim();
}

function officeLicenses(): string {
  const parts = OFFICE_PACKAGES.map((name) => {
    const dir = resolve(__dirname, 'node_modules', name);
    const info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      version: string;
      license: string;
    };
    return `${name} ${info.version} (${info.license})\n${'='.repeat(60)}\n${licenseText(dir)}\n`;
  });
  return [
    'Licences of the code in the Word viewer: mammoth and what it contains.',
    'JSZip is dual licensed (MIT or GPL-3.0-or-later) and is used under the MIT licence.',
    '',
    ...parts,
  ].join('\n');
}

function officeAssets(): Plugin {
  return {
    name: 'office-assets',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'scripts/office/LICENSES.txt',
        source: officeLicenses(),
      });
    },
  };
}

// three.js (MIT) draws the 3D models. It is bundled into the model viewer, which loads only when such
// a file is opened. Its licence ships next to the scripts, read from the package, and a missing file
// fails the build.
const THREE_DIR = resolve(__dirname, 'node_modules/three');

function modelAssets(): Plugin {
  return {
    name: 'model-assets',
    generateBundle() {
      const path = join(THREE_DIR, 'LICENSE');
      if (!existsSync(path)) throw new Error('three licence missing: node_modules/three/LICENSE');
      const { version } = JSON.parse(readFileSync(join(THREE_DIR, 'package.json'), 'utf8')) as {
        version: string;
      };
      this.emitFile({
        type: 'asset',
        fileName: 'scripts/model/LICENSE.txt',
        source: `three.js ${version} (MIT), bundled in the 3D model viewer.\nhttps://github.com/mrdoob/three.js\n\n${readFileSync(path, 'utf8').trim()}\n`,
      });
    },
  };
}

// The licence of every npm package that is in a bundle goes to scripts/LICENSES.txt. The list is made
// from the modules Vite really bundled, in the page build and in each worker build (they have their
// own plugin list), so a new dependency cannot be forgotten, and a package without a licence text
// fails the build.
const bundled = new PackageCollector(resolve(__dirname, 'src'));

function scanBundle(name: string): Plugin {
  return {
    name,
    generateBundle(_options, bundle) {
      bundled.addBundle(bundle);
    },
  };
}

function licenseAssets(): Plugin {
  return {
    name: 'license-assets',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        bundled.addBundle(bundle);
        if (process.env.LICENSE_DEBUG) console.log([...bundled.found.keys()].join('\n'));
        this.emitFile({
          type: 'asset',
          fileName: 'scripts/LICENSES.txt',
          source: licensesText(bundled.found),
        });
      },
    },
  };
}

export default defineConfig({
  base: './',
  worker: { plugins: () => [scanBundle('scan-worker-bundle')] },
  plugins: [
    react(),
    tailwindcss(),
    transferShTemplates(),
    pdfjsAssets(),
    libheifAssets(),
    officeAssets(),
    modelAssets(),
    licenseAssets(),
  ],
  root: 'src',
  publicDir: '../public',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    assetsDir: 'scripts',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'src/index.html'),
        'main-demo': resolve(__dirname, 'src/index.demo.html'),
        download: resolve(__dirname, 'src/download.html'),
        'download-image-demo': resolve(__dirname, 'src/download-image.demo.html'),
        'download-code-demo': resolve(__dirname, 'src/download-code.demo.html'),
        'download-markdown-demo': resolve(__dirname, 'src/download-markdown.demo.html'),
        '404': resolve(__dirname, 'src/404.html'),
      },
      output: {
        assetFileNames: (assetInfo) => {
          const name = assetInfo.names?.[0];
          if (name?.endsWith('.css')) {
            return 'styles/[name]-[hash][extname]';
          }
          return 'scripts/[name]-[hash][extname]';
        },
        chunkFileNames: 'scripts/[name]-[hash].js',
        entryFileNames: 'scripts/[name]-[hash].js',
      },
    },
  },
});
