import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      manifest: {
        id: '/',
        name: 'Sone',
        short_name: 'Sone',
        description:
          'Offline-first binaural beats, neural amplitude modulation, and generative Ambient and Lo-Fi audio for deep focus and calm.',
        start_url: '/',
        scope: '/',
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
            url: '/?mode=pure',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Drift',
            short_name: 'Drift',
            description: 'Soft alpha rest and ease',
            url: '/?mode=relax',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Steady',
            short_name: 'Steady',
            description: 'Deep sustained work',
            url: '/?mode=focus',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Pulse',
            short_name: 'Pulse',
            description: 'Rhythmic kinetic drive',
            url: '/?mode=adhd-beta',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Lucid',
            short_name: 'Lucid',
            description: 'Crisp high-frequency clarity',
            url: '/?mode=adhd-gamma',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        // Eagerly precache core app shell + lightweight instrument micro-samples (~730 KB).
        // Larger atmosphere beds and pressings runtime-cache on first play via CacheFirst
        // so Phase 2 sample packs (8–12 MB+) never bloat SW install time or precache limits.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,mp3,m4a,ogg,wav,json}'],
        globIgnores: ['og/**', 'samples/atmosphere/**', 'pressings/**/*.{mp3,m4a,ogg,wav}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            urlPattern: /\/(?:samples|pressings)\/.*\.(?:mp3|m4a|ogg|wav)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sone-audio-samples-v1',
              rangeRequests: true,
              cacheableResponse: {
                statuses: [0, 200],
              },
              expiration: {
                maxEntries: 128,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
});
