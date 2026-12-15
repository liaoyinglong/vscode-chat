import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';
import stylex from '@stylexjs/unplugin';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'dashboard'),
  base: '/dashboard/',
  plugins: [
    stylex.vite({
      useCSSLayers: true,
    }),
    solidPlugin(),
  ],
  build: {
    outDir: path.resolve(__dirname, 'dist/dashboard'),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'dashboard/index.html'),
      output: {
        entryFileNames: 'dashboard.js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith('.css')) {
            return 'dashboard.css';
          }
          return 'assets/[name][extname]';
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:53827',
    },
  },
});
