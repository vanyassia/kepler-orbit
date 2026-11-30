/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

export default defineConfig({
  plugins: [react(), {
    name: 'remove-finder-metadata',
    apply: 'build',
    writeBundle(output) {
      if (output.dir) rmSync(join(output.dir, '.DS_Store'), { force: true });
    },
  }, {
    name: 'production-content-security-policy',
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://celestrak.org; worker-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'",
        },
        injectTo: 'head-prepend',
      }];
    },
  }],
  // Относительный base — собранное приложение можно открыть из любой папки/хостинга.
  base: './',
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: 'node',
    dir: './src',
    include: ['**/*.test.ts'],
  },
});
