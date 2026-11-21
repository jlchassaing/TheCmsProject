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
  },
});
