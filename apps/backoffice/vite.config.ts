import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// El panel y la API comparten origen (proxy en desarrollo): la sesión viaja en una cookie httpOnly, sin tokens en JavaScript.
export default defineConfig({
  plugins: [react()],
  server: {
    // En carpetas de Windows montadas en WSL el sistema no avisa de cambios: sin sondeo, el servidor sirve archivos viejos.
    watch: { usePolling: true },
    port: 5174,
    // secure: false permite apuntar a un entorno con certificado propio (por ejemplo, el de Caddy en Docker).
    proxy: { '/v1': { target: process.env.API_URL ?? 'http://localhost:3000', changeOrigin: true, secure: false } },
  },
});
