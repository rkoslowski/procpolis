import { defineConfig } from 'vitest/config';

// In development the page comes from Vite (127.0.0.1:5173) and the stream from the C++ server
// (`just run-dev`, 127.0.0.1:7407). Vite forwards /ws to the server, so the page connects to
// ws://<page host>/ws in development and in production alike. changeOrigin rewrites the Host
// header to the server's, which its DNS-rebinding check requires; the Origin stays the Vite
// origin, which `just run-dev` admits with --allow-origin.
export default defineConfig({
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
});
