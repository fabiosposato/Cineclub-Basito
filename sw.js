// Service worker: tiene in cache l'interfaccia così l'app si apre subito e resta installabile.
// I dati non passano da qui: li sincronizza Firestore con la sua cache offline.
// Quando cambi i file dell'app, aumenta VERSION per far scaricare la versione nuova a tutti.
const VERSION = "cineclub-v1";
const APP_SHELL = [
    "./",
    "./index.html",
    "./css/app.css",
    "./js/app.js",
    "./js/firebase-config.js",
    "./manifest.json",
    "./icons/icon.svg",
    "./icons/icon-192.png",
    "./icons/apple-touch-icon.png"
];
const CDN_HOSTS = ["www.gstatic.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (event) => {
    event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (event) => {
    const { request } = event;
    if (request.method !== "GET") return;
    const url = new URL(request.url);

    // File dell'app: prima la rete (così gli aggiornamenti arrivano subito), cache se offline.
    if (url.origin === self.location.origin) {
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response.ok) {
                        const copy = response.clone();
                        caches.open(VERSION).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => caches.match(request, { ignoreSearch: true })
                    .then((cached) => cached || caches.match("./index.html")))
        );
        return;
    }

    // SDK Firebase e font: versioni fisse, quindi prima la cache.
    if (CDN_HOSTS.includes(url.hostname)) {
        event.respondWith(
            caches.match(request).then((cached) => cached || fetch(request).then((response) => {
                if (response.ok || response.type === "opaque") {
                    const copy = response.clone();
                    caches.open(VERSION).then((cache) => cache.put(request, copy));
                }
                return response;
            }))
        );
    }
    // Tutto il resto (Firestore, Auth) va dritto in rete.
});
