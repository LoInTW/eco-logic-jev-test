import { defineConfig } from 'vite';

const API_PORT = Number(process.env.PORT ?? 3000);

export default defineConfig({
  root: '.',
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    // Phaser itself is ~1.2 MB minified; one bundle is fine for this local tool.
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': `http://localhost:${API_PORT}`,
    },
  },
});
