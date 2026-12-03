import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/** Bibliothèques stables, chacune dans son fichier. */
const VENDOR_CHUNKS: [string, string[]][] = [
  ['react', ['react', 'react-dom', 'scheduler']],
  ['supabase', ['@supabase']],
  ['router', ['@tanstack']],
  ['i18n', ['i18next', 'react-i18next']],
];

const apiProxy = { '/api': `http://127.0.0.1:${process.env['API_PORT'] ?? 8787}` };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Application installable : manifeste et service worker (Workbox) qui met en cache la coquille.
    VitePWA({
      // Une nouvelle version attend que le joueur l'accepte : rien ne recharge la page sous ses doigts,
      // une saisie en cours n'est jamais perdue (UpdatePrompt).
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'OIKOS',
        short_name: 'OIKOS',
        // Texte affiché par le système à l'installation ; le manifeste est statique, donc en français.
        description: 'Jeu de gestion multijoueur dans une Grèce mythologique.',
        lang: 'fr',
        start_url: '/',
        display: 'standalone',
        // Écran de lancement : le graphite de l'icône.
        background_color: '#17191c',
        theme_color: '#b93d0b',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Toute adresse de l'application rend la coquille ; l'API et Supabase ne sont jamais mis en cache.
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Première installation : la page est prise en charge tout de suite (hors ligne dès le premier
        // chargement). Les versions suivantes attendent l'accord du joueur (pas de `skipWaiting`).
        clientsClaim: true,
        // Notifications push : affichage et ouverture de l'écran concerné (`public/push-sw.js`, #760).
        importScripts: ['push-sw.js'],
      },
    }),
  ],
  // Un seul fichier `.env`, à la racine du dépôt (voir `.env.example`).
  envDir: '../..',
  build: {
    // Manifeste de construction : `scripts/check-budgets.mjs` y lit les morceaux chargés par route.
    manifest: true,
    rollupOptions: {
      // Les catalogues (`/catalogue.html`, `/illustrations.html`) ne sont servis qu'en développement.
      input: 'index.html',
      output: {
        // Bibliothèques stables à part : elles restent en cache d'une version du jeu à l'autre.
        manualChunks(id) {
          const vendor = VENDOR_CHUNKS.find(([, packages]) =>
            packages.some((name) => id.includes(`/node_modules/${name}/`)),
          );
          return vendor?.[0];
        },
      },
    },
  },
  // En développement comme en prévisualisation, l'API de jeu est servie sous le même domaine (Caddy en production).
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 5173, strictPort: true, proxy: apiProxy },
});
