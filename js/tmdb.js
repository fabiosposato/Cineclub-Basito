// TMDB nel Cineclub: ricerca del film nel modale della settimana, copertine e scheda film.
//
// Il sito non parla mai con TMDB direttamente: chiama il servizio Cloudflare (worker/index.js)
// all'indirizzo WORKER_URL, con l'ID token Firebase dell'utente. Il token TMDB resta su Cloudflare.
// Tutto quello che arriva da TMDB passa da escapeHtml prima di finire nell'HTML.
import { WORKER_URL } from "./firebase-config.js";

const IMAGE_BASE = "https://image.tmdb.org/t/p/";
// Stessa regola di firestore.rules: si salva e si mostra solo un percorso TMDB, mai un indirizzo.
const POSTER_PATH_RE = /^\/[A-Za-z0-9_-]{5,60}\.(jpg|png)$/;
const SEARCH_DELAY_MS = 300;
const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_RESULTS = 6;
const DETAILS_PREFIX = "cineclub_tmdb_movie_";
const DETAILS_TTL_MS = 24 * 60 * 60 * 1000;
const DETAILS_MAX_ENTRIES = 80;
const DETAILS_WAIT_ON_SAVE_MS = 2500;
const POSTER_SIZES = { w92: [32, 48], w185: [64, 96], w342: [112, 168] };

let ctx = {
    getToken: async () => null,     // (forceRefresh) => ID token Firebase
    getWeek: () => null,            // (weekId) => settimana della stanza aperta
    getRoomId: () => "",            // () => stanza aperta
    clubSeen: () => "",             // (tmdbId, weekId) => "sett. 3 (giovedì 5 marzo)" se il club l'ha già visto, altrimenti ""
    openModal: () => {},
    closeModal: () => {}
};

const $ = (id) => document.getElementById(id);

export function initTmdb(options) {
    ctx = { ...ctx, ...options };
    setupSearch();
    // Copertina che non si carica (offline e mai vista): al suo posto il segnaposto.
    document.addEventListener("error", (e) => {
        const img = e.target;
        if (img?.tagName === "IMG" && img.dataset.poster !== undefined) {
            img.outerHTML = placeholderHtml(img.alt, img.dataset.poster);
        }
    }, true);
}

export const searchEnabled = () => !!WORKER_URL;

// Indirizzo del servizio senza barra finale. Se manca "https://", lo aggiungo: senza, il browser
// lo leggerebbe come un percorso del sito e la ricerca non partirebbe.
function workerBase() {
    const url = WORKER_URL.trim().replace(/\/+$/, "");
    return /^https?:\/\//.test(url) ? url : `https://${url}`;
}

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

export function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

const validTmdbId = (v) => Number.isInteger(v) && v > 0 && v <= 2147483647;
const validYear = (v) => (Number.isInteger(v) && v >= 1888 && v <= 2100 ? v : null);
const cleanPosterPath = (v) => (typeof v === "string" && POSTER_PATH_RE.test(v) ? v : "");

// Fino a 5 generi, stringhe di massimo 30 caratteri (lo controllano anche le regole Firestore).
export function cleanGenres(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter((g) => typeof g === "string" && g.trim())
        .map((g) => g.trim().slice(0, 30))
        .slice(0, 5);
}

export function posterUrl(path, size = "w185") {
    const clean = cleanPosterPath(path);
    return clean ? `${IMAGE_BASE}${size}${clean}` : "";
}

const FILM_ICON = `<svg class="h-1/3 w-1/2" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M7 4v16M17 4v16M2 9h5M17 9h5M2 15h5M17 15h5"/></svg>`;

function placeholderHtml(title, cls) {
    return `<div class="flex shrink-0 items-center justify-center bg-zinc-800 text-zinc-600 ${cls}" role="img" aria-label="${escapeHtml(title)}: copertina non disponibile">${FILM_ICON}</div>`;
}

// Copertina con dimensioni fisse (il layout non salta mentre carica), oppure un segnaposto.
export function posterHtml(path, title, size, cls) {
    const url = posterUrl(path, size);
    if (!url) return placeholderHtml(title, cls);
    const [w, h] = POSTER_SIZES[size] || POSTER_SIZES.w185;
    return `<img src="${url}" alt="${escapeHtml(title)}" width="${w}" height="${h}" loading="lazy" decoding="async" data-poster="${escapeHtml(cls)}" class="shrink-0 bg-zinc-800 object-cover ${cls}">`;
}

// Miniatura w92 per l'intestazione dei voti e le righe della classifica.
export function thumbHtml(week) {
    return posterHtml(week.posterPath, week.movieTitle, "w92", "h-12 w-8 rounded-md");
}

const chip = (text) => `<span class="rounded-md border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">${escapeHtml(text)}</span>`;

export function metaChips(year, genres) {
    const items = [year ? chip(year) : "", ...genres.map(chip)].join("");
    return items ? `<div class="flex flex-wrap gap-1">${items}</div>` : "";
}

function formatRuntime(minutes) {
    if (!minutes) return "";
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

// ---------------------------------------------------------------------------
// Chiamate al servizio Cloudflare
// ---------------------------------------------------------------------------

class ApiError extends Error {
    constructor(code, status = 0, body = null) {
        super(code);
        this.code = code;
        this.status = status;
        this.body = body;
    }
}

const ERROR_MESSAGES = {
    unauthorized: "Sessione scaduta: esci e rientra.",
    bad_request: "Richiesta non valida.",
    not_found: "Film non trovato su TMDB.",
    forbidden_origin: "Il servizio dei film non accetta questo indirizzo.",
    rate_limited: "Hai usato i 3 consigli di oggi, riprova domani.",
    ai_quota: "I consigli con descrizione sono esauriti per oggi.",
    upstream: "TMDB non risponde, riprova tra poco.",
    network: "Il servizio dei film non risponde.",
    offline: "Sei offline.",
    disabled: "La ricerca dei film non è ancora attiva."
};

export const errorMessage = (code) => ERROR_MESSAGES[code] || "Qualcosa è andato storto. Riprova.";

// GET di default; con `body` diventa una POST in JSON.
export async function api(path, { signal, body: payload } = {}, retried = false) {
    if (!WORKER_URL) throw new ApiError("disabled");
    if (!navigator.onLine) throw new ApiError("offline");
    const token = await ctx.getToken(retried);
    if (!token) throw new ApiError("unauthorized");

    let response;
    try {
        response = await fetch(`${workerBase()}${path}`, payload === undefined
            ? { headers: { Authorization: `Bearer ${token}` }, signal }
            : {
                method: "POST",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal
            });
    } catch (err) {
        if (err.name === "AbortError") throw err;
        throw new ApiError(navigator.onLine ? "network" : "offline");
    }
    let body = null;
    try { body = await response.json(); } catch { /* corpo vuoto o non JSON */ }
    // Token appena scaduto: lo rinnovo una volta e riprovo.
    if (response.status === 401 && !retried) return api(path, { signal, body: payload }, true);
    if (!response.ok) throw new ApiError(body?.error || "upstream", response.status, body);
    return body || {};
}

// Dettagli del film tenuti sul dispositivo per 24 ore.
function readDetails(id) {
    try {
        const raw = localStorage.getItem(DETAILS_PREFIX + id);
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (!entry?.data || entry.data.id !== id) return null;
        // I dettagli salvati prima del trailer si riscaricano una volta, per prenderlo.
        return { data: entry.data, fresh: Date.now() - entry.t < DETAILS_TTL_MS && "trailer" in entry.data };
    } catch {
        return null;
    }
}

function writeDetails(id, data) {
    try {
        localStorage.setItem(DETAILS_PREFIX + id, JSON.stringify({ t: Date.now(), data }));
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k?.startsWith(DETAILS_PREFIX)) keys.push(k);
        }
        if (keys.length > DETAILS_MAX_ENTRIES) {
            keys
                .map((k) => {
                    try { return { k, t: JSON.parse(localStorage.getItem(k)).t || 0 }; } catch { return { k, t: 0 }; }
                })
                .sort((a, b) => a.t - b.t)
                .slice(0, keys.length - DETAILS_MAX_ENTRIES)
                .forEach(({ k }) => localStorage.removeItem(k));
        }
    } catch { /* storage pieno o non disponibile: pazienza */ }
}

export async function fetchMovieDetails(id, { allowStale = false } = {}) {
    const cached = readDetails(id);
    if (cached?.fresh) return cached.data;
    if (cached && allowStale && !navigator.onLine) return cached.data;
    try {
        const body = await api(`/movie/${id}`);
        if (!body.movie || body.movie.id !== id) throw new ApiError("upstream");
        writeDetails(id, body.movie);
        return body.movie;
    } catch (err) {
        if (cached && allowStale) return cached.data;
        throw err;
    }
}

// ---------------------------------------------------------------------------
// Ricerca nel modale della settimana
// ---------------------------------------------------------------------------

const search = {
    selection: null,      // { tmdbId, title, originalTitle, posterPath, releaseYear, genres } oppure null
    results: [],
    active: -1,
    open: false,
    timer: null,
    controller: null,
    details: null         // promessa dei dettagli (generi) del film appena scelto
};

function setupSearch() {
    const input = $("edit-week-movie");
    const list = $("movie-results");
    if (!input || !list) return;
    input.addEventListener("input", onSearchInput);
    input.addEventListener("keydown", onSearchKeydown);
    input.addEventListener("blur", () => setTimeout(closeList, 150));
    // Il tocco su un risultato non deve togliere il focus al campo prima della scelta.
    list.addEventListener("mousedown", (e) => e.preventDefault());
    list.addEventListener("click", (e) => {
        const option = e.target.closest("[data-index]");
        if (option) choose(Number(option.dataset.index));
    });
}

function setStatus(text) {
    $("movie-search-status").textContent = text;
}

function cancelPending() {
    clearTimeout(search.timer);
    search.timer = null;
    if (search.controller) search.controller.abort();
    search.controller = null;
}

function closeList() {
    search.open = false;
    search.active = -1;
    const input = $("edit-week-movie");
    $("movie-results").hidden = true;
    $("movie-results").innerHTML = "";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
}

function renderList() {
    const input = $("edit-week-movie");
    const list = $("movie-results");
    const query = input.value.trim();
    if (!query) {
        closeList();
        return;
    }
    const rows = search.results.map((r, i) => {
        const sub = [r.year, r.originalTitle && r.originalTitle !== r.title ? r.originalTitle : ""].filter(Boolean).join(" · ");
        return `
        <li id="movie-opt-${i}" role="option" data-index="${i}" aria-selected="${i === search.active}"
            class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-zinc-800 aria-selected:bg-zinc-700/80">
            ${posterHtml(r.posterPath, r.title, "w92", "h-12 w-8 rounded-md")}
            <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-white">${escapeHtml(r.title)}</span>
                ${sub ? `<span class="block truncate text-[11px] text-zinc-400">${escapeHtml(sub)}</span>` : ""}
            </span>
        </li>`;
    });
    const freeIndex = search.results.length;
    rows.push(`
        <li id="movie-opt-${freeIndex}" role="option" data-index="${freeIndex}" aria-selected="${freeIndex === search.active}"
            class="flex min-h-11 cursor-pointer items-center gap-2 border-t border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 aria-selected:bg-zinc-700/80">
            <span aria-hidden="true">✏️</span><span class="min-w-0 truncate">Usa «${escapeHtml(query)}» come titolo libero</span>
        </li>`);
    list.innerHTML = rows.join("");
    list.hidden = false;
    search.open = true;
    input.setAttribute("aria-expanded", "true");
    if (search.active >= 0) {
        input.setAttribute("aria-activedescendant", `movie-opt-${search.active}`);
        $(`movie-opt-${search.active}`)?.scrollIntoView({ block: "nearest" });
    } else {
        input.removeAttribute("aria-activedescendant");
    }
}

function onSearchInput() {
    const query = $("edit-week-movie").value.trim();
    // Titolo cambiato a mano: i dati TMDB del film scelto prima non valgono più.
    if (search.selection && query !== search.selection.title) search.selection = null;
    cancelPending();
    if (!searchEnabled()) return;

    search.results = [];
    search.active = -1;
    if (query.length < SEARCH_MIN_CHARS) {
        setStatus("");
        closeList();
        return;
    }
    if (!navigator.onLine) {
        setStatus("Sei offline: puoi usare il testo come titolo libero.");
        renderList();
        return;
    }
    setStatus("Cerco...");
    search.timer = setTimeout(() => runSearch(query), SEARCH_DELAY_MS);
}

async function runSearch(query) {
    cancelPending();
    const controller = new AbortController();
    search.controller = controller;
    try {
        const body = await api(`/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (controller.signal.aborted || $("edit-week-movie").value.trim() !== query) return;
        search.results = (body.results || []).slice(0, SEARCH_MAX_RESULTS);
        search.active = -1;
        setStatus(search.results.length
            ? `${search.results.length} ${search.results.length === 1 ? "film trovato" : "film trovati"}`
            : "Nessun film trovato: puoi usare il testo come titolo libero.");
        renderList();
    } catch (err) {
        if (err.name === "AbortError") return;
        if ($("edit-week-movie").value.trim() !== query) return;
        search.results = [];
        setStatus(`${errorMessage(err.code)} Puoi usare il testo come titolo libero.`);
        renderList();
    } finally {
        if (search.controller === controller) search.controller = null;
    }
}

function onSearchKeydown(e) {
    const count = search.results.length + 1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!searchEnabled()) return;
        e.preventDefault();
        if (!search.open) {
            const query = $("edit-week-movie").value.trim();
            if (query.length >= SEARCH_MIN_CHARS) runSearch(query);
            return;
        }
        search.active = e.key === "ArrowDown"
            ? (search.active + 1) % count
            : (search.active <= 0 ? count - 1 : search.active - 1);
        renderList();
    } else if (e.key === "Enter") {
        if (!search.open) return;
        e.preventDefault();
        if (search.active >= 0) choose(search.active);
        else closeList();
    } else if (e.key === "Escape") {
        if (!search.open) return;
        // Esc chiude solo l'elenco, non tutto il modale.
        e.preventDefault();
        e.stopPropagation();
        closeList();
    } else if (e.key === "Tab") {
        closeList();
    }
}

function choose(index) {
    if (index >= 0 && index < search.results.length) {
        pick(search.results[index]);
        return;
    }
    // Titolo libero: niente dati TMDB.
    search.selection = null;
    cancelPending();
    closeList();
    setStatus("Titolo libero: senza copertina né scheda film.");
}

// "Già visto": il club l'ha visto in una serata passata, e quante persone l'hanno già visto (solo il numero).
const seenInfo = { id: 0, club: "", count: 0 };

function loadSeenInfo(id) {
    seenInfo.id = id;
    seenInfo.count = 0;
    try { seenInfo.club = ctx.clubSeen(id, $("edit-week-id")?.value || "") || ""; } catch { seenInfo.club = ""; }
    const roomId = ctx.getRoomId();
    if (!roomId || !searchEnabled() || !navigator.onLine) return;
    api("/seen-count", { body: { roomId, tmdbId: id } })
        .then((res) => {
            if (seenInfo.id !== id || !Number.isInteger(res.count)) return;
            seenInfo.count = res.count;
            if (search.selection?.tmdbId === id && !$("movie-picked").hidden) showPicked();
        })
        .catch(() => { /* senza il numero resta solo l'avviso del club */ });
}

function seenNoteHtml(id) {
    if (seenInfo.id !== id) return "";
    const lines = [];
    if (seenInfo.club) lines.push(`🎬 Il club l'ha già visto: ${escapeHtml(seenInfo.club)}`);
    if (seenInfo.count > 0) lines.push(`👀 ${seenInfo.count === 1 ? "1 persona l'ha già visto" : `${seenInfo.count} persone l'hanno già visto`}`);
    return lines.length ? `<p class="mt-2 space-y-0.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-sky-200">${lines.join("<br>")}</p>` : "";
}

function pick(result) {
    cancelPending();
    closeList();
    search.selection = {
        tmdbId: result.id,
        title: result.title,
        originalTitle: result.originalTitle || "",
        posterPath: cleanPosterPath(result.posterPath),
        releaseYear: validYear(result.year),
        genres: []
    };
    $("edit-week-movie").value = result.title;
    setStatus("");
    loadSeenInfo(result.id);
    showPicked();
    // I generi arrivano dai dettagli: li chiedo subito, così sono pronti quando si salva.
    const id = result.id;
    search.details = fetchMovieDetails(id)
        .then((movie) => {
            const sel = search.selection;
            if (!sel || sel.tmdbId !== id) return;
            sel.genres = cleanGenres(movie.genres);
            if (!sel.posterPath) sel.posterPath = cleanPosterPath(movie.posterPath);
            if (!sel.releaseYear) sel.releaseYear = validYear(movie.year);
            if (!$("movie-picked").hidden) showPicked();
        })
        .catch(() => { /* senza generi: pazienza */ });
}

function showPicked() {
    const sel = search.selection;
    const picked = $("movie-picked");
    picked.innerHTML = `
        <div class="flex items-center gap-3 rounded-xl border border-zinc-700 bg-zinc-800/70 p-2.5">
            ${posterHtml(sel.posterPath, sel.title, "w185", "h-21 w-14 rounded-lg")}
            <div class="min-w-0 flex-1 space-y-1">
                <p class="text-sm font-bold leading-tight text-white">${escapeHtml(sel.title)}</p>
                ${metaChips(sel.releaseYear, sel.genres)}
            </div>
            <button type="button" data-action="movie-change" class="btn-secondary shrink-0 py-1.5">Cambia film</button>
        </div>
        ${seenNoteHtml(sel.tmdbId)}`;
    picked.hidden = false;
    $("movie-search").hidden = true;
}

function showSearchField() {
    $("movie-picked").hidden = true;
    $("movie-picked").innerHTML = "";
    $("movie-search").hidden = false;
}

function changeMovie() {
    showSearchField();
    const input = $("edit-week-movie");
    input.value = search.selection?.title || input.value;
    input.focus();
    input.select();
    const query = input.value.trim();
    if (searchEnabled() && query.length >= SEARCH_MIN_CHARS) runSearch(query);
}

// Scelta di un film da fuori (per esempio dalla propria lista), come se fosse un risultato della ricerca.
export function pickMovie(result) {
    if (!result || !validTmdbId(result.id) || !result.title) return;
    showSearchField();
    pick(result);
}

// Titolo libero scelto da fuori (un film della lista non trovato su TMDB): niente copertina né scheda.
export function pickFreeTitle(title) {
    const clean = String(title || "").trim().slice(0, 200);
    if (!clean) return;
    cancelPending();
    closeList();
    showSearchField();
    search.selection = null;
    search.details = null;
    $("edit-week-movie").value = clean;
    setStatus("Titolo libero dalla tua lista: senza copertina né scheda film.");
}

// Chiamata all'apertura del modale della settimana.
export function setMovieField(week) {
    cancelPending();
    closeList();
    search.results = [];
    search.details = null;
    setStatus("");
    const input = $("edit-week-movie");
    input.placeholder = searchEnabled() ? "Cerca un film: Dune, Parasite, Pulp Fiction..." : "Es. Pulp Fiction, Dune, Parasite...";

    if (validTmdbId(week.tmdbId) && week.movieTitle) {
        search.selection = {
            tmdbId: week.tmdbId,
            title: week.movieTitle,
            originalTitle: "",
            posterPath: cleanPosterPath(week.posterPath),
            releaseYear: validYear(week.releaseYear),
            genres: cleanGenres(week.genres)
        };
        input.value = week.movieTitle;
        loadSeenInfo(week.tmdbId);
        showPicked();
    } else {
        search.selection = null;
        input.value = week.movieTitle || "";
        showSearchField();
    }
}

// Aspetta (poco) i generi del film appena scelto, prima di salvare.
export function movieFieldReady() {
    if (!search.details) return Promise.resolve();
    return Promise.race([search.details, new Promise((resolve) => setTimeout(resolve, DETAILS_WAIT_ON_SAVE_MS))]);
}

// Titolo e campi TMDB da salvare sulla settimana.
// Con un film scelto: i quattro campi. Con un titolo libero: i campi si svuotano, ma solo se la
// settimana li aveva già (così le settimane vecchie restano come sono).
export function readMovieField(week) {
    const sel = search.selection;
    const pickedVisible = !$("movie-picked").hidden;
    const movieTitle = String(pickedVisible && sel ? sel.title : $("edit-week-movie").value).trim().slice(0, 200);
    if (sel && movieTitle && movieTitle === sel.title.trim()) {
        return {
            movieTitle,
            fields: {
                tmdbId: sel.tmdbId,
                posterPath: cleanPosterPath(sel.posterPath),
                releaseYear: validYear(sel.releaseYear),
                genres: cleanGenres(sel.genres)
            }
        };
    }
    const hadTmdb = ["tmdbId", "posterPath", "releaseYear", "genres"].some((k) => week && k in week);
    return {
        movieTitle,
        fields: hadTmdb ? { tmdbId: null, posterPath: "", releaseYear: null, genres: [] } : {}
    };
}

// ---------------------------------------------------------------------------
// Card della settimana
// ---------------------------------------------------------------------------

// Copertina a sinistra, titolo, anno e generi. Con un film TMDB tutta l'area apre la scheda film.
export function weekMovieHtml(week) {
    const hasTmdb = validTmdbId(week.tmdbId);
    const inner = `
        ${posterHtml(week.posterPath, week.movieTitle, "w185", "h-24 w-16 rounded-lg")}
        <span class="min-w-0 flex-1 space-y-1.5">
            <span class="block text-base font-extrabold leading-snug tracking-tight text-white">${escapeHtml(week.movieTitle)}</span>
            ${metaChips(validYear(week.releaseYear), cleanGenres(week.genres))}
            ${hasTmdb ? `<span class="block text-[11px] font-semibold text-amber-400">Scheda film ›</span>` : ""}
        </span>`;
    return hasTmdb
        ? `<button type="button" data-action="open-movie" data-week="${escapeHtml(week.id)}" class="-mx-1 flex w-[calc(100%+0.5rem)] items-start gap-3 rounded-xl p-1 text-left transition hover:bg-zinc-800/60 focus-visible:outline-2 focus-visible:outline-amber-500">${inner}</button>`
        : `<div class="flex items-start gap-3 pt-0.5">${inner}</div>`;
}

// ---------------------------------------------------------------------------
// Scheda film (sola lettura, uguale per tutti)
// ---------------------------------------------------------------------------

const sheet = { base: null, token: 0, movie: null };

// Altri moduli (la lista) possono aggiungere pulsanti alla scheda: una funzione movie -> HTML.
let sheetExtra = null;
export function setSheetExtra(fn) {
    sheetExtra = typeof fn === "function" ? fn : null;
}
const sheetExtraHtml = () => {
    if (!sheetExtra || !sheet.base) return "";
    try { return sheetExtra({ tmdbId: sheet.base.tmdbId }) || ""; } catch (err) { console.error(err); return ""; }
};
// Ridisegna solo i pulsanti aggiunti (per esempio quando cambia la lista), se la scheda è aperta.
export function refreshSheetExtra() {
    const box = $("sheet-extra");
    if (box) box.innerHTML = sheetExtraHtml();
}
// Il film della scheda aperta, con i dati migliori che ho (quelli scaricati, se ci sono).
export function sheetMovie() {
    const base = sheet.base;
    if (!base) return null;
    const m = sheet.movie || {};
    return {
        tmdbId: base.tmdbId,
        title: m.title || base.title,
        year: validYear(m.year) || base.releaseYear,
        posterPath: cleanPosterPath(m.posterPath) || base.posterPath
    };
}

export function openMovieSheet(base) {
    if (!validTmdbId(base?.tmdbId)) return;
    sheet.base = {
        tmdbId: base.tmdbId,
        title: base.title || "",
        posterPath: cleanPosterPath(base.posterPath),
        releaseYear: validYear(base.releaseYear),
        genres: cleanGenres(base.genres)
    };
    ctx.openModal("movie-modal");
    loadSheet();
}

function openMovieSheetForWeek(weekId) {
    const week = ctx.getWeek(weekId);
    if (!week) return;
    openMovieSheet({ ...week, title: week.movieTitle });
}

async function loadSheet() {
    const base = sheet.base;
    if (!base) return;
    const token = ++sheet.token;
    const cached = readDetails(base.tmdbId);
    if (cached?.fresh) {
        renderSheet(cached.data, "");
        return;
    }
    if (!navigator.onLine) {
        renderSheet(cached?.data || null, cached ? "offline-stale" : "offline");
        return;
    }
    renderSheet(cached?.data || null, "loading");
    try {
        const movie = await fetchMovieDetails(base.tmdbId, { allowStale: true });
        if (token === sheet.token) renderSheet(movie, "");
    } catch (err) {
        if (token === sheet.token) renderSheet(null, err.code === "offline" ? "offline" : `error:${err.code || ""}`);
    }
}

function renderSheet(movie, status) {
    const base = sheet.base;
    sheet.movie = movie || null;
    const m = movie || {};
    const title = m.title || base.title;
    const year = validYear(m.year) || base.releaseYear;
    const genres = movie ? cleanGenres(m.genres) : base.genres;
    const facts = [year, formatRuntime(m.runtime)].filter(Boolean).join(" · ");
    const poster = cleanPosterPath(m.posterPath) || base.posterPath;

    let statusHtml = "";
    if (status === "loading") {
        statusHtml = `<p class="animate-pulse text-xs text-zinc-400">Carico i dettagli...</p>`;
    } else if (status === "offline") {
        statusHtml = `<p class="rounded-xl border border-zinc-800 bg-zinc-800/50 p-3 text-xs text-zinc-300">Sei offline: trama, regista e attori arrivano quando torni in rete.</p>`;
    } else if (status === "offline-stale") {
        statusHtml = `<p class="text-[11px] text-zinc-500">Sei offline: mostro i dati salvati sul telefono.</p>`;
    } else if (status.startsWith("error:")) {
        statusHtml = `
            <div class="space-y-2 rounded-xl border border-rose-800/60 bg-rose-950/40 p-3 text-center text-xs text-rose-200">
                <p>${escapeHtml(errorMessage(status.slice(6)))}</p>
                <button type="button" data-action="movie-retry" class="btn-secondary py-1.5">Riprova</button>
            </div>`;
    }

    const details = movie ? `
        ${m.tagline ? `<p class="text-sm italic text-amber-300/90">«${escapeHtml(m.tagline)}»</p>` : ""}
        <section class="space-y-1.5">
            <h4 class="text-xs font-bold uppercase tracking-wider text-zinc-400">Trama</h4>
            ${m.overview
                ? `<p class="text-sm leading-relaxed text-zinc-200">${escapeHtml(m.overview)}</p>
                   ${m.overviewLang === "en" ? `<p class="text-[11px] text-zinc-500">Trama in inglese: in italiano non c'è ancora.</p>` : ""}
                   <p class="text-[11px] text-zinc-500">Trama da TMDB: può contenere qualche anticipazione.</p>`
                : `<p class="text-sm italic text-zinc-500">Trama non disponibile.</p>`}
        </section>
        ${trailerHtml(m.trailer)}
        ${m.cast?.length ? `
        <section class="space-y-1.5">
            <h4 class="text-xs font-bold uppercase tracking-wider text-zinc-400">Attori principali</h4>
            <p class="text-sm text-zinc-200">${m.cast.map(escapeHtml).join(", ")}</p>
        </section>` : ""}` : "";

    $("movie-sheet").innerHTML = `
        <div class="flex gap-4">
            ${posterHtml(poster, title, "w342", "h-42 w-28 rounded-xl")}
            <div class="min-w-0 space-y-1.5">
                <h3 id="movie-sheet-title" class="text-lg font-extrabold leading-tight text-white">${escapeHtml(title)}</h3>
                ${m.originalTitle && m.originalTitle !== title ? `<p class="text-xs italic text-zinc-400">${escapeHtml(m.originalTitle)}</p>` : ""}
                ${facts ? `<p class="text-xs text-zinc-400">${escapeHtml(facts)}</p>` : ""}
                ${metaChips(null, genres)}
                ${m.director ? `<p class="text-xs text-zinc-300"><span class="text-zinc-500">Regia:</span> ${escapeHtml(m.director)}</p>` : ""}
            </div>
        </div>
        <div id="sheet-extra" class="empty:hidden">${sheetExtraHtml()}</div>
        ${statusHtml}
        ${details}
        <p class="border-t border-zinc-800 pt-3 text-[10px] text-zinc-500">Dati e copertine da <a href="https://www.themoviedb.org/movie/${base.tmdbId}" target="_blank" rel="noopener" class="underline hover:text-zinc-300">TMDB</a>.</p>`;
}

// --- Trailer -----------------------------------------------------------------
// Prima si vede solo l'anteprima (un'immagine): YouTube si carica quando si tocca ▶,
// nella versione "senza cookie". Chiudendo la scheda il video si ferma.

const YOUTUBE_KEY = /^[A-Za-z0-9_-]{11}$/;
const TRAILER_LANG = { it: "In italiano", en: "In inglese" };

function validTrailer(t) {
    return t && typeof t.key === "string" && YOUTUBE_KEY.test(t.key) ? t : null;
}

function trailerHtml(raw) {
    const t = validTrailer(raw);
    if (!t) return "";
    const name = typeof t.name === "string" ? t.name.slice(0, 120) : "";
    const lang = TRAILER_LANG[t.lang] || "";
    return `
        <section class="space-y-1.5">
            <div class="flex items-baseline justify-between gap-2">
                <h4 class="text-xs font-bold uppercase tracking-wider text-zinc-400">Trailer</h4>
                ${lang ? `<span class="text-[11px] text-zinc-500">${lang}</span>` : ""}
            </div>
            <div id="trailer-box" class="relative aspect-video w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
                <button type="button" data-action="play-trailer" data-key="${t.key}" aria-label="Guarda il trailer" class="group absolute inset-0 flex items-center justify-center focus-visible:outline-2 focus-visible:outline-amber-500">
                    <img src="https://i.ytimg.com/vi/${t.key}/hqdefault.jpg" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="absolute inset-0 h-full w-full object-cover opacity-80 transition group-hover:opacity-100">
                    <span class="relative flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 pl-1 text-2xl text-zinc-950 shadow-lg shadow-black/40 transition group-hover:scale-105">▶</span>
                    ${name ? `<span class="absolute inset-x-0 bottom-0 truncate bg-black/65 px-3 py-1.5 text-left text-[11px] text-zinc-200">${escapeHtml(name)}</span>` : ""}
                </button>
            </div>
            <a href="https://www.youtube.com/watch?v=${t.key}" target="_blank" rel="noopener" class="inline-block text-[11px] text-zinc-400 underline hover:text-zinc-200">Apri su YouTube ↗</a>
        </section>`;
}

function playTrailer(el) {
    const key = el?.dataset.key;
    const box = $("trailer-box");
    if (!box || typeof key !== "string" || !YOUTUBE_KEY.test(key)) return;
    box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&playsinline=1&rel=0" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" class="absolute inset-0 h-full w-full"></iframe>`;
}

// Da chiamare quando si chiude la scheda: toglie il lettore, così l'audio si ferma.
export function stopTrailer() {
    const frame = $("movie-sheet")?.querySelector("iframe");
    if (frame) frame.remove();
}

// Azioni da agganciare alla mappa "actions" di app.js.
export const tmdbActions = {
    "play-trailer": (el) => playTrailer(el),
    "open-movie": (el) => openMovieSheetForWeek(el.dataset.week),
    "movie-change": () => changeMovie(),
    "movie-retry": () => loadSheet()
};
