// Notifiche push del Cineclub.
//
// Ogni utente sceglie quali notifiche ricevere (film proposto, data fissata, film visto) e su quali
// dispositivi. Tutto sta in users/{uid}/notifications/settings: le tre scelte e i token dei
// dispositivi (massimo 10). Quando qualcuno salva una settimana, il sito chiede al servizio
// Cloudflare (POST /notify) di avvisare gli altri membri: è il servizio a controllare cosa è cambiato
// davvero e a mandare le notifiche con Firebase Cloud Messaging.
import { doc, getDoc, setDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { VAPID_KEY } from "./firebase-config.js";
import { api, searchEnabled } from "./tmdb.js";

const KINDS = ["film", "date", "seen"];
const DEFAULTS = { film: true, date: true, seen: false };
const MAX_TOKENS = 10;
const LOCAL_TOKEN = "cineclub_push_token";
const BANNER_UNTIL = "cineclub_notify_banner_until";   // fino a quando non mostrare l'invito (dopo la X)
const BANNER_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

let ctx = { app: null, db: null, getUid: () => null, showToast: () => {} };
let settings = null;          // dati del documento, o null se non esiste
let settingsLoaded = false;   // true dopo la prima lettura (per non mostrare l'invito prima di sapere)
let unsubSettings = null;
let busy = false;

const $ = (id) => document.getElementById(id);

// La libreria di Firebase per le notifiche si scarica solo quando serve (apertura del profilo).
let messagingModule = null;
const fcm = () => (messagingModule ||= import("https://www.gstatic.com/firebasejs/11.6.1/firebase-messaging.js"));

export function initNotifiche(options) {
    ctx = { ...ctx, ...options };
    document.querySelectorAll("[data-notify]").forEach((box) => {
        box.addEventListener("change", () => savePreference(box.dataset.notify, box.checked));
    });
}

const settingsRef = () => doc(ctx.db, "users", ctx.getUid(), "notifications", "settings");

// Chiamata dopo il login: tiene aggiornate le scelte (anche se cambiate da un altro dispositivo).
export function watchNotificationSettings() {
    stopNotificationSettings();
    if (!ctx.getUid()) return;
    unsubSettings = onSnapshot(settingsRef(), (snap) => {
        settings = snap.exists() ? snap.data() : null;
        settingsLoaded = true;
        renderNotifyBox();
    }, () => { /* senza permesso o offline: il riquadro resta com'è */ });
}

export function stopNotificationSettings() {
    if (unsubSettings) unsubSettings();
    unsubSettings = null;
    settings = null;
    settingsLoaded = false;
    const banner = $("notify-banner");
    if (banner) banner.hidden = true;
}

const prefOf = (kind) => (typeof settings?.[kind] === "boolean" ? settings[kind] : DEFAULTS[kind]);
const localToken = () => { try { return localStorage.getItem(LOCAL_TOKEN) || ""; } catch { return ""; } };
const setLocalToken = (t) => { try { t ? localStorage.setItem(LOCAL_TOKEN, t) : localStorage.removeItem(LOCAL_TOKEN); } catch { /* niente */ } };

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;

function enabledHere() {
    const t = localToken();
    return !!t && Array.isArray(settings?.tokens) && settings.tokens.includes(t)
        && typeof Notification !== "undefined" && Notification.permission === "granted";
}

async function supportStatus() {
    if (!VAPID_KEY || !searchEnabled()) return { ok: false, text: "Le notifiche non sono ancora attive." };
    if (isIos() && !isStandalone()) {
        return { ok: false, installFirst: true, text: "Su iPhone le notifiche funzionano solo dall'app installata: tocca Condividi → Aggiungi alla schermata Home, poi apri il Cineclub da lì." };
    }
    let supported = false;
    try { supported = "serviceWorker" in navigator && typeof Notification !== "undefined" && await (await fcm()).isSupported(); } catch { supported = false; }
    if (!supported) return { ok: false, text: "Questo browser non supporta le notifiche." };
    if (Notification.permission === "denied") {
        return { ok: false, text: "Hai bloccato le notifiche per il Cineclub: riattivale dalle impostazioni del browser o del telefono." };
    }
    return { ok: true, text: "" };
}

// --- Invito ad attivarle, in cima all'app ---
// Compare a chi non le ha attive su questo dispositivo; con la X sparisce per 30 giorni.
// Non compare se il browser non le supporta o se sono state bloccate (lì un tasto non servirebbe).

const bannerSnoozed = () => {
    try { return Number(localStorage.getItem(BANNER_UNTIL) || 0) > Date.now(); } catch { return false; }
};

async function renderBanner(support) {
    const banner = $("notify-banner");
    if (!banner) return;
    const show = settingsLoaded && !!ctx.getUid() && !bannerSnoozed() && !enabledHere() && !busy
        && (support.ok || support.installFirst);
    banner.hidden = !show;
    if (!show) return;
    $("notify-banner-text").textContent = support.installFirst
        ? "Su iPhone funzionano dall'app installata: tocca Condividi → Aggiungi alla schermata Home, apri il Cineclub da lì e attivale."
        : "Così sai subito quando c'è un film proposto o una serata da confermare.";
    $("notify-banner-btn").hidden = !support.ok;
}

function closeBanner() {
    try { localStorage.setItem(BANNER_UNTIL, String(Date.now() + BANNER_SNOOZE_MS)); } catch { /* niente */ }
    $("notify-banner").hidden = true;
}

export async function renderNotifyBox() {
    const support = await supportStatus();
    renderBanner(support);
    const status = $("notify-status");
    const button = $("notify-toggle");
    if (!status || !button) return;
    KINDS.forEach((k) => {
        const box = document.querySelector(`[data-notify="${k}"]`);
        if (box) box.checked = prefOf(k);
    });
    if (busy) return;
    if (!support.ok) {
        status.textContent = support.text;
        button.hidden = true;
        return;
    }
    button.hidden = false;
    button.disabled = false;
    if (enabledHere()) {
        status.textContent = "✅ Attive su questo dispositivo.";
        button.textContent = "Disattiva su questo dispositivo";
    } else {
        status.textContent = "Spente su questo dispositivo.";
        button.textContent = "Attiva su questo dispositivo";
    }
}

async function savePreference(kind, value) {
    try {
        await setDoc(settingsRef(), { [kind]: value, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
        ctx.showToast("Non sono riuscito a salvare la scelta. Riprova.");
        renderNotifyBox();
    }
}

async function currentTokens() {
    const snap = await getDoc(settingsRef());
    const tokens = snap.exists() && Array.isArray(snap.data().tokens) ? snap.data().tokens : [];
    return tokens.filter((t) => typeof t === "string");
}

async function enable() {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
        ctx.showToast("Senza il permesso del browser le notifiche non possono arrivare.");
        return;
    }
    const registration = await navigator.serviceWorker.ready;
    const { getMessaging, getToken } = await fcm();
    const token = await getToken(getMessaging(ctx.app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
    if (!token) throw new Error("token vuoto");
    // Il token di questo dispositivo in fondo; i più vecchi escono se sono più di 10.
    const tokens = [...(await currentTokens()).filter((t) => t !== token && t !== localToken()), token].slice(-MAX_TOKENS);
    const prefs = Object.fromEntries(KINDS.map((k) => [k, prefOf(k)]));
    await setDoc(settingsRef(), { ...prefs, tokens, updatedAt: serverTimestamp() }, { merge: true });
    setLocalToken(token);
    ctx.showToast("Notifiche attive su questo dispositivo 🔔");
}

async function disable() {
    const token = localToken();
    try {
        const { getMessaging, deleteToken } = await fcm();
        await deleteToken(getMessaging(ctx.app));
    } catch { /* il token resta solo da togliere dall'elenco */ }
    const tokens = (await currentTokens()).filter((t) => t !== token);
    await setDoc(settingsRef(), { tokens, updatedAt: serverTimestamp() }, { merge: true });
    setLocalToken("");
    ctx.showToast("Notifiche spente su questo dispositivo.");
}

async function toggle(fromBanner = false) {
    if (busy) return;
    busy = true;
    const button = $("notify-toggle");
    button.disabled = true;
    button.textContent = "Un momento...";
    const bannerButton = $("notify-banner-btn");
    if (fromBanner && bannerButton) bannerButton.disabled = true;
    try {
        if (fromBanner) {
            if (!enabledHere()) await enable();
        } else if (enabledHere()) await disable();
        else await enable();
    } catch (err) {
        console.error(err);
        ctx.showToast("Non sono riuscito ad attivare le notifiche. Riprova tra poco.");
    } finally {
        busy = false;
        if (bannerButton) bannerButton.disabled = false;
        renderNotifyBox();
    }
}

// Cosa è cambiato in un salvataggio, dal punto di vista delle notifiche.
export function changedKinds(before, after) {
    const kinds = [];
    if (after.movieTitle && after.movieTitle !== (before.movieTitle || "")) kinds.push("film");
    if (after.eventDate && (after.eventDate !== (before.eventDate || "") || (after.eventTime || "") !== (before.eventTime || ""))) kinds.push("date");
    if (after.status === "visto" && before.status !== "visto") kinds.push("seen");
    if (after.dateStatus === "confermata" && before.dateStatus !== "confermata" && after.eventDate) kinds.push("confirmed");
    return kinds;
}

// Dopo un salvataggio riuscito: il servizio avvisa gli altri. Se non riesce, pazienza: il salvataggio
// è già fatto e non va disturbato.
export function notifyOthers(roomId, weekId, kinds) {
    if (!kinds.length || !searchEnabled() || !navigator.onLine) return;
    api("/notify", { body: { roomId, weekId, kinds } }).catch(() => {});
}

export const notificheActions = {
    "notify-toggle": () => toggle(),
    "notify-banner-enable": () => toggle(true),
    "notify-banner-close": () => closeBanner()
};
