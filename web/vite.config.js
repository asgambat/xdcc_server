/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  root: '.',
  base: '/',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: true,
    sourcemap: false,
  },
  resolve: {
    // Vitest resolves packages with node/ssr conditions by default, which
    // makes 'svelte' resolve to the server build (mount unavailable). Adding
    // the browser condition picks the client build. Harmless for `vite build`,
    // where 'browser' is already in the default condition set.
    conditions: ['browser'],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.js'],
  },
});
