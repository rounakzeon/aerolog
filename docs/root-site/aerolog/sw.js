// StubAtlas used to live at https://rounakzeon.github.io/aerolog/ (as AeroLog). It moved to
// https://rounakzeon.github.io/stubatlas/ when its repository was renamed.
//
// This file belongs in the rounakzeon.github.io repository, at aerolog/sw.js: the address of the
// old app's service worker. Browsers that used the old address keep serving their cached copy of the
// app until that worker changes, so this replacement worker removes the old copy, sends any open
// window to the same page at the new address and unregisters itself. Saved flights stay: they belong
// to the rounakzeon.github.io domain, not to the folder.
//
// It has no fetch handler, so requests go to the network, where the root site's 404.html sends
// /aerolog/… to /stubatlas/…. Copy of docs/root-site/aerolog/sw.js in rounakzeon/stubatlas.

const OLD = '/aerolog/';
const NEW = '/stubatlas/';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        // Only the old copy: other caches on this domain belong to the app at its new address.
        const names = await caches.keys();
        await Promise.all(names.filter((name) => name.includes(OLD)).map((name) => caches.delete(name)));
        await self.clients.claim();
        const windows = await self.clients.matchAll({ type: 'window' });
        await Promise.all(
          windows.map((client) => {
            const url = new URL(client.url);
            if (!url.pathname.startsWith(OLD)) return undefined;
            url.pathname = NEW + url.pathname.slice(OLD.length);
            return client.navigate(url.href).catch(() => undefined);
          })
        );
      } finally {
        await self.registration.unregister();
      }
    })()
  );
});
