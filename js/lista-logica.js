// "La mia lista": funzioni pure (niente Firebase, niente pagina), provate in test/lista.test.mjs.

export const LIST_MAX = 1000;        // film al massimo nella lista di una persona
export const IMPORT_MAX = 150;       // titoli al massimo per ogni importazione
const TITLE_MAX = 100;               // il servizio accetta ricerche fino a 100 caratteri

// --- Lettura del testo incollato -------------------------------------------------------
//
// Ogni riga passa da tre fasi:
// 1. davanti: tolgo caselle ([ ], [x], [v], (x), ☐, ☑, ✅...), puntini, trattini, numeri ("1.", "2)", "3 -"),
//    emoji, e capisco se la riga era spuntata;
// 2. in fondo: tolgo spunte (✓ ✔️ ✅), "(visto)", "- da vedere", stelline e voti ("8/10");
// 3. anno in fondo, se è chiaramente un anno.
// Poi preparo più ricerche, dalla più fedele alla più semplice (senza parentesi, solo la parte prima di " - ").

const INVISIBLE = /[\u200B-\u200D\u2060\uFE0E\uFE0F\u00AD]/gu;
// Casella tra parentesi con al massimo un carattere dentro: [ ], [x], [v], [✓], (x), ( ), {x}, <x>.
const BOX_LEAD = /^[[({<]\s*([^\]){}<>\s]?)\s*[\])}>]\s*/u;
const BOX_ON = /^[xXvV✓✔√✗✘✖*+•●■]$/u;
// Spunte e croci (nelle liste "spuntate" o "barrate" vogliono dire fatto, cioè visto).
const SYMBOL_ON_LEAD = /^[☑☒✅✔✓√✗✘✖]+\s*/u;
const SYMBOL_OFF_LEAD = /^[☐◻◽⬜🔲□❏❐❑❒]+\s*/u;
const BULLET_LEAD = /^(?:[-*+•·‣⁃–—>◦○●■▪▫►▶→⇒~#|]+|\d{1,3}[.)](?!\d)|\d{1,3}\s+[-–—]\s+)\s*/u;
const EMOJI_LEAD = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u20E3)+\s*/u;
const SYMBOL_ON_TRAIL = /\s*(?:[☑☒✅✔✓√✗✘✖]+|[[({<]\s*[xXvV✓✔✗✘]\s*[\])}>])\s*$/u;
const SYMBOL_OFF_TRAIL = /\s*(?:[☐◻◽⬜🔲□]+|[[({<]\s*[\])}>])\s*$/u;
const WORD_ON_TRAIL = /\s*(?:[[(]\s*(?:visto|vista|visti|viste|gi[aà] visto|seen|watched|fatto|done|ok)\s*[\])]|[-–—:,|]\s*(?:visto|vista|visti|viste|gi[aà] visto|seen|watched|fatto|done))\s*$/iu;
const WORD_OFF_TRAIL = /\s*(?:[[(]\s*(?:da vedere|to watch|todo|to do)\s*[\])]|[-–—:,|]\s*(?:da vedere|to watch|todo))\s*$/iu;
const RATING_TRAIL = /\s*(?:[★☆⭐✩✪]+(?:\s*[½])?|\d{1,2}(?:[.,]\d)?\s*\/\s*(?:10|5)|\d(?:[.,]5)?\s*stelle)\s*$/iu;
const EMOJI_TRAIL = /\s*(?:\p{Extended_Pictographic}|\p{Emoji_Modifier})+\s*$/u;
// Anno in fondo: "Heat (1995)", "Heat [1995]", "Heat - 1995", "Heat, 1995". Con il solo spazio ("Heat 1995")
// è ambiguo ("Blade Runner 2049"): lo tengo nel titolo e preparo un secondo tentativo senza.
const YEAR_MARKED = /^(.+?)\s*(?:[([]\s*((?:18|19|20)\d{2})\s*[)\]]|[,–—-]\s*((?:18|19|20)\d{2}))\s*$/u;
const YEAR_SPACED = /^(.+?)\s+((?:18|19|20)\d{2})$/u;
const plausibleYear = (y) => y >= 1888 && y <= new Date().getFullYear() + 3;

// Una riga -> { title, year, checked, alt } oppure null se non sembra un film (vuota, intestazione).
export function cleanLine(raw) {
    let t = String(raw || "").normalize("NFC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
    let checked = null;
    const mark = (v) => { if (checked === null || v === true) checked = v; };

    // 1. davanti
    for (let i = 0; i < 6; i++) {
        const before = t;
        const box = BOX_LEAD.exec(t);
        if (box && !/^\d/.test(box[1])) {
            mark(box[1] === "" || box[1] === "-" ? false : BOX_ON.test(box[1]));
            t = t.slice(box[0].length);
        } else if (SYMBOL_ON_LEAD.test(t)) {
            mark(true);
            t = t.replace(SYMBOL_ON_LEAD, "");
        } else if (SYMBOL_OFF_LEAD.test(t)) {
            mark(false);
            t = t.replace(SYMBOL_OFF_LEAD, "");
        } else {
            t = t.replace(BULLET_LEAD, "").replace(EMOJI_LEAD, "");
        }
        if (t === before) break;
    }
    // 2. in fondo
    for (let i = 0; i < 6; i++) {
        const before = t;
        if (SYMBOL_ON_TRAIL.test(t) || WORD_ON_TRAIL.test(t)) {
            mark(true);
            t = t.replace(SYMBOL_ON_TRAIL, "").replace(WORD_ON_TRAIL, "");
        } else if (SYMBOL_OFF_TRAIL.test(t) || WORD_OFF_TRAIL.test(t)) {
            mark(false);
            t = t.replace(SYMBOL_OFF_TRAIL, "").replace(WORD_OFF_TRAIL, "");
        } else if (RATING_TRAIL.test(t)) {
            t = t.replace(RATING_TRAIL, "");
        } else {
            t = t.replace(EMOJI_TRAIL, "");     // dopo le spunte: ✅ va riconosciuto, non solo tolto
        }
        t = t.trim();
        if (t === before) break;
    }
    if (!t || /:\s*$/.test(t)) return null;              // "Film da vedere:" è un titolo della nota

    // 3. anno
    let year = null;
    let alt = null;
    const marked = YEAR_MARKED.exec(t);
    const spaced = marked ? null : YEAR_SPACED.exec(t);
    if (marked && plausibleYear(Number(marked[2] || marked[3]))) {
        t = marked[1].trim();
        year = Number(marked[2] || marked[3]);
    } else if (spaced && plausibleYear(Number(spaced[2]))) {
        alt = { title: cleanQuotes(spaced[1]).slice(0, TITLE_MAX), year: Number(spaced[2]) };
    }
    const title = cleanQuotes(t).slice(0, TITLE_MAX);
    if (title.length < 2 || !/[\p{L}\p{N}]/u.test(title)) return null;
    return { title, year, checked, alt: alt && alt.title.length >= 2 ? alt : null };
}

// Ricerche da provare, dalla più fedele alla più semplice, senza ripetizioni.
export function searchQueries(title) {
    const out = [];
    const add = (q) => {
        const c = cleanQuotes(String(q || "").replace(/\s+/g, " ")).replace(/[-–—:,;|/]+$/u, "").trim();
        if (c.length >= 2 && /[\p{L}\p{N}]/u.test(c) && !out.some((o) => o.toLowerCase() === c.toLowerCase())) out.push(c.slice(0, TITLE_MAX));
    };
    add(title);
    add(String(title).replace(/\s*[[(][^\])]*[\])]\s*/gu, " "));          // senza parti tra parentesi
    add(String(title).split(/\s+[-–—|]\s+|\s+\/\s+/u)[0]);                  // solo prima di " - " o " / "
    add(String(title).replace(/\s*[[(][^\])]*[\])]\s*/gu, " ").replace(/[^\p{L}\p{N}'’&:.!?\s-]+/gu, " "));   // senza simboli strani
    return out.slice(0, 4);
}

// Testo incollato (una nota, un elenco) -> [{ line, title, year, checked, alt?, queries }], senza doppioni.
// checked: true se la riga era spuntata, false se aveva una casella vuota, null se non si sa.
export function parseImportText(text) {
    if (typeof text !== "string") return [];
    let lines = text.split(/\r\n|\r|\n|\u2028|\u2029/).map((l) => l.trim()).filter(Boolean);
    // Una riga sola con più titoli separati da ";" o da almeno due ", ": la divido.
    if (lines.length === 1 && (lines[0].includes(";") || (lines[0].match(/,\s/g) || []).length >= 2)) {
        lines = lines[0].split(/;|,\s/).map((l) => l.trim()).filter(Boolean);
    }
    const out = [];
    const seen = new Set();
    for (const raw of lines) {
        const c = cleanLine(raw);
        if (!c) continue;
        const key = `${normTitle(c.title)}|${c.year || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = { line: raw.slice(0, 200), title: c.title, year: c.year, checked: c.checked, queries: searchQueries(c.title) };
        if (c.alt) item.alt = c.alt;
        out.push(item);
        if (out.length >= IMPORT_MAX) break;
    }
    return out;
}

const cleanQuotes = (t) => String(t).replace(/^["“«']+|["”»']+$/gu, "").trim();

// Titolo per i confronti: minuscolo, senza accenti, punteggiatura e articoli iniziali.
export function normTitle(t) {
    return String(t || "")
        .normalize("NFD").replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/^(?:il|lo|la|i|gli|le|l|the|a|an)\s+/u, "");
}

// Fra i risultati della ricerca, quello più probabile per la riga incollata.
// Con l'anno: lo stesso anno (o quello vicino). Senza: titolo identico, altrimenti il primo.
export function bestMatch(results, wanted) {
    if (!Array.isArray(results) || !results.length) return -1;
    const title = normTitle(wanted?.title);
    const sameTitle = (r) => normTitle(r.title) === title || normTitle(r.originalTitle) === title;
    if (Number.isInteger(wanted?.year)) {
        const y = wanted.year;
        let i = results.findIndex((r) => r.year === y && sameTitle(r));
        if (i < 0) i = results.findIndex((r) => r.year === y);
        if (i < 0) i = results.findIndex((r) => Number.isInteger(r.year) && Math.abs(r.year - y) === 1);
        if (i >= 0) return i;
    }
    const exact = results.findIndex(sameTitle);
    return exact >= 0 ? exact : 0;
}

// Chiave del documento per un film senza TMDB (titolo libero): "t_" + titolo semplificato (+ anno).
// Stesso titolo -> stessa chiave, così non entra due volte. Titoli senza lettere latine: un codice.
export function freeKey(title, year) {
    const base = normTitle(title).replace(/[^a-z0-9 ]/g, "").trim().replace(/\s+/g, "-").slice(0, 60).replace(/-+$/, "");
    const y = Number.isInteger(year) ? `-${year}` : "";
    if (base) return `t_${base}${y}`;
    let h = 5381;
    for (const ch of String(title || "")) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return `t_x${h.toString(36)}${y}`;
}
export const FREE_KEY_RE = /^t_[a-z0-9-]{1,72}$/;

// Chiave di un elemento della lista: l'id TMDB, o quella del titolo libero.
export const itemKey = (it) => (Number.isInteger(it?.tmdbId) && it.tmdbId > 0 ? String(it.tmdbId) : freeKey(it?.title, it?.year));

// Id TMDB dei film che il club ha già visto (serate segnate "visto").
export function clubSeenIds(weeks) {
    const ids = new Set();
    (weeks || []).forEach((w) => {
        if (w && w.status === "visto" && Number.isInteger(w.tmdbId) && w.tmdbId > 0) ids.add(w.tmdbId);
    });
    return ids;
}

// Titoli delle serate viste scritte a mano (senza TMDB), per i film della lista senza TMDB.
function clubSeenFreeTitles(weeks) {
    const titles = new Set();
    (weeks || []).forEach((w) => {
        if (w && w.status === "visto" && !Number.isInteger(w.tmdbId) && w.movieTitle) titles.add(normTitle(w.movieTitle));
    });
    return titles;
}

// Il club ha visto questo film? Con TMDB: stesso id. Senza: stesso titolo di una serata scritta a mano.
export function clubSawItem(it, weeks) {
    if (Number.isInteger(it?.tmdbId)) return clubSeenIds(weeks).has(it.tmdbId);
    const t = normTitle(it?.title);
    return !!t && clubSeenFreeTitles(weeks).has(t);
}

// Film della lista da segnare visti perché li ha visti il club.
// Non tocca quelli che la persona ha sistemato a mano ("manual").
export function toMarkSeenByClub(items, weeks) {
    const club = clubSeenIds(weeks);
    const free = clubSeenFreeTitles(weeks);
    return (items || []).filter((it) => !it.seen && !it.manual
        && (Number.isInteger(it.tmdbId) ? club.has(it.tmdbId) : free.has(normTitle(it.title))));
}

// Lista divisa in "da vedere" (prima gli ultimi aggiunti) e "visti" (prima gli ultimi visti).
const millis = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : (typeof ts === "number" ? ts : 0));
export function splitList(items) {
    const toSee = (items || []).filter((it) => !it.seen).sort((a, b) => millis(b.addedAt) - millis(a.addedAt));
    const seen = (items || []).filter((it) => it.seen).sort((a, b) => millis(b.seenAt) - millis(a.seenAt));
    return { toSee, seen };
}

// Da vedere che si possono proporre: non già in calendario in questa stanza.
export function proposable(items, weeks) {
    const scheduled = new Set((weeks || []).map((w) => w?.tmdbId).filter((id) => Number.isInteger(id)));
    const scheduledTitles = new Set((weeks || []).filter((w) => w && !Number.isInteger(w.tmdbId) && w.movieTitle).map((w) => normTitle(w.movieTitle)));
    return splitList(items).toSee.filter((it) => (Number.isInteger(it.tmdbId)
        ? !scheduled.has(it.tmdbId)
        : !scheduledTitles.has(normTitle(it.title))));
}
