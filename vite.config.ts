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
      // Manifest icons are fetched on demand; do not add the PNGs to the precache manifest.
      includeManifestIcons: false,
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
        // Precache only the app shell (JS, CSS, HTML, SVG, fonts, JSON manifests).
        // PNG icons, OG cards, and every audio file are fetched on demand and runtime-cached
        // below, so a new deploy never re-downloads megabytes of unchanged audio at SW install.
        globPatterns: ['**/*.{js,css,html,svg,woff2,json,wasm}'],
        globIgnores: [
          '_routes.json',
          'og/**',
          'samples/**/*.{mp3,m4a,ogg,wav}',
          'pressings/**/*.{mp3,m4a,ogg,wav}',
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Inline the Workbox runtime into sw.js so no separate workbox-*.js file is deployed.
        inlineWorkboxRuntime: true,
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        // An installed PWA must never answer these paths with the index.html app shell.
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/og\//,
          /^\/samples\//,
          /^\/pressings\//,
          /^\/assets\//,
          /^\/(?:sitemap\.xml|robots\.txt|llms\.txt|sw\.js|manifest\.webmanifest|favicon\.ico|icon\.svg|apple-touch-icon\.png|pwa-192\.png|pwa-512\.png)(?:\?|$)/,
        ],
        runtimeCaching: [
          {
            // Short instrument micro-samples: whole-file fetches, no Range support needed.
            // Workbox matches a RegExp against a cross-origin URL only when the match
            // starts at index 0, so these path-only patterns match same-origin requests only.
            urlPattern: /\/samples\/(?!atmosphere\/)[^?#]+\.(?:mp3|m4a|ogg|wav)(?:\?.*)?$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sone-instrument-samples-v2',
              cacheableResponse: {
                statuses: [200],
              },
              expiration: {
                maxEntries: 400,
                purgeOnQuotaError: true,
              },
            },
          },
          {
            // Long atmosphere beds and pressings: media elements may send Range requests.
            urlPattern: /\/(?:samples\/atmosphere|pressings)\/[^?#]+\.(?:mp3|m4a|ogg|wav)(?:\?.*)?$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sone-atmosphere-v2',
              rangeRequests: true,
              cacheableResponse: {
                statuses: [200],
              },
              expiration: {
                maxEntries: 64,
                purgeOnQuotaError: true,
              },
            },
          },
        ],
      },
    }),
  ],
});
