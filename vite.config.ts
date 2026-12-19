import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import { cspProblems } from './scripts/cspCheck.ts';

/**
 * Fails the build if a page we ship has an inline script (or, outside the app page, an inline style)
 * that its own Content-Security-Policy would block. Checked on the final HTML, after Vite has
 * minified it, because that is what the browser hashes.
 */
function cspHashCheck(): Plugin {
  return {
    name: 'stubatlas-csp-hash-check',
    apply: 'build',
    enforce: 'post',
    // writeBundle: Vite adds the HTML pages to the bundle late, so check what was actually written
    writeBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'asset' || !file.fileName.endsWith('.html')) continue;
        const html = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);
        const problems = cspProblems(html, { hashedStyles: file.fileName !== 'index.html' });
        if (problems.length) this.error(`${file.fileName}: ${problems.join('; ')}`);
      }
    }
  };
}

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true
  },
  preview: {
    host: '0.0.0.0',
    port: 3000
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // keep fonts as files: the Content Security Policy allows fonts from this site only, not data: URLs
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        // Google sends users back here after sign-in (must be an Authorized redirect URI)
        oauthCallback: resolve(import.meta.dirname, 'oauth-callback.html'),
        // public pages linked from the app and from Google's consent screen
        privacy: resolve(import.meta.dirname, 'privacy.html'),
        terms: resolve(import.meta.dirname, 'terms.html')
      }
    },
    // licences and notices of every bundled open-source package, linked from the Terms page
    license: { fileName: 'third-party-licenses.txt' }
  },
  plugins: [
    tailwindcss(),
    cspHashCheck(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png'
      ],
      manifest: {
        id: './',
        name: 'StubAtlas — Personal Flight & Airline Tracker',
        short_name: 'StubAtlas',
        description:
          'Privacy-first world flight map, country airline checklist, and automatic Gmail & PDF flight scanner.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait-primary',
        background_color: '#060913',
        theme_color: '#060913',
        categories: ['travel', 'navigation', 'utilities'],
        icons: [
          {
            src: './pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: './icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        // fonts are cached the first time a page uses them (below), not all subsets up front
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,mjs}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        // never answer the sign-in callback or the legal pages with the cached app page
        navigateFallbackDenylist: [/oauth-callback/, /privacy\.html/, /terms\.html/, /third-party-licenses/],
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(gmail|www|accounts|oauth2|openidconnect)\.googleapis\.com\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/accounts\.google\.com\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/(davidmegginson\.github\.io|raw\.githubusercontent\.com)\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'aerolog-catalog-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 14
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: ({ request, sameOrigin }) => sameOrigin && request.destination === 'font',
            handler: 'CacheFirst',
            options: {
              cacheName: 'aerolog-fonts-cache',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      },
      devOptions: {
        enabled: true,
        type: 'module'
      }
    })
  ]
});
