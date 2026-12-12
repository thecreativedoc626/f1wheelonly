import { defineConfig, Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { cpSync, renameSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

// Source entry is wheel.html; the build is one self-contained dist/index.html (+ dist/pwa).
// `npm run release` also copies it to the repo root so GitHub Pages works from a branch.
const finish = (): Plugin => ({
  name: 'finish',
  closeBundle() {
    renameSync('dist/wheel.html', 'dist/index.html');
    const tags = '<link rel="manifest" href="./pwa/manifest.webmanifest" />\n<link rel="apple-touch-icon" href="./pwa/icons/apple-touch-icon.png" />\n<link rel="icon" type="image/png" sizes="192x192" href="./pwa/icons/icon-192.png" />\n';
    writeFileSync('dist/index.html', readFileSync('dist/index.html', 'utf8').replace('</title>', '</title>\n' + tags));
    rmSync('dist/assets', { recursive: true, force: true });
    cpSync('pwa', 'dist/pwa', { recursive: true });
  },
});

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [viteSingleFile(), finish()],
  build: { target: 'es2020', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 4000, rollupOptions: { input: 'wheel.html' } },
  server: { host: true, open: '/wheel.html' },
});
