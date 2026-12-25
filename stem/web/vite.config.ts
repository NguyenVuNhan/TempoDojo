import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:8420' } },
  preview: { allowedHosts: ['.ts.net'] },
  test: { include: ['src/**/*.test.{ts,tsx}'], environment: 'node' },
});
