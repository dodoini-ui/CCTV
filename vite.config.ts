import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Adds `fetchpriority="high"` to the main entry JS bundle & modulepreload hints
 * so core app scripts always bypass low-priority camera thumbnail queues.
 */
function priorityHintsPlugin(): Plugin {
  return {
    name: 'roomsight-priority-hints',
    transformIndexHtml(html) {
      return html
        .replace(
          /<script type="module" crossorigin src="(\/assets\/index-[^"]+\.js)"><\/script>/,
          '<script type="module" crossorigin fetchpriority="high" src="$1"></script>'
        )
        .replace(
          /<link rel="modulepreload" crossorigin href="(\/assets\/vendor-react-[^"]+\.js)">/,
          '<link rel="modulepreload" crossorigin fetchpriority="high" href="$1">'
        );
    },
  };
}

export default defineConfig({
  plugins: [react(), priorityHintsPlugin()],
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
