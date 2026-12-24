import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('@tensorflow') || id.includes('coco-ssd')) return 'vendor-tfjs';
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) {
            return 'vendor-charts';
          }
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\')) {
            return 'vendor-react';
          }
        },
      },
    },
  },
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
