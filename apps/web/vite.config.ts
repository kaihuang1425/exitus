import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  server: { port: 5199, strictPort: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    // two pages: the landing page and the simulator
    rollupOptions: { input: { index: fileURLToPath(new URL('index.html', import.meta.url)), app: fileURLToPath(new URL('app.html', import.meta.url)) } },
  },
});
