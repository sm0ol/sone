import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const base = env.GITHUB_PAGES === 'true' ? '/sone/' : '/';

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifest: {
          id: base,
          name: 'Sone',
          short_name: 'Sone',
          description:
            'Offline-first binaural beats, neural amplitude modulation, and generative Ambient and Lo-Fi audio for deep focus and calm.',
          start_url: base,
          scope: base,
          theme_color: '#F1EDE4',
          background_color: '#F1EDE4',
          display: 'standalone',
          icons: [
            {
              src: 'pwa-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: 'pwa-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: 'icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
          shortcuts: [
            {
              name: 'Pure — Atmosphere Only',
              short_name: 'Pure',
              description: 'Atmosphere and noise only for quiet rest',
              url: `${base}?mode=pure`,
              icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Drift',
              short_name: 'Drift',
              description: 'Soft alpha rest and ease',
              url: `${base}?mode=relax`,
              icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Steady',
              short_name: 'Steady',
              description: 'Deep sustained work',
              url: `${base}?mode=focus`,
              icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Pulse',
              short_name: 'Pulse',
              description: 'Rhythmic kinetic drive',
              url: `${base}?mode=adhd-beta`,
              icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Lucid',
              short_name: 'Lucid',
              description: 'Crisp high-frequency clarity',
              url: `${base}?mode=adhd-gamma`,
              icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2,mp3,m4a,ogg,wav,json}'],
          globIgnores: ['og/**'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
        },
      }),
    ],
  };
});
