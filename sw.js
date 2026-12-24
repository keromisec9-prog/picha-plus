self.addEventListener('fetch',e=>{const p=new URL(e.request.url).pathname;if(p==='/market'||p.startsWith('/market/'))e.stopImmediatePropagation()});
self.addEventListener('install',()=>self.skipWaiting());
const CACHE_NAME = 'picha-plus-20261220-101233';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@300;400;500;600&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.7.11/controls.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.7.11/shaka-player.ui.min.js'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(c => Promise.all(APP_SHELL.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function (err) {
        if (u.charAt(0) === '/') throw err; // own files must cache; external fonts/libs are best-effort
      });
    })))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME && k !== 'picha-img-v2' && k !== 'picha-tmdb-v1').map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // TMDB posters/backdrops: stable URLs, CORS-enabled. Cache-first, capped at 600 images.
  if (e.request.destination === 'image' && url.hostname === 'image.tmdb.org') {
    const tkey = url.origin + url.pathname;
    e.respondWith(
      caches.open('picha-tmdb-v1').then(c =>
        c.match(tkey).then(hit => hit || fetch(tkey, { mode: 'cors' }).then(res => {
          if (res.ok) {
            c.put(tkey, res.clone());
            self._tmdbPuts = (self._tmdbPuts || 0) + 1;
            if (self._tmdbPuts % 25 === 0) {
              c.keys().then(ks => { for (let i = 0; i < ks.length - 600; i++) c.delete(ks[i]); });
            }
          }
          return res;
        }).catch(() => fetch(e.request)))
      )
    );
    return;
  }

  // Always network-first for API calls
  if (url.hostname.includes('workers.dev') || url.hostname === 'api.mypicha.uk' || url.hostname.includes('tmdb.org')) {
    return;
  }

  // Posters on B2: presigned URLs change signature every fetch, so cache by path only
  if (e.request.destination === 'image' && url.hostname.includes('backblazeb2.com') && !e.request.headers.has('Range')) {
    const key = url.origin + url.pathname;
    e.respondWith(
      caches.open('picha-img-v1').then(c =>
        c.match(key).then(hit => hit || fetch(e.request.url, { mode: 'cors' }).then(res => {
          if (res.ok) c.put(key, res.clone());
          return res;
        }).catch(() => fetch(e.request)))
      )
    );
    return;
  }

  // Never intercept video/media requests (B2) or any Range-bearing request. The Cache
  // API matches by request URL only, not by Range header — since a single video URL
  // gets reused for every Range sub-request during playback (Shaka and native <video>
  // both do this), caching one range and serving it back for a completely different
  // range silently hands the media pipeline wrong-offset bytes, breaking playback after
  // the first cached chunk. Always go straight to network for these.
  if (url.hostname.includes('backblazeb2.com') || e.request.headers.has('Range')) {
    return;
  }

  // SWR-NAV: open instantly from cache, refresh in background, tell pages when the HTML changed
  const otherPage = /\.html$/.test(url.pathname) && url.pathname !== '/index.html';
  if (!otherPage && (e.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html')) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = (await cache.match('/index.html')) || (await cache.match('/')) || (await caches.match(e.request));
      const sig = r => r ? (r.headers.get('etag') || r.headers.get('last-modified') || r.headers.get('content-length')) : null;
      const refresh = (async () => {
        const res = await fetch(new Request('/index.html', { cache: 'no-cache' }));
        if (res.ok) {
          const changed = !!cached && sig(cached) !== sig(res);
          await cache.put('/index.html', res.clone());
          if (changed) {
            const cl = await self.clients.matchAll({ type: 'window' });
            cl.forEach(c => c.postMessage({ type: 'pp-html-updated' }));
          }
        }
        return res;
      })();
      if (cached) { e.waitUntil(refresh.catch(() => {})); return cached; }
      return refresh.catch(() => new Response('Offline', { status: 503 }));
    })());
    return;
  }

  // Cache-first for app shell
  e.respondWith(
    caches.match(e.request).then(cached => {
      const network = fetch(url.origin === self.location.origin ? new Request(url.href, { cache: 'no-cache' }) : e.request).then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(e.request, clone));
        }
        return res;
      });
      return cached || network;
    })
  );
});

importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCJMclaAgp-fh-FunUxOvuC8VgKoyiF_7A',
  authDomain: 'picha-entertainment.firebaseapp.com',
  projectId: 'picha-entertainment',
  storageBucket: 'picha-entertainment.firebasestorage.app',
  messagingSenderId: '37619691033',
  appId: '1:37619691033:web:25c2443a7286275f44c488',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const { title, body, icon } = payload.notification || {};
  const data = payload.data || {};
  self.registration.showNotification(title || 'Picha+', {
    body: body || 'You have a new notification',
    icon: icon || '/icon-192.png',
    badge: '/icon-192.png',
    data,
    tag: data.tag || 'pichaplus-notif',
    renotify: true,
    actions: [{ action: 'open', title: 'Open' }],
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = data.url || 'https://mypicha.uk';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes('pichaplus') && 'focus' in client) {
          client.postMessage({ type: 'NAVIGATE', url });
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
