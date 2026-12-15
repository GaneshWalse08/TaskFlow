import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../..', 'API_');
  // Proxying keeps the browser on one origin, the same as nginx does in Docker.
  const target = `http://localhost:${env.API_PORT ?? 4000}`;
  return {
    plugins: [react(), tailwindcss()],
    server: { port: 5173, strictPort: true, proxy: { '/api': target, '/health': target } },
  };
});
