/**
 * Forecaster Pro - Development Cache-Purging Passthrough Service Worker
 * Clears any stale Workbox/runtime caches during development without intercepting fetches.
 * Production builds (`npm run build`) replace dist/sw.js with VitePWA's Workbox service worker.
 */
self.addEventListener('install', function() {
  self.skipWaiting();
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    (async function() {
      if ('caches' in self) {
        const keys = await caches.keys();
        await Promise.all(keys.map(function(key) {
          return caches.delete(key);
        }));
      }
      await self.clients.claim();
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      });
      windowClients.forEach(function(client) {
        try {
          client.postMessage({ type: 'FP_SW_PURGED' });
        } catch (_) {}
      });
    })()
  );
});
