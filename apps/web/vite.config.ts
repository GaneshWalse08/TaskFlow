import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode, command }) => {
  // Not for builds: loadEnv would also apply NODE_ENV=development from .env, giving a slow development bundle.
  const env = command === 'serve' ? loadEnv(mode, '../..', 'API_') : {};
  // Proxying keeps the browser on one origin, the same as nginx does in Docker.
  const target = `http://localhost:${env.API_PORT ?? 4000}`;
  return {
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    plugins: [react(), tailwindcss()],
    server: { port: 5173, strictPort: true, proxy: { '/api': target, '/socket.io': { target, ws: true } } },
  };
});
