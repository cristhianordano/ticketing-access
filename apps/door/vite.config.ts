import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// `pnpm dev:phone` sirve por HTTPS (certificado autofirmado): el celular solo da acceso a la cámara en páginas seguras.
export default defineConfig({
  // La app se publica en /puerta/ para convivir con el panel de taquilla bajo el mismo dominio (y el mismo certificado).
  base: '/puerta/',
  plugins: [
    react(),
    process.env.HTTPS ? basicSsl() : null,
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Acceso · Puerta',
        short_name: 'Puerta',
        lang: 'es',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0f1419',
        theme_color: '#0f1419',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      // La app completa se guarda en el celular para abrir sin internet. La API nunca se guarda en caché.
      workbox: {
        navigateFallback: '/puerta/index.html',
        navigateFallbackDenylist: [/^\/v1/],
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
    }),
  ],
  server: {
    // En carpetas de Windows montadas en WSL el sistema no avisa de cambios: sin sondeo, el servidor sirve archivos viejos.
    watch: { usePolling: true },
    host: true,
    // secure: false permite apuntar a un entorno con certificado propio (por ejemplo, el de Caddy en Docker).
    proxy: { '/v1': { target: process.env.API_URL ?? 'http://localhost:3000', changeOrigin: true, secure: false } },
  },
});
