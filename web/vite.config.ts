import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Where the demo website is. Pages that show a preview of a link need the whole address of the picture. */
const WEBSITE = 'https://rkoslowski.github.io/procpolis/';
/**
 * The rules of collector/server/src/http_policy.cpp, for a website that can't send headers. It opens no WebSocket. Browsers
 * ignore frame-ancestors here, but there is nothing on the page that a click could give away.
 */
const POLICY =
  "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; " +
  "require-trusted-types-for 'script'; trusted-types procpolis-worker";

/** What only the demo website has in its head (built with VITE_RECORDING, ADR 0040). */
const website: Plugin = {
  name: 'website',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
      injectTo: 'head-prepend',
    },
    ...Object.entries({
      'og:type': 'website',
      'og:url': WEBSITE,
      'og:title': 'Procpolis',
      'og:description': 'A running Linux system as a 3D city. Fly around in it.',
      'og:image': `${WEBSITE}preview.jpg`,
    }).map(([property, content]) => ({
      tag: 'meta',
      attrs: { property, content },
      injectTo: 'head' as const,
    })),
  ],
};

// In development the page comes from Vite (127.0.0.1:5173) and the stream from the C++ server
// (`just run-dev`, 127.0.0.1:7407). Vite forwards /ws to the server, so the page connects to
// ws://<page host>/ws in development and in production alike. changeOrigin rewrites the Host
// header to the server's, which its DNS-rebinding check requires; the Origin stays the Vite
// origin, which `just run-dev` admits with --allow-origin.
export default defineConfig(({ mode }) => ({
  plugins: loadEnv(mode, '.').VITE_RECORDING ? [website] : [],
  // Recordings are data. Without this, Vite tries to read them as JavaScript.
  assetsInclude: ['**/*.ppr'],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:7407', ws: true, changeOrigin: true },
    },
  },
  build: {
    target: 'es2023',
    sourcemap: true,
    // Three.js alone is about 600 kB; splitting a one-page app gains nothing in M0.
    chunkSizeWarningLimit: 1024,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The tests of the districts build many cities, which takes almost 5 seconds even on a fast computer.
    testTimeout: 30_000,
  },
}));
