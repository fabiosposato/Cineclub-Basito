// "La mia lista": film che una persona vuole vedere, privati (users/{uid}/watchlist/{chiave}).
//
// - Si aggiungono cercandoli nella sezione Profilo, dalla scheda di un film o importando un elenco incollato.
// - Un film che TMDB non trova entra lo stesso, senza copertina ("titolo libero", chiave "t_...").
// - Quando il club segna Visto una serata con quel film, il film passa nei Visti da solo ("visto col club").
//   Si può anche segnare a mano "L'ho visto" e rimetterlo tra i da vedere: da lì in poi l'app non lo sposta più.
// - Nel "Proponi film" i da vedere compaiono sotto la ricerca, per sceglierli con un tocco.
//
// La logica pura sta in lista-logica.js.

import {
    collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import {
    api, escapeHtml, posterHtml, errorMessage, searchEnabled, openMovieSheet, pickMovie, pickFreeTitle,
    refreshSheetExtra, setSheetExtra, sheetMovie
} from "./tmdb.js";
import {
    parseImportText, cleanLine, bestMatch, toMarkSeenByClub, splitList, proposable, freeKey, FREE_KEY_RE, clubSawItem, LIST_MAX
} from "./lista-logica.js";

const POSTER_RE = /^\/[A-Za-z0-9_-]{5,60}\.(jpg|png)$/;
const SEARCH_DELAY_MS = 300;
const IMPORT_PARALLEL = 3;
const PROPOSE_MAX = 30;

let ctx = {
    db: null,
    getUid: () => null,
    getWeeks: () => [],
    isActive: () => false,         // la sezione Profilo è aperta
    showToast: () => {},
    openModal: () => {},
    closeModal: () => {}
};

const $ = (id) => document.getElementById(id);
const validId = (v) => Number.isInteger(v) && v > 0 && v <= 2147483647;
const validYear = (v) => (Number.isInteger(v) && v >= 1888 && v <= 2100 ? v : null);
const cleanPoster = (v) => (typeof v === "string" && POSTER_RE.test(v) ? v : "");
const cleanTitle = (v) => String(v || "").trim().slice(0, 200);
const validKey = (k) => typeof k === "string" && (/^[1-9]\d{0,9}$/.test(k) || FREE_KEY_RE.test(k));
// Chiave di un film: id TMDB, oppure quella del titolo libero.
const keyFor = (movie) => (validId(movie?.tmdbId) ? String(movie.tmdbId) : freeKey(movie?.title, validYear(movie?.year)));

let items = [];               // documenti della lista, ognuno con la sua chiave in _key
let byKey = new Map();
let loaded = false;
let unsubList = null;
let tab = "tosee";            // "tosee" | "seen"
let syncing = new Set();      // chiavi in corso di spostamento automatico (niente scritture doppie)
let openKey = null;           // film senza TMDB aperto nel riquadro della lista

export function initLista(options) {
    ctx = { ...ctx, ...options };
    setupAddSearch();
    setupImport();
    setSheetExtra(sheetListHtml);
    $("edit-week-movie")?.addEventListener("input", () => renderProposeStrip());
}

// --- Dati ------------------------------------------------------------------------

export function watchList() {
    stopList();
    const uid = ctx.getUid();
    if (!uid) return;
    unsubList = onSnapshot(collection(ctx.db, "users", uid, "watchlist"), (snap) => {
        items = snap.docs
            .filter((d) => validKey(d.id))
            .map((d) => ({ ...d.data(), _key: d.id }))
            .filter((it) => cleanTitle(it.title));
        byKey = new Map(items.map((it) => [it._key, it]));
        loaded = true;
        syncClubSeen();
        renderAll();
    }, (err) => {
        console.error("Lista non disponibile", err?.code || err);
        loaded = true;
        renderAll();
    });
}

export function stopList() {
    if (unsubList) unsubList();
    unsubList = null;
    items = [];
    byKey = new Map();
    loaded = false;
    syncing = new Set();
}

function renderAll() {
    if (ctx.isActive()) renderList();
    renderProposeStrip();
    refreshSheetExtra();
    if (openKey && !$("list-item-modal").hidden) renderItemModal();
}

const listDoc = (uid, key) => doc(ctx.db, "users", uid, "watchlist", key);

// Il club ha visto un film della lista: passa nei Visti. Chiamata anche quando cambiano le serate.
export function syncClubSeen() {
    const uid = ctx.getUid();
    if (!uid || !loaded) return;
    const todo = toMarkSeenByClub(items, ctx.getWeeks()).filter((it) => !syncing.has(it._key));
    if (!todo.length) return;
    const batch = writeBatch(ctx.db);
    todo.forEach((it) => {
        syncing.add(it._key);
        batch.update(listDoc(uid, it._key), { seen: true, seenAt: serverTimestamp(), seenBy: "club" });
    });
    batch.commit()
        .catch((err) => console.warn("Non sono riuscito a segnare i visti del club", err?.code || err))
        .finally(() => todo.forEach((it) => syncing.delete(it._key)));
}

const clubSaw = (movie) => clubSawItem({ tmdbId: validId(movie.tmdbId) ? movie.tmdbId : null, title: movie.title }, ctx.getWeeks());

// Film nuovo nella lista. Se il club l'ha già visto va dritto nei Visti; "mine": segnato visto da chi lo aggiunge.
function newDoc(movie, mine = false) {
    const tmdb = validId(movie.tmdbId);
    const seenBy = mine ? "me" : (clubSaw(movie) ? "club" : "");
    return {
        tmdbId: tmdb ? movie.tmdbId : null,
        title: cleanTitle(movie.title),
        year: validYear(movie.year),
        posterPath: tmdb ? cleanPoster(movie.posterPath) : "",
        addedAt: serverTimestamp(),
        seen: !!seenBy,
        seenAt: seenBy ? serverTimestamp() : null,
        seenBy,
        manual: mine
    };
}

async function addMovie(movie) {
    const uid = ctx.getUid();
    const title = cleanTitle(movie?.title);
    if (!uid || !title) return false;
    const key = keyFor(movie);
    if (byKey.has(key)) {
        ctx.showToast("È già nella tua lista");
        return false;
    }
    if (items.length >= LIST_MAX) {
        ctx.showToast(`La lista arriva al massimo a ${LIST_MAX} film.`);
        return false;
    }
    try {
        const data = newDoc(movie);
        await setDoc(listDoc(uid, key), data);
        ctx.showToast(data.seen
            ? `«${title}» aggiunto: l'avete già visto col club, è nei Visti`
            : `«${title}» aggiunto alla tua lista${data.tmdbId ? "" : " (senza copertina)"}`);
        return true;
    } catch (err) {
        console.error(err);
        ctx.showToast("Non sono riuscito ad aggiungerlo. Riprova.");
        return false;
    }
}

async function setSeen(key, seen) {
    const uid = ctx.getUid();
    if (!uid || !byKey.has(key)) return;
    try {
        await updateDoc(listDoc(uid, key), seen
            ? { seen: true, seenAt: serverTimestamp(), seenBy: "me", manual: true }
            : { seen: false, seenAt: null, seenBy: "", manual: true });
        ctx.showToast(seen ? "Spostato nei Visti" : "Rimesso tra i da vedere");
    } catch (err) {
        console.error(err);
        ctx.showToast("Non sono riuscito a cambiarlo. Riprova.");
    }
}

async function removeMovie(key) {
    const uid = ctx.getUid();
    const it = byKey.get(key);
    if (!uid || !it) return;
    try {
        await deleteDoc(listDoc(uid, key));
        ctx.showToast(`«${it.title}» tolto dalla lista`);
        if (key === openKey) ctx.closeModal("list-item-modal");
    } catch (err) {
        console.error(err);
        ctx.showToast("Non sono riuscito a toglierlo. Riprova.");
    }
}

// --- Sezione Profilo: la lista -------------------------------------------------------

export function renderList() {
    const box = $("list-box");
    if (!box) return;
    const { toSee, seen } = splitList(items);
    $("list-tab-tosee").textContent = `Da vedere · ${toSee.length}`;
    $("list-tab-seen").textContent = `Visti · ${seen.length}`;
    $("list-tab-tosee").setAttribute("aria-selected", String(tab === "tosee"));
    $("list-tab-seen").setAttribute("aria-selected", String(tab === "seen"));
    if (!loaded) {
        box.innerHTML = `<p class="animate-pulse py-6 text-center text-xs text-zinc-500">Carico la tua lista...</p>`;
        return;
    }
    const shown = tab === "tosee" ? toSee : seen;
    if (!shown.length) {
        box.innerHTML = tab === "tosee"
            ? `<div class="rounded-2xl border border-dashed border-zinc-700 p-5 text-center">
                   <p class="text-sm font-semibold text-zinc-200">Comincia la tua lista</p>
                   <p class="mt-1 text-xs text-zinc-400">Cerca un film qui sopra, aggiungilo dalla scheda di un film oppure importa un elenco che hai già, per esempio dalle Note.</p>
               </div>`
            : `<p class="rounded-2xl border border-dashed border-zinc-700 p-5 text-center text-xs text-zinc-400">Qui finiscono i film della lista che avete visto col club o che segni come visti.</p>`;
        return;
    }
    box.innerHTML = `<ul class="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4">${shown.map((it) => `
        <li>
            <button type="button" data-action="list-open" data-key="${escapeHtml(it._key)}" class="group block w-full text-left focus-visible:outline-2 focus-visible:outline-amber-500">
                <span class="relative block">
                    ${posterHtml(it.posterPath, it.title, "w185", `aspect-[2/3] h-auto w-full rounded-xl ${it.seen ? "opacity-70" : ""}`)}
                    ${it.seen ? `<span class="absolute bottom-1.5 left-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">${it.seenBy === "club" ? "👥 Col club" : "✓ Visto"}</span>` : ""}
                </span>
                <span class="mt-1.5 line-clamp-2 block text-xs font-semibold leading-snug text-zinc-100 group-hover:text-white">${escapeHtml(it.title)}</span>
                ${validYear(it.year) ? `<span class="block text-[11px] text-zinc-500">${it.year}</span>` : ""}
            </button>
        </li>`).join("")}</ul>`;
}

// Film senza TMDB: niente scheda, solo un riquadro con i pulsanti della lista.
function openItemModal(key) {
    if (!byKey.has(key)) return;
    openKey = key;
    renderItemModal();
    ctx.openModal("list-item-modal");
}

function renderItemModal() {
    const it = byKey.get(openKey);
    if (!it) return;
    $("list-item-title").textContent = it.title;
    $("list-item-sub").textContent = [validYear(it.year), "Non trovato su TMDB: senza copertina né scheda"].filter(Boolean).join(" · ");
    $("list-item-actions").innerHTML = itemActionsHtml(it);
}

export function onItemModalClosed() {
    openKey = null;
}

// --- Aggiungere cercando ----------------------------------------------------------

const addSearch = { timer: null, controller: null, results: [], query: "" };

function setupAddSearch() {
    const input = $("list-search");
    if (!input) return;
    input.addEventListener("input", () => {
        clearTimeout(addSearch.timer);
        addSearch.controller?.abort();
        const q = input.value.trim().slice(0, 200);
        addSearch.query = q;
        addSearch.results = [];
        if (q.length < 2) {
            renderAddResults("");
            return;
        }
        if (!searchEnabled() || !navigator.onLine) {
            renderAddResults(navigator.onLine ? "" : "Sei offline: puoi aggiungerlo senza copertina.");
            return;
        }
        renderAddResults("Cerco...");
        addSearch.timer = setTimeout(() => runAddSearch(q), SEARCH_DELAY_MS);
    });
    input.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && input.value) {
            e.stopPropagation();
            clearAddSearch();
        }
    });
}

function clearAddSearch() {
    clearTimeout(addSearch.timer);
    addSearch.controller?.abort();
    $("list-search").value = "";
    addSearch.query = "";
    addSearch.results = [];
    renderAddResults("");
}

async function runAddSearch(q) {
    const controller = new AbortController();
    addSearch.controller = controller;
    try {
        const body = await api(`/search?q=${encodeURIComponent(q.slice(0, 100))}`, { signal: controller.signal });
        if (controller.signal.aborted || addSearch.query !== q) return;
        addSearch.results = (body.results || []).filter((r) => validId(r.id) && r.title).slice(0, 6);
        renderAddResults(addSearch.results.length ? "" : "Nessun film trovato su TMDB.");
    } catch (err) {
        if (err.name === "AbortError" || addSearch.query !== q) return;
        addSearch.results = [];
        renderAddResults(errorMessage(err.code));
    }
}

function renderAddResults(status) {
    const box = $("list-search-results");
    if (!box) return;
    const q = addSearch.query;
    if (q.length < 2) {
        box.innerHTML = "";
        return;
    }
    const rows = addSearch.results.map((r, i) => {
        const already = byKey.has(String(r.id));
        return `
        <li class="flex items-center gap-3 px-3 py-2">
            ${posterHtml(r.posterPath, r.title, "w92", "h-12 w-8 rounded-md")}
            <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold text-white">${escapeHtml(r.title)}</span>
                <span class="block truncate text-[11px] text-zinc-400">${escapeHtml([r.year, r.originalTitle && r.originalTitle !== r.title ? r.originalTitle : ""].filter(Boolean).join(" · "))}</span>
            </span>
            ${already
                ? `<span class="shrink-0 text-[11px] font-semibold text-emerald-400">✓ In lista</span>`
                : `<button type="button" data-action="list-add-result" data-index="${i}" class="btn-secondary shrink-0 py-1.5 text-amber-400">＋ Aggiungi</button>`}
        </li>`;
    });
    // A ricerca finita (anche senza risultati o con errore): il titolo così com'è, senza copertina.
    const searching = status === "Cerco...";
    const freeAlready = byKey.has(freeKey(q));
    if (!searching) rows.push(`
        <li class="flex items-center gap-3 px-3 py-2">
            <span class="flex h-12 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-sm" aria-hidden="true">✏️</span>
            <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold text-zinc-200">«${escapeHtml(q)}»</span>
                <span class="block text-[11px] text-zinc-500">Senza copertina, se su TMDB non c'è</span>
            </span>
            ${freeAlready
                ? `<span class="shrink-0 text-[11px] font-semibold text-emerald-400">✓ In lista</span>`
                : `<button type="button" data-action="list-add-free" class="btn-secondary shrink-0 py-1.5">＋ Aggiungi</button>`}
        </li>`);
    box.innerHTML = `
        ${status ? `<p class="px-1 pb-1.5 text-xs text-zinc-500">${escapeHtml(status)}</p>` : ""}
        ${rows.length ? `<ul class="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-700 bg-cinema-850">${rows.join("")}</ul>` : ""}`;
}

async function addFromResult(index) {
    const r = addSearch.results[index];
    if (!r) return;
    const movie = { tmdbId: r.id, title: r.title, year: r.year, posterPath: r.posterPath };
    if (await addMovie(movie)) {
        tab = clubSaw(movie) ? "seen" : "tosee";
        clearAddSearch();
        renderList();
    }
}

async function addFree() {
    const q = addSearch.query;
    if (q.length < 2) return;
    const movie = { tmdbId: null, title: q, year: null, posterPath: "" };
    if (await addMovie(movie)) {
        tab = clubSaw(movie) ? "seen" : "tosee";
        clearAddSearch();
        renderList();
    }
}

// --- Pulsanti della lista: scheda film e riquadro dei titoli liberi ---------------------

function itemActionsHtml(it) {
    const data = `data-key="${escapeHtml(it._key)}"`;
    const label = it.seen
        ? (it.seenBy === "club" ? "👥 Visto col club · nella tua lista" : "✓ Visto · nella tua lista")
        : "📋 Nella tua lista, da vedere";
    return `
        <div class="space-y-2 rounded-xl border border-zinc-800 bg-zinc-800/40 p-3">
            <p class="text-xs font-semibold text-zinc-200">${label}</p>
            <div class="grid grid-cols-2 gap-2">
                ${it.seen
                    ? `<button type="button" data-action="list-unseen" ${data} class="btn-secondary py-2">↺ Da vedere</button>`
                    : `<button type="button" data-action="list-seen" ${data} class="btn-secondary py-2 text-emerald-400">✓ L'ho visto</button>`}
                <button type="button" data-action="list-remove" ${data} class="rounded-xl border border-zinc-700 bg-zinc-800 py-2 text-xs font-semibold text-zinc-300 transition hover:bg-rose-950/80 hover:text-rose-400">Togli dalla lista</button>
            </div>
        </div>`;
}

// HTML da mettere nella scheda del film (tmdb.js lo chiede con questa funzione).
export function sheetListHtml(movie) {
    if (!ctx.getUid() || !validId(movie?.tmdbId)) return "";
    const it = byKey.get(String(movie.tmdbId));
    if (!it) {
        return `<button type="button" data-action="list-add-sheet" data-id="${movie.tmdbId}" class="btn-secondary w-full py-2.5 text-amber-400">＋ Aggiungi alla mia lista</button>`;
    }
    return itemActionsHtml(it);
}

// --- Proponi film: i da vedere sotto la ricerca -----------------------------------------

export function renderProposeStrip() {
    const box = $("list-propose");
    if (!box) return;
    const input = $("edit-week-movie");
    const list = proposable(items, ctx.getWeeks()).slice(0, PROPOSE_MAX);
    if (!loaded || !list.length || (input && input.value.trim())) {
        box.hidden = true;
        box.innerHTML = "";
        return;
    }
    box.hidden = false;
    box.innerHTML = `
        <p class="mb-1.5 mt-3 text-[11px] font-semibold text-zinc-400">📋 Dalla tua lista</p>
        <div class="-mx-1 flex items-start gap-2.5 overflow-x-auto px-1 pb-1" role="list">${list.map((it) => `
            <button type="button" role="listitem" data-action="list-propose-pick" data-key="${escapeHtml(it._key)}" class="w-16 shrink-0 text-left focus-visible:outline-2 focus-visible:outline-amber-500" title="${escapeHtml(it.title)}">
                ${posterHtml(it.posterPath, it.title, "w185", "h-24 w-16 rounded-lg")}
                <span class="mt-1 line-clamp-2 block text-[10px] font-semibold leading-tight text-zinc-300">${escapeHtml(it.title)}</span>
            </button>`).join("")}
        </div>`;
}

function pickFromList(key) {
    const it = byKey.get(key);
    if (!it) return;
    if (validId(it.tmdbId)) {
        pickMovie({ id: it.tmdbId, title: it.title, originalTitle: "", posterPath: it.posterPath, year: it.year });
    } else {
        pickFreeTitle(it.title);
    }
    renderProposeStrip();
}

// --- Importa da un testo incollato ----------------------------------------------------

const imp = { rows: [], running: false, token: 0 };

function setupImport() {
    $("import-text")?.addEventListener("input", () => {
        const n = parseImportText($("import-text").value).length;
        $("import-count").textContent = n ? `${n} ${n === 1 ? "titolo" : "titoli"}` : "";
    });
}

function openImport() {
    imp.token++;
    imp.rows = [];
    imp.running = false;
    $("import-text").value = "";
    $("import-count").textContent = "";
    $("import-step-text").hidden = false;
    $("import-step-review").hidden = true;
    ctx.openModal("import-modal");
}

// La chiave che avrà la riga una volta aggiunta (per capire se è già in lista).
function rowKey(row) {
    if (row.free) return freeKey(row.title, validYear(row.year));
    const r = row.results[row.chosen];
    return r ? String(r.id) : null;
}

function refreshSelection(row) {
    const key = rowKey(row);
    row.selected = !!key && !byKey.has(key)
        && !imp.rows.some((o) => o !== row && o.selected && rowKey(o) === key);
}

async function startImport() {
    const parsed = parseImportText($("import-text").value);
    if (!parsed.length) {
        ctx.showToast("Incolla almeno un titolo, uno per riga.");
        return;
    }
    const token = ++imp.token;
    const canSearch = searchEnabled() && navigator.onLine;
    imp.running = canSearch;
    imp.rows = parsed.map((p) => ({
        ...p, state: canSearch ? "wait" : "offline", results: [], chosen: -1, free: !canSearch,
        selected: false, showAlt: false, seen: p.checked === true
    }));
    if (!canSearch) imp.rows.forEach(refreshSelection);
    $("import-step-text").hidden = true;
    $("import-step-review").hidden = false;
    renderImport();
    if (!canSearch) return;

    let next = 0;
    const worker = async () => {
        while (next < imp.rows.length && token === imp.token) {
            const row = imp.rows[next++];
            await searchRow(row);
            if (token !== imp.token) return;
            refreshSelection(row);
            renderImport();
        }
    };
    await Promise.all(Array.from({ length: IMPORT_PARALLEL }, worker));
    if (token !== imp.token) return;
    imp.running = false;
    renderImport();
}

async function searchFor(title) {
    const body = await api(`/search?q=${encodeURIComponent(title)}`);
    return (body.results || []).filter((r) => validId(r.id) && r.title).slice(0, 8);
}

// Provo le ricerche della riga dalla più fedele alla più semplice; poi, se c'è, quella senza l'anno.
async function searchRow(row) {
    try {
        const tries = [...(row.queries?.length ? row.queries : [row.title]).map((q) => ({ q, wanted: row }))];
        if (row.alt) tries.push({ q: row.alt.title, wanted: row.alt });   // "Heat 1995": come "Heat" del 1995
        let results = [];
        let wanted = row;
        row.query = tries[0].q;
        for (const t of tries) {
            results = await searchFor(t.q);
            if (results.length) {
                row.query = t.q;
                wanted = t.wanted;
                break;
            }
        }
        row.results = results;
        row.chosen = bestMatch(results, wanted);
        row.state = results.length ? "found" : "none";
        row.free = !results.length;                // non trovato: lo tengo come titolo libero
    } catch (err) {
        row.state = "error";
        row.error = errorMessage(err.code);
        row.free = true;
    }
}

const FREE_REASON = {
    none: "Non trovato su TMDB: lo aggiungo senza copertina",
    error: "TMDB non ha risposto: lo aggiungo senza copertina",
    offline: "Sei offline: lo aggiungo senza copertina",
    found: "Titolo così com'è, senza copertina"
};

function renderImport() {
    const rows = imp.rows;
    const done = rows.filter((r) => r.state !== "wait").length;
    const selected = rows.filter((r) => r.selected && rowKey(r));
    const seenCount = selected.filter((r) => r.seen).length;
    const freeCount = selected.filter((r) => r.free).length;
    $("import-progress").textContent = imp.running
        ? `Cerco su TMDB... ${done}/${rows.length}`
        : `${rows.filter((r) => r.state === "found").length} trovati su TMDB su ${rows.length}. Controlla, scegli cosa aggiungere e segna quelli che hai già visto.`
            + (freeCount ? ` ${freeCount} senza copertina.` : "")
            + (seenCount ? ` ${seenCount} ${seenCount === 1 ? "andrà" : "andranno"} nei Visti.` : "");
    const add = $("import-add-btn");
    add.disabled = imp.running || !selected.length;
    document.querySelectorAll("[data-action=import-all-seen]").forEach((b) => { b.disabled = imp.running; });
    add.textContent = selected.length ? `Aggiungi ${selected.length} film` : "Nessun film scelto";

    $("import-rows").innerHTML = rows.map((row, i) => {
        if (row.state === "wait") {
            return `<li class="flex items-center gap-3 px-3 py-2.5 opacity-60"><span class="h-12 w-8 shrink-0 animate-pulse rounded-md bg-zinc-800"></span><span class="min-w-0 truncate text-xs text-zinc-400">${escapeHtml(row.line)}</span></li>`;
        }
        const key = rowKey(row);
        const already = !!key && byKey.has(key);
        const r = row.free ? null : row.results[row.chosen];
        const title = r ? r.title : row.title;
        const year = r ? validYear(r.year) : validYear(row.year);
        const duplicate = !already && !row.selected && !!key && imp.rows.some((o, j) => j !== i && o.selected && rowKey(o) === key);
        const sub = already ? "✓ Già nella tua lista"
            : duplicate ? "Doppione: è già scelto più sopra"
            : (row.free ? FREE_REASON[row.state] : `Da: «${row.line}»`);
        const canChange = !imp.running;
        return `
        <li class="px-3 py-2.5 ${row.selected ? "" : "opacity-60"}">
            <div class="flex items-center gap-3">
                <input type="checkbox" data-import-check="${i}" ${row.selected ? "checked" : ""} ${already ? "disabled" : ""} class="h-4 w-4 shrink-0 accent-amber-500" aria-label="Aggiungi ${escapeHtml(title)}">
                ${r ? posterHtml(r.posterPath, r.title, "w92", "h-12 w-8 rounded-md")
                    : `<span class="flex h-12 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-xs" aria-hidden="true">✏️</span>`}
                <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-semibold text-white">${escapeHtml(title)}${year ? ` <span class="font-normal text-zinc-400">(${year})</span>` : ""}</span>
                    <span class="block truncate text-[11px] ${already ? "text-emerald-400" : "text-zinc-500"}">${escapeHtml(sub)}</span>
                </span>
                ${already ? "" : `<button type="button" data-action="import-seen" data-index="${i}" aria-pressed="${row.seen}" title="Già visto: va nei Visti" class="shrink-0 rounded-lg border px-1.5 py-1 text-[11px] font-semibold transition ${row.seen ? "border-emerald-600/50 bg-emerald-950/60 text-emerald-300" : "border-zinc-700 text-zinc-500 hover:text-zinc-300"}">${row.seen ? "✓ Visto" : "Visto?"}</button>`}
                ${canChange ? `<button type="button" data-action="import-alt" data-index="${i}" class="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-amber-400 hover:bg-zinc-800" aria-expanded="${row.showAlt}">${row.showAlt ? "Chiudi" : "Cambia"}</button>` : ""}
            </div>
            ${row.showAlt ? panelHtml(row, i) : ""}
        </li>`;
    }).join("");
}

// "Cambia": una ricerca già compilata con il testo usato, modificabile lì; sotto i risultati e il titolo libero.
function panelHtml(row, i) {
    const results = row.panelResults || row.results;
    const query = row.panelQuery ?? row.query ?? row.title;
    const free = cleanLine(query)?.title || row.title;
    const list = results.map((o, j) => ({ o, j })).filter(({ j }) => row.panelResults || row.free || j !== row.chosen);
    return `
            <div class="mt-2 space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2">
                <div class="flex gap-1.5">
                    <label for="import-q-${i}" class="sr-only">Cerca un altro film</label>
                    <input type="search" id="import-q-${i}" data-import-query="${i}" value="${escapeHtml(query)}" maxlength="100" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" class="input min-w-0 flex-1 py-1.5 text-sm">
                    <button type="button" data-action="import-research" data-index="${i}" class="btn-secondary shrink-0 py-1.5 text-amber-400" ${row.panelBusy ? "disabled" : ""}>${row.panelBusy ? "..." : "Cerca"}</button>
                </div>
                ${row.panelError ? `<p class="px-1 text-[11px] text-rose-400">${escapeHtml(row.panelError)}</p>` : ""}
                ${row.panelResults && !row.panelResults.length && !row.panelBusy ? `<p class="px-1 text-[11px] text-zinc-500">Nessun film trovato: correggi il titolo o tienilo senza copertina.</p>` : ""}
                <ul class="space-y-1">${list.map(({ o, j }) => `
                    <li><button type="button" data-action="import-choose" data-index="${i}" data-choice="${j}" class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800">
                        ${posterHtml(o.posterPath, o.title, "w92", "h-9 w-6 rounded")}
                        <span class="min-w-0 truncate text-xs text-zinc-200">${escapeHtml(o.title)}${validYear(o.year) ? ` <span class="text-zinc-500">(${o.year})</span>` : ""}${o.originalTitle && o.originalTitle !== o.title ? ` <span class="text-zinc-500">· ${escapeHtml(o.originalTitle)}</span>` : ""}</span>
                    </button></li>`).join("")}
                    <li><button type="button" data-action="import-choose" data-index="${i}" data-choice="free" class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800">
                        <span class="flex h-9 w-6 shrink-0 items-center justify-center rounded bg-zinc-800 text-[10px]" aria-hidden="true">✏️</span>
                        <span class="min-w-0 truncate text-xs text-zinc-300">Tieni «${escapeHtml(free)}» senza copertina</span>
                    </button></li>
                </ul>
            </div>`;
}

async function researchRow(i) {
    const row = imp.rows[i];
    if (!row || row.panelBusy) return;
    const q = String(row.panelQuery ?? row.query ?? row.title).trim().slice(0, 100);
    if (q.length < 2) {
        row.panelError = "Scrivi almeno due lettere.";
        renderImport();
        return;
    }
    row.panelBusy = true;
    row.panelError = "";
    renderImport();
    const token = imp.token;
    try {
        const results = await searchFor(q);
        if (token !== imp.token) return;
        row.panelResults = results;
    } catch (err) {
        if (token !== imp.token) return;
        row.panelError = errorMessage(err.code);
    }
    row.panelBusy = false;
    renderImport();
    document.getElementById(`import-q-${i}`)?.focus();
}

function toggleImportRow(i, checked) {
    const row = imp.rows[i];
    if (!row || row.state === "wait") return;
    const key = rowKey(row);
    row.selected = checked && !!key && !byKey.has(key);
    renderImport();
}

function chooseAlt(i, choice) {
    const row = imp.rows[i];
    if (!row) return;
    if (choice === "free") {
        // Il titolo libero è quello scritto nella barra (ripulito), se c'è.
        const typed = cleanLine(row.panelQuery ?? "");
        if (typed) {
            row.title = typed.title;
            row.year = typed.year;
        }
        row.free = true;
    } else {
        const results = row.panelResults || row.results;
        const j = Number(choice);
        if (!results[j]) return;
        row.results = results;
        row.chosen = j;
        row.free = false;
    }
    row.panelResults = null;
    row.panelQuery = undefined;
    row.panelError = "";
    row.showAlt = false;
    row.selected = false;
    refreshSelection(row);
    renderImport();
}

async function commitImport() {
    const uid = ctx.getUid();
    if (!uid || imp.running) return;
    const picked = new Map();
    imp.rows.forEach((row) => {
        if (!row.selected) return;
        const key = rowKey(row);
        if (!key || byKey.has(key) || picked.has(key)) return;
        const r = row.free ? null : row.results[row.chosen];
        const movie = r
            ? { tmdbId: r.id, title: r.title, year: r.year, posterPath: r.posterPath }
            : { tmdbId: null, title: row.title, year: row.year, posterPath: "" };
        picked.set(key, { movie, mine: !!row.seen });
    });
    const list = [...picked.entries()].slice(0, Math.max(0, LIST_MAX - items.length));
    if (!list.length) return;
    const btn = $("import-add-btn");
    btn.disabled = true;
    btn.textContent = "Aggiungo...";
    try {
        for (let i = 0; i < list.length; i += 400) {
            const batch = writeBatch(ctx.db);
            list.slice(i, i + 400).forEach(([key, { movie, mine }]) => batch.set(listDoc(uid, key), newDoc(movie, mine)));
            await batch.commit();
        }
        imp.token++;
        ctx.closeModal("import-modal");
        tab = list.every(([, v]) => v.mine) ? "seen" : "tosee";
        renderList();
        ctx.showToast(`${list.length} ${list.length === 1 ? "film aggiunto" : "film aggiunti"} alla tua lista`);
    } catch (err) {
        console.error(err);
        ctx.showToast("Non sono riuscito ad aggiungerli. Riprova.");
        renderImport();
    }
}

export function onImportClosed() {
    imp.token++;
    imp.running = false;
}

// --- Azioni ---------------------------------------------------------------------------

const keyOf = (el) => el?.dataset.key || "";

export const listaActions = {
    "list-tab": (el) => {
        tab = el.dataset.tab === "seen" ? "seen" : "tosee";
        renderList();
    },
    "list-open": (el) => {
        const it = byKey.get(keyOf(el));
        if (!it) return;
        if (validId(it.tmdbId)) openMovieSheet({ tmdbId: it.tmdbId, title: it.title, posterPath: it.posterPath, releaseYear: it.year, genres: [] });
        else openItemModal(it._key);
    },
    "list-add-result": (el) => addFromResult(Number(el.dataset.index)),
    "list-add-free": () => addFree(),
    "list-add-sheet": (el) => {
        const movie = sheetMovie();
        if (movie && movie.tmdbId === Number(el.dataset.id)) addMovie(movie);
    },
    "list-seen": (el) => setSeen(keyOf(el), true),
    "list-unseen": (el) => setSeen(keyOf(el), false),
    "list-remove": (el) => removeMovie(keyOf(el)),
    "list-propose-pick": (el) => pickFromList(keyOf(el)),
    "open-import": () => openImport(),
    "import-start": () => startImport(),
    "import-back": () => {
        imp.token++;
        imp.running = false;
        $("import-step-text").hidden = false;
        $("import-step-review").hidden = true;
    },
    "import-alt": (el) => {
        const i = Number(el.dataset.index);
        const row = imp.rows[i];
        if (!row || imp.running) return;
        row.showAlt = !row.showAlt;
        row.panelResults = null;
        row.panelQuery = undefined;
        row.panelError = "";
        renderImport();
        if (row.showAlt) {
            const input = document.getElementById(`import-q-${i}`);
            input?.focus();
            input?.select();
        }
    },
    "import-research": (el) => researchRow(Number(el.dataset.index)),
    "import-all-seen": (el) => {
        if (imp.running) return;
        const value = el.dataset.value === "1";
        imp.rows.forEach((row) => { if (row.state !== "wait") row.seen = value; });
        renderImport();
    },
    "import-seen": (el) => {
        const row = imp.rows[Number(el.dataset.index)];
        if (row) {
            row.seen = !row.seen;
            renderImport();
        }
    },
    "import-choose": (el) => chooseAlt(Number(el.dataset.index), el.dataset.choice),
    "import-add": () => commitImport()
};

// La barra di "Cambia": ricordo cosa si scrive (senza ridisegnare) e Invio fa cercare.
document.addEventListener("input", (e) => {
    const input = e.target.closest?.("[data-import-query]");
    if (input) {
        const row = imp.rows[Number(input.dataset.importQuery)];
        if (row) row.panelQuery = input.value;
    }
});
document.addEventListener("keydown", (e) => {
    const input = e.target.closest?.("[data-import-query]");
    if (!input) return;
    if (e.key === "Enter") {
        e.preventDefault();
        researchRow(Number(input.dataset.importQuery));
    } else if (e.key === "Escape") {
        e.stopPropagation();               // chiude il pannello, non il riquadro dell'importazione
        const row = imp.rows[Number(input.dataset.importQuery)];
        if (row) {
            row.showAlt = false;
            renderImport();
        }
    }
}, true);   // in cattura: prima del gestore generale, che con Esc chiuderebbe tutta la finestra

// Le caselle della revisione non passano dalle azioni (sono "change", non "click").
document.addEventListener("change", (e) => {
    const box = e.target.closest?.("[data-import-check]");
    if (box) toggleImportRow(Number(box.dataset.importCheck), box.checked);
});
