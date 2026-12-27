import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Configuration Vite du Back-office Admin (`@cms/admin`).
 *
 * @security Le serveur de dev écoute uniquement sur `127.0.0.1` par défaut.
 */
export default defineConfig({
  envDir: '../..',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Évite que Vite ne mette en cache un fichier vide lors d'une réécriture in-place (ex. prettier --write)
    watch: {
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
    },
    // Proxy BFF same-origin en dev : le navigateur appelle /api/* sur :5173 sans CORS cross-origin
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: false,
      },
    },
  },
});
