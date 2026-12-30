import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { bundleLicenses } from '../brand/notices.mjs';
export default defineConfig({
  plugins: [vue(), bundleLicenses('SHARE')],
  base: '/share-viewer/',
  build: { rollupOptions: { output: { entryFileNames: 'viewer.js', assetFileNames: 'viewer.[ext]', chunkFileNames: 'chunk-[name].js' } } },
  test: { environment: 'jsdom', alias: { '@apitern/core/collaboration/presentation': new URL('../../packages/core/src/collaboration/presentation.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') } }
});
