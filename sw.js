// Service worker: tiene in cache l'interfaccia così l'app si apre subito e resta installabile.
// I dati non passano da qui: li sincronizza Firestore con la sua cache offline.
// Quando cambi i file dell'app, aumenta VERSION per far scaricare la versione nuova a tutti.
const VERSION = "cineclub-v21";
// Copertine dei film: cache a parte, che sopravvive agli aggiornamenti dell'app.
const POSTER_CACHE = "cineclub-copertine";
const POSTER_HOST = "image.tmdb.org";
const POSTER_MAX = 150;
const APP_SHELL = [
    "./",
    "./index.html",
    "./css/app.css",
    "./js/app.js",
    "./js/firebase-config.js",
    "./js/tmdb.js",
    "./js/consigliami.js",
    "./js/consigli-logica.js",
    "./js/lista.js",
    "./js/lista-logica.js",
    "./js/notifiche.js",
    "./js/serate.js",
    "./js/serate-logica.js",
    "./js/voti-logica.js",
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
            .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== POSTER_CACHE).map((k) => caches.delete(k))))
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
    // Copertine TMDB: prima la cache, poi la rete. Le risposte opache (immagini da un altro
    // dominio) vanno bene: servono solo a essere mostrate.
    if (url.hostname === POSTER_HOST) {
        event.respondWith(
            caches.open(POSTER_CACHE).then((cache) => cache.match(request).then((cached) => cached || fetch(request).then((response) => {
                if (response.ok || response.type === "opaque") {
                    cache.put(request, response.clone()).then(() => trimPosters(cache)).catch(() => {});
                }
                return response;
            })))
        );
        return;
    }

    // Tutto il resto va dritto in rete: Firestore, Auth e il servizio Cloudflare dei film, le cui
    // risposte dipendono dal token dell'utente (la cache di 24 ore la gestisce il sito).
});

// Tiene al massimo POSTER_MAX copertine: le più vecchie escono per prime.
async function trimPosters(cache) {
    const keys = await cache.keys();
    if (keys.length <= POSTER_MAX) return;
    await Promise.all(keys.slice(0, keys.length - POSTER_MAX).map((k) => cache.delete(k)));
}

// Notifiche push (Firebase Cloud Messaging, messaggi con soli dati): le mostra il service worker.
self.addEventListener("push", (event) => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
    const d = payload.data || payload.notification || payload;
    const title = typeof d.title === "string" && d.title ? d.title : "Cineclub";
    const asks = d.rsvp === "1";
    event.waitUntil(self.registration.showNotification(title, {
        body: typeof d.body === "string" ? d.body : "",
        tag: typeof d.tag === "string" ? d.tag : undefined,
        // Correzione entro pochi minuti: sostituisce la notifica della stessa settimana senza suonare.
        renotify: !!d.tag && d.silent !== "1",
        silent: d.silent === "1",
        icon: "./icons/icon-192.png",
        badge: "./icons/icon-192.png",
        // Data proposta: pulsanti per rispondere senza aprire l'app (Android e computer; su iPhone il
        // tocco apre l'app con il riquadro "Ci sei?").
        actions: asks ? [{ action: "si", title: "✅ Ci sono" }, { action: "no", title: "❌ No" }] : [],
        data: {
            roomId: d.roomId || "", weekId: d.weekId || "", rsvp: asks,
            uid: d.uid || "", date: d.date || "", time: d.time || "", key: d.key || "", api: d.api || ""
        }
    }));
});

// Risposta dai pulsanti: va al servizio con la chiave firmata che c'era nella notifica.
async function quickAnswer(n, answer) {
    const d = n.data || {};
    let text = answer === "si" ? "Ci sei! ✅" : "Risposta salvata: non ci sei";
    try {
        if (!/^https:\/\//.test(d.api)) throw new Error("indirizzo mancante");
        const response = await fetch(`${d.api}/rsvp`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roomId: d.roomId, weekId: d.weekId, uid: d.uid, date: d.date, time: d.time, answer, key: d.key })
        });
        if (response.status === 409) text = "La data è cambiata nel frattempo: apri il Cineclub per rispondere.";
        else if (!response.ok) throw new Error(String(response.status));
        else if ((await response.json().catch(() => ({}))).confirmed) text = "Ci sei! ✅ E la serata è confermata.";
    } catch {
        text = "Risposta non inviata: apri il Cineclub per rispondere.";
    }
    await self.registration.showNotification(n.title, {
        body: text, tag: n.tag || undefined, renotify: false, silent: true,
        icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", data: { roomId: d.roomId, weekId: d.weekId }
    });
}

// Un tocco sulla notifica apre il Cineclub (o lo porta in primo piano se è già aperto). Per una data
// proposta lo apre sul riquadro "Ci sei?" di quella settimana.
self.addEventListener("notificationclick", (event) => {
    const n = event.notification;
    const d = n.data || {};
    n.close();
    if (event.action === "si" || event.action === "no") {
        event.waitUntil(quickAnswer(n, event.action));
        return;
    }
    const target = d.rsvp && d.roomId && d.weekId ? `${self.registration.scope}?rsvp=${encodeURIComponent(`${d.roomId}:${d.weekId}`)}` : self.registration.scope;
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
        const open = list.find((c) => c.url.startsWith(self.registration.scope));
        if (open && "focus" in open) {
            if (d.rsvp) open.postMessage({ type: "rsvp", roomId: d.roomId, weekId: d.weekId });
            return open.focus();
        }
        return self.clients.openWindow(target);
    }));
});
