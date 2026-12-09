import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    include: ['lucide-react'],
  },
  server: {
    // The GCP backend's API server (npm run dev:server)
    proxy: { '/api': 'http://localhost:8080' },
  },
  resolve: {
    alias: [{ find: '@', replacement: path.resolve(import.meta.dirname, './src') }],
  },
  build: {
    target: 'es2023',
    sourcemap: 'hidden',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules\/(?:react-dom|react)\//, priority: 20 },
            { name: 'router', test: /node_modules\/react-router/, priority: 15 },
            { name: 'lucide', test: /node_modules\/lucide-react\//, priority: 10 },
          ],
        },
      },
    },
  },
});
