// Scheda "Consigliami".
//
// Blocco "Per te": consigli automatici per la stanza aperta, senza IA.
//
// Si sbloccano con almeno 2 film proposti dall'utente, visti, di settimane passate e scelti da TMDB.
// Il Worker restituisce fino a 20 candidati (GET /recommendations), il sito li tiene 24 ore sul
// dispositivo per stanza e utente e a ogni disegno toglie i film già presenti nella stanza.
//
// Blocco "Cerca con una descrizione": il testo va al Worker (POST /suggest), che lo passa all'IA e poi
// a TMDB. Al massimo 3 richieste al giorno per utente (le conta il Worker). I risultati restano a
// schermo finché non si cambia scheda e non si salvano da nessuna parte.
import { api, errorMessage, escapeHtml, posterHtml, metaChips, cleanGenres, openMovieSheet, searchEnabled } from "./tmdb.js";
import { MIN_UNLOCK, SHOWN, unlockingWeeks, sourceIds, pickRecommendations, becauseText, exclusionsFor } from "./consigli-logica.js";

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
    setupSuggest();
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
        const c = runtime.shown.get(Number(el.dataset.id)) || suggestState.shown.get(Number(el.dataset.id));
        if (c) openMovieSheet({ tmdbId: c.tmdbId, title: c.title, posterPath: c.posterPath, releaseYear: c.year, genres: c.genres });
    },
    "recs-retry": () => {
        runtime.errorFor = null;
        renderConsigliami();
    }
};

// ---------------------------------------------------------------------------
// Cerca con una descrizione
// ---------------------------------------------------------------------------

const SUGGEST_MIN = 10;
const SUGGEST_MAX = 400;
const DAILY_LIMIT = 3;
const REST_PREFIX = "cineclub_ai_rest_";

const suggestState = { busy: false, shown: new Map() };

// Quanti consigli restano oggi (giorno UTC, come il Worker), ricordato sul dispositivo dopo
// la prima risposta. Prima di allora non lo sappiamo: si mostra il limite.
const restKey = (uid) => `${REST_PREFIX}${uid}_${new Date().toISOString().slice(0, 10)}`;

function readRest() {
    const st = ctx.getState();
    if (!st) return null;
    try {
        const raw = localStorage.getItem(restKey(st.uid));
        return raw === null ? null : Math.max(0, Number.parseInt(raw, 10) || 0);
    } catch {
        return null;
    }
}

function writeRest(n) {
    const st = ctx.getState();
    if (!st || !Number.isInteger(n)) return;
    try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k?.startsWith(`${REST_PREFIX}${st.uid}_`) && k !== restKey(st.uid)) localStorage.removeItem(k);
        }
        localStorage.setItem(restKey(st.uid), String(n));
    } catch { /* storage non disponibile */ }
}

function renderQuota() {
    const el = $("suggest-quota");
    const btn = $("form-suggest")?.querySelector('button[type="submit"]');
    if (!el || !btn) return;
    const rest = readRest();
    el.textContent = rest === null ? `Hai ${DAILY_LIMIT} consigli al giorno`
        : rest === 0 ? `Hai usato i ${DAILY_LIMIT} consigli di oggi`
            : rest === 1 ? "Oggi ti resta 1 consiglio" : `Oggi ti restano ${rest} consigli`;
    if (!suggestState.busy) {
        btn.disabled = rest === 0 || !searchEnabled();
        btn.textContent = rest === 0 ? "Riprova domani" : "Consigliami";
    }
}

function suggestCardsHtml(items) {
    suggestState.shown = new Map(items.map((c) => [c.tmdbId, c]));
    if (!items.length) {
        return messageHtml("Non ho trovato film nuovi con questa descrizione. Prova a dirla in un altro modo.");
    }
    return `<div class="space-y-2.5">${items.map((c) => `
        <button type="button" data-action="open-rec" data-id="${escapeHtml(c.tmdbId)}" class="card flex w-full items-start gap-3 p-3 text-left transition hover:border-zinc-700 focus-visible:outline-2 focus-visible:outline-amber-500">
            ${posterHtml(c.posterPath, c.title, "w185", "h-24 w-16 rounded-lg")}
            <span class="min-w-0 flex-1 space-y-1.5">
                <span class="block text-sm font-extrabold leading-snug text-white">${escapeHtml(c.title)}</span>
                ${metaChips(Number.isInteger(c.year) ? c.year : null, cleanGenres(c.genres))}
                ${c.why ? `<span class="block text-[11px] font-medium text-amber-400">${escapeHtml(c.why)}</span>` : ""}
            </span>
        </button>`).join("")}</div>`;
}

const SUGGEST_ERRORS = {
    rate_limited: "Hai usato i 3 consigli di oggi, riprova domani.",
    ai_quota: "I consigli con descrizione sono esauriti per oggi. Riprova domani.",
    offline: "Sei offline: i consigli con descrizione funzionano solo in rete.",
    bad_request: "Scrivi una descrizione tra 10 e 400 caratteri.",
    upstream: "Il servizio dei consigli non risponde, riprova tra poco: questo tentativo non è stato contato."
};

async function submitSuggest() {
    const st = ctx.getState();
    const textarea = $("suggest-text");
    const results = $("suggest-results");
    const btn = $("form-suggest").querySelector('button[type="submit"]');
    if (!st || suggestState.busy) return;

    const text = textarea.value.replace(/\s+/g, " ").trim();
    if (text.length < SUGGEST_MIN) {
        results.innerHTML = messageHtml(`Scrivi qualcosa in più: almeno ${SUGGEST_MIN} caratteri.`);
        return;
    }
    if (!navigator.onLine) {
        results.innerHTML = messageHtml(SUGGEST_ERRORS.offline);
        return;
    }

    // Esclusioni: tutti i film della stanza, per id e per titolo normalizzato.
    const exclusions = exclusionsFor(st.weeks);
    const payload = {
        text: text.slice(0, SUGGEST_MAX),
        excludeIds: [...exclusions.ids].slice(0, 300),
        excludeTitles: [...exclusions.titles].filter((t) => t.length <= 200).slice(0, 300)
    };

    suggestState.busy = true;
    btn.disabled = true;
    btn.textContent = "Cerco...";
    results.innerHTML = `<p class="animate-pulse text-center text-xs text-zinc-400">Sto cercando i film giusti: può volerci qualche secondo.</p>${loadingHtml()}`;
    try {
        const body = await api("/suggest", { body: payload });
        if (Number.isInteger(body.remainingToday)) writeRest(body.remainingToday);
        results.innerHTML = suggestCardsHtml(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
        if (err.code === "rate_limited") writeRest(0);
        if (Number.isInteger(err.body?.remainingToday)) writeRest(err.body.remainingToday);
        results.innerHTML = messageHtml(escapeHtml(SUGGEST_ERRORS[err.code] || errorMessage(err.code)));
    } finally {
        suggestState.busy = false;
        renderQuota();
    }
}

function setupSuggest() {
    const form = $("form-suggest");
    const textarea = $("suggest-text");
    if (!form || !textarea) return;
    textarea.addEventListener("input", () => {
        $("suggest-count").textContent = `${textarea.value.length}/${SUGGEST_MAX}`;
    });
    form.addEventListener("submit", (e) => {
        e.preventDefault();
        submitSuggest();
    });
}

// Chiamata a ogni apertura della scheda e a ogni cambio di stanza.
export function renderSuggestBox() {
    if (!searchEnabled()) {
        $("suggest-results").innerHTML = messageHtml("I consigli non sono ancora attivi.");
    }
    renderQuota();
}

// Quando si lascia la scheda, i risultati spariscono (non si salvano).
export function clearSuggestResults() {
    if (suggestState.busy) return;
    const results = $("suggest-results");
    if (results) results.innerHTML = "";
    suggestState.shown = new Map();
}
