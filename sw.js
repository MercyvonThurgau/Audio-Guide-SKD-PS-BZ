/* ==========================================================================
   Service Worker – SKD Audio-Guide (Offline-First PWA)
   Cacht App-Shell, stations.json sowie alle verfügbaren Bild- und MP3-Dateien
   lokal auf dem Smartphone für den zuverlässigen Einsatz im Museumsbau.
   ========================================================================== */

const CACHE_NAME = 'skd-audioguide-v1';

const APP_SHELL_FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './stations.json',
  './manifest.json',
  './images/icon-192.svg',
  './images/icon-512.svg'
];

/**
 * Extrahiert alle in stations.json referenzierten Bild- und MP3-Pfade.
 */
function extractMediaUrls(data) {
  const urls = new Set();
  if (!data || !Array.isArray(data.stations)) return [];

  data.stations.forEach((station) => {
    if (station.image) urls.add('./' + station.image.replace(/^\.\//, ''));
    if (station.basisAudio) {
      if (station.basisAudio.original) urls.add('./' + station.basisAudio.original.replace(/^\.\//, ''));
      if (station.basisAudio.ki) urls.add('./' + station.basisAudio.ki.replace(/^\.\//, ''));
    }
    if (station.deepDives) {
      Object.values(station.deepDives).forEach((dd) => {
        if (dd.secondaryImage) urls.add('./' + dd.secondaryImage.replace(/^\.\//, ''));
        if (dd.audio) {
          if (dd.audio.original) urls.add('./' + dd.audio.original.replace(/^\.\//, ''));
          if (dd.audio.ki) urls.add('./' + dd.audio.ki.replace(/^\.\//, ''));
        }
      });
    }
    if (station.exkurs && Array.isArray(station.exkurs.items)) {
      station.exkurs.items.forEach((item) => {
        if (item.image) urls.add('./' + item.image.replace(/^\.\//, ''));
      });
    }
  });

  return Array.from(urls);
}

/**
 * Cacht eine Liste von Dateien fehlertolerant (404-Platzhalter brechen den Vorgang nicht ab).
 */
async function precacheAllAssets(notifyClient) {
  const cache = await caches.open(CACHE_NAME);
  let mediaUrls = [];

  // 1. App-Shell cachen
  let shellCached = 0;
  for (const url of APP_SHELL_FILES) {
    try {
      const req = new Request(url, { cache: 'reload' });
      const res = await fetch(req);
      if (res && res.ok) {
        await cache.put(url, res.clone());
        shellCached += 1;
      }
    } catch (_) {
      // Fallback: bereits gecachte Datei behalten
    }
  }

  // 2. stations.json laden, um alle Medien-Pfade zu ermitteln
  try {
    const stationsRes = await cache.match('./stations.json') || await fetch('./stations.json');
    if (stationsRes && stationsRes.ok) {
      const data = await stationsRes.clone().json();
      mediaUrls = extractMediaUrls(data);
    }
  } catch (_) {
    mediaUrls = [];
  }

  const total = APP_SHELL_FILES.length + mediaUrls.length;
  let processed = APP_SHELL_FILES.length;
  let mediaCached = 0;
  let missingMedia = 0;

  if (notifyClient) {
    notifyClient({
      type: 'OFFLINE_PROGRESS',
      processed,
      total,
      cached: shellCached,
      missing: 0
    });
  }

  // 3. Alle Bild- und MP3-Dateien einzeln abrufen und speichern
  for (const url of mediaUrls) {
    try {
      const res = await fetch(url);
      if (res && res.ok) {
        await cache.put(url, res.clone());
        mediaCached += 1;
      } else {
        missingMedia += 1;
      }
    } catch (_) {
      missingMedia += 1;
    }
    processed += 1;
    if (notifyClient) {
      notifyClient({
        type: 'OFFLINE_PROGRESS',
        processed,
        total,
        cached: shellCached + mediaCached,
        missing: missingMedia
      });
    }
  }

  const summary = {
    type: 'OFFLINE_DONE',
    total,
    cached: shellCached + mediaCached,
    shellCached,
    mediaCached,
    mediaTotal: mediaUrls.length,
    missing: missingMedia
  };

  if (notifyClient) notifyClient(summary);
  return summary;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheAllAssets(null).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

/**
 * Ermöglicht dem Button „Alle Inhalte für Offline-Nutzung laden“ direktes Auslösen + Fortschritt.
 */
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CACHE_ALL_ASSETS') return;

  const client = event.source;
  const notify = (payload) => {
    if (client && typeof client.postMessage === 'function') {
      client.postMessage(payload);
    }
  };

  event.waitUntil(precacheAllAssets(notify));
});

/**
 * Cache-First-Strategie mit Range-Unterstützung für lokale MP3-Dateien und sauberem Netzwerk-Fallback.
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Prüfen, ob Range-Request (wichtig für Audio-Seeking im Browser)
      const rangeHeader = request.headers.get('range');
      const cached = await cache.match(request, { ignoreSearch: true })
        || await cache.match(url.pathname, { ignoreSearch: true });

      if (cached) {
        if (rangeHeader) {
          return createRangeResponse(cached, rangeHeader);
        }
        return cached;
      }

      try {
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok && networkRes.status === 200) {
          cache.put(request, networkRes.clone());
        }
        return networkRes;
      } catch (_) {
        // Offline-Fallback für Navigation
        if (request.mode === 'navigate') {
          const indexFallback = await cache.match('./index.html');
          if (indexFallback) return indexFallback;
        }
        return new Response('Offline – Datei nicht im lokalen Speicher vorhanden.', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })
  );
});

/**
 * Erzeugt eine HTTP-206-Partial-Content-Antwort aus einer vollständig gecachten MP3-Datei,
 * damit Vor- und Zurückspulen im Audio-Player auch komplett offline auf iOS/Android funktioniert.
 */
async function createRangeResponse(response, rangeHeader) {
  const buffer = await response.arrayBuffer();
  const total = buffer.byteLength;
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);

  if (!match) {
    return new Response(buffer, {
      status: 200,
      headers: response.headers
    });
  }

  const start = match[1] ? parseInt(match[1], 10) : 0;
  const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;

  if (start >= total || start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` }
    });
  }

  const chunk = buffer.slice(start, end + 1);
  const headers = new Headers(response.headers);
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(chunk.byteLength));
  headers.set('Accept-Ranges', 'bytes');

  return new Response(chunk, {
    status: 206,
    statusText: 'Partial Content',
    headers
  });
}
