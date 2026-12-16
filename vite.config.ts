import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['VITE_', 'PULSE_']);
  return {
    plugins: [react()],
    define: { __PULSE_SHARED__: JSON.stringify(mode !== 'standalone') },
    optimizeDeps: {
      entries: ['index.html'],
    },
    server: {
      watch: {
        ignored: ['**/рабочая папка для разработки/**', '**/доки/**', '**/правила/**', '**/тз/**'],
      },
      proxy: {
        '^/api/(events|community|study|me/(participations|milestones|certificates|recommendations)|staff/(notifications|certificates))(/|[?]|$)': {
          target: env.PULSE_EVENTS_TARGET || 'http://127.0.0.1:5194',
          changeOrigin: true,
        },
        '/api': {
          target: env.VITE_API_TARGET || env.PULSE_API_TARGET || 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
  };
});
