import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    watch: {
      ignored: ['**/release/**', '**/*.zip'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3888',
        changeOrigin: true,
      },
    },
  },
});
