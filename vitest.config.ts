import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      // the tests run the build a browser gets (it reads an ArrayBuffer and never opens linked files)
      mammoth: resolve(__dirname, 'node_modules/mammoth/mammoth.browser.js'),
    },
  },
  test: {
    // tests that build large files take 6 to 8 seconds on a busy machine
    testTimeout: 30_000,
    globals: true,
    // dates are shown in local time, so the tests fix the zone (some set their own)
    env: { TZ: 'UTC' },
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.{test,spec}.{ts,tsx}', 'src/test/**', 'src/entries/**', 'src/types/**'],
    },
  },
});
