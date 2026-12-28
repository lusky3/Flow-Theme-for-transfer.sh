import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { codecovRollupPlugin } from '@codecov/rollup-plugin';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

// transfer.sh picks a template by content type: download.image.html,
// download.video.html, download.audio.html, download.markdown.html,
// download.sandbox.html, or download.html. The page chooses its preview
// client-side, so every name gets the same HTML as download.html.
const SERVER_DOWNLOAD_TEMPLATES = ['image', 'video', 'audio', 'markdown', 'sandbox'];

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

export default defineConfig({
  plugins: [react(), tailwindcss(), transferShTemplates()],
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
      plugins: [
        codecovRollupPlugin({
          enableBundleAnalysis: process.env.CODECOV_TOKEN !== undefined,
          bundleName: 'transfer.sh-web',
          uploadToken: process.env.CODECOV_TOKEN,
        }),
      ],
    },
  },
});
