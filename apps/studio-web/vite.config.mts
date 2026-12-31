/// <reference types='vitest' />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { VitePWA } from 'vite-plugin-pwa';
import { alphaTab } from '@coderline/alphatab/vite';

const proxy = {
  '/api/stem': { target: 'http://127.0.0.1:8788', changeOrigin: false },
};

// With own audio off, its reader and player are not built at all, so nobody stores them for offline use.
const noOwnAudio: Plugin = {
  name: 'no-own-audio',
  enforce: 'pre',
  apply: () => process.env.VITE_AUDIO_FILES !== '1' && !process.env.VITEST,
  resolveId: (id, importer) => /\/local-(decoder|player)$/.test(id) && importer?.includes('stem-player')
    ? '\0no-own-audio' : undefined,
  load: (id) => id === '\0no-own-audio'
    ? 'export const inspectAudio = undefined, openLocal = undefined, openDecoder = undefined, reindexAudio = undefined;'
    : undefined,
};

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/studio-web',
  server: {
    port: 4200,
    proxy,
    host: 'localhost',
  },
  preview: {
    port: 4300,
    proxy,
    host: 'localhost',
  },
  plugins: [
    noOwnAudio,
    react(),
    nxReadySignal(),
    alphaTab(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg'],
      manifest: {
        name: 'TempoDojo',
        short_name: 'TempoDojo',
        description: 'Metronome and practice ladder for drummers.',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,wasm,css,html,svg,png,ico,woff,woff2,sf2,otf,eot}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  worker: { format: 'es' as const },
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
  test: {
    passWithNoTests: true,
    name: 'studio-web',
    watch: false,
    globals: true,
    environment: 'jsdom',
    alias: {
      'virtual:pwa-register/react': `${import.meta.dirname}/src/testing/pwa-register-stub.ts`,
    },
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: './test-output/vitest/coverage',
      provider: 'v8' as const,
    },
  },
}));
