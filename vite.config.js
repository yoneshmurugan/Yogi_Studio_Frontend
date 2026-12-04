import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(), 
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        // Avoid trapping index.html or hashed JS chunks in CacheFirst precache across deploys
        globPatterns: ['**/*.{css,ico,svg,webmanifest}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/\.well-known\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/api\.yogidigitalstudio\.in\/api\/v1\/.*/i,
            handler: 'NetworkOnly'
            
          },
          {
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\/.*/i,
            handler: 'NetworkOnly'
          }
        ]
      },
      manifest: {
        name: 'Yogi Digital Studio',
        short_name: 'Yogi Studio',
        description: 'Where art meets emotion.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone'
      }
    })
  ],
  server: {
    host: true
  }
})
