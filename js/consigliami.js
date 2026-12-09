// Scheda "Consigliami", blocco "Per te": consigli automatici per la stanza aperta, senza IA.
//
// Si sbloccano con almeno 2 film proposti dall'utente, visti, di settimane passate e scelti da TMDB.
// Il Worker restituisce fino a 20 candidati (GET /recommendations), il sito li tiene 24 ore sul
// dispositivo per stanza e utente e a ogni disegno toglie i film già presenti nella stanza.
import { api, errorMessage, escapeHtml, posterHtml, metaChips, cleanGenres, openMovieSheet, searchEnabled } from "./tmdb.js";
import { MIN_UNLOCK, SHOWN, unlockingWeeks, sourceIds, pickRecommendations, becauseText } from "./consigli-logica.js";

// Il numero cambia quando cambia il modo di scegliere i consigli: le copie vecchie si ignorano.
const CACHE_PREFIX = "cineclub_consigli2_";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let ctx = {
    getState: () => null        // () => { roomId, uid, weeks, currentMonday } della stanza aperta
};

const runtime = {
    inflight: null,             // firma della richiesta in corso
    errorFor: null,             // firma dell'ultima richiesta fallita
    errorCode: "",
    refetchedFor: null,         // firma già richiesta di nuovo perché restavano meno di 3 consigli
    shown: new Map()            // tmdbId -> consiglio mostrato (per aprire la scheda)
};

const $ = (id) => document.getElementById(id);

export function initConsigliami(options) {
    ctx = { ...ctx, ...options };
}

// --- Cache sul dispositivo ------------------------------------------------------

const cacheKey = (roomId, uid) => `${CACHE_PREFIX}${roomId}_${uid}`;

function readCache(key, ids) {
    try {
        const entry = JSON.parse(localStorage.getItem(key) || "null");
        if (!entry || !Array.isArray(entry.items) || entry.ids !== ids.join(",")) return null;
        return { items: entry.items, fresh: Date.now() - entry.t < CACHE_TTL_MS };
    } catch {
        return null;
    }
}

function writeCache(key, ids, items) {
    try {
        localStorage.setItem(key, JSON.stringify({ t: Date.now(), ids: ids.join(","), items }));
    } catch { /* storage pieno o non disponibile */ }
}

// --- Rete ---------------------------------------------------------------------------

async function load(signature, key, ids) {
    if (runtime.inflight === signature) return;
    runtime.inflight = signature;
    runtime.errorFor = null;
    try {
        const body = await api(`/recommendations?ids=${ids.join(",")}`);
        writeCache(key, ids, Array.isArray(body.items) ? body.items : []);
    } catch (err) {
        runtime.errorFor = signature;
        runtime.errorCode = err.code || "";
    } finally {
        runtime.inflight = null;
        renderConsigliami();
    }
}

// --- Disegno ------------------------------------------------------------------------

function messageHtml(text, extra = "") {
    return `<div class="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/50 p-4 text-center">
        <p class="text-xs leading-relaxed text-zinc-300">${text}</p>${extra}
    </div>`;
}

function progressHtml(count) {
    const missing = MIN_UNLOCK - count;
    const seen = count === 1 ? "1 film guardato proposto" : `${count} film guardati proposti`;
    return messageHtml(
        `Hai ${seen} da te: ${missing === 1 ? "ne manca 1" : `ne mancano ${missing}`}.`,
        `<p class="text-[11px] leading-relaxed text-zinc-500">Contano i film che hai proposto scegliendoli dalla ricerca, segnati <strong class="text-zinc-400">Visto ✓</strong>, delle settimane già passate.</p>`
    );
}

const loadingHtml = () => `
    <div class="space-y-2.5" aria-busy="true">
        ${[0, 1, 2].map(() => `
        <div class="card flex animate-pulse items-start gap-3 p-3">
            <div class="h-24 w-16 shrink-0 rounded-lg bg-zinc-800"></div>
            <div class="flex-1 space-y-2 pt-1"><div class="h-3.5 w-2/3 rounded bg-zinc-800"></div><div class="h-3 w-1/3 rounded bg-zinc-800"></div></div>
        </div>`).join("")}
        <p class="sr-only">Carico i consigli...</p>
    </div>`;

function itemsHtml(items, unlocking) {
    runtime.shown = new Map(items.map((c) => [c.tmdbId, c]));
    if (!items.length) {
        return messageHtml("Avete già in calendario tutti i film consigliati. Ne arriveranno altri dopo le prossime serate.");
    }
    return `<div class="space-y-2.5">${items.map((c) => {
        const why = becauseText(c, unlocking);
        return `
        <button type="button" data-action="open-rec" data-id="${escapeHtml(c.tmdbId)}" class="card flex w-full items-start gap-3 p-3 text-left transition hover:border-zinc-700 focus-visible:outline-2 focus-visible:outline-amber-500">
            ${posterHtml(c.posterPath, c.title, "w185", "h-24 w-16 rounded-lg")}
            <span class="min-w-0 flex-1 space-y-1.5">
                <span class="block text-sm font-extrabold leading-snug text-white">${escapeHtml(c.title)}</span>
                ${metaChips(Number.isInteger(c.year) ? c.year : null, cleanGenres(c.genres))}
                ${why ? `<span class="block text-[11px] font-medium text-amber-400">${escapeHtml(why)}</span>` : ""}
            </span>
        </button>`;
    }).join("")}</div>`;
}

export function renderConsigliami() {
    const el = $("recs-for-you");
    const st = ctx.getState();
    if (!el || !st) return;

    const unlocking = unlockingWeeks(st.weeks, st.uid, st.currentMonday);
    if (unlocking.length < MIN_UNLOCK) {
        el.innerHTML = progressHtml(unlocking.length);
        return;
    }
    if (!searchEnabled()) {
        el.innerHTML = messageHtml("I consigli non sono ancora attivi.");
        return;
    }

    const ids = sourceIds(unlocking);
    const key = cacheKey(st.roomId, st.uid);
    const signature = `${key}|${ids.join(",")}`;
    const cached = readCache(key, ids);
    const online = navigator.onLine;

    if (cached) {
        const picked = pickRecommendations(cached.items, st.weeks, SHOWN);
        // Restano meno di 3 consigli: una nuova richiesta, ignorando la cache (una volta sola).
        if (picked.length < SHOWN && online && runtime.refetchedFor !== signature) {
            runtime.refetchedFor = signature;
            load(signature, key, ids);
        } else if (!cached.fresh && online && runtime.errorFor !== signature) {
            load(signature, key, ids);
        }
        el.innerHTML = itemsHtml(picked, unlocking);
        return;
    }

    if (!online) {
        el.innerHTML = messageHtml("Sei offline: i consigli arrivano quando torni in rete.");
        return;
    }
    if (runtime.errorFor === signature) {
        el.innerHTML = messageHtml(
            escapeHtml(errorMessage(runtime.errorCode)),
            `<button type="button" data-action="recs-retry" class="btn-secondary py-1.5 text-amber-400">Riprova</button>`
        );
        return;
    }
    el.innerHTML = loadingHtml();
    load(signature, key, ids);
}

export const consigliamiActions = {
    "open-rec": (el) => {
        const c = runtime.shown.get(Number(el.dataset.id));
        if (c) openMovieSheet({ tmdbId: c.tmdbId, title: c.title, posterPath: c.posterPath, releaseYear: c.year, genres: c.genres });
    },
    "recs-retry": () => {
        runtime.errorFor = null;
        renderConsigliami();
    }
};
