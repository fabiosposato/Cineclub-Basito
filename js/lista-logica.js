// "La mia lista": funzioni pure (niente Firebase, niente pagina), provate in test/lista.test.mjs.

export const LIST_MAX = 1000;        // film al massimo nella lista di una persona
export const IMPORT_MAX = 150;       // titoli al massimo per ogni importazione
const TITLE_MAX = 100;               // il servizio accetta ricerche fino a 100 caratteri

// Segni con cui iniziano le righe di un elenco: trattini, puntini, numeri, caselle delle Note.
const LEADING_MARK = /^\s*(?:[-*+•·‣⁃–—>]+|\d{1,3}\s*[.)\]:-]|\[\s*[xX✓✔]?\s*\]|[☐☑☒✅✔✓◻◼▫▪■□●○◦⬜⬛🔲🔳]+)\s*/u;
const TRAILING_MARK = /\s*(?:[✅✔✓☑☒]+|\[\s*[xX✓✔]?\s*\])\s*$/u;
// Anno in fondo: "Heat (1995)", "Heat [1995]", "Heat - 1995", "Heat, 1995". Con il solo spazio ("Heat 1995")
// è ambiguo ("Blade Runner 2049"): lo tengo nel titolo e preparo un secondo tentativo senza.
const YEAR_MARKED = /^(.+?)\s*(?:[([]\s*((?:18|19|20)\d{2})\s*[)\]]|[,–—-]\s*((?:18|19|20)\d{2}))\s*$/u;
const YEAR_SPACED = /^(.+?)\s+((?:18|19|20)\d{2})$/u;
// Caselle spuntate o no (checklist delle Note, Markdown): spuntati -> già visti.
const CHECKED_LEAD = /^\s*(?:[-*+•]\s*)?(?:\[\s*[xX✓✔]\s*\]|[☑☒✅✔✓])/u;
const CHECKED_TRAIL = /(?:\[\s*[xX✓✔]\s*\]|[☑☒✅✔✓])\s*$/u;
const UNCHECKED_LEAD = /^\s*(?:[-*+•]\s*)?(?:\[\s*\]|[☐◻⬜🔲])/u;
const plausibleYear = (y) => y >= 1888 && y <= new Date().getFullYear() + 3;

// Testo incollato (una nota, un elenco) -> [{ line, title, year, checked }], senza doppioni.
// checked: true se la riga era spuntata, false se aveva una casella vuota, null se non si sa.
export function parseImportText(text) {
    if (typeof text !== "string") return [];
    let lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // Una riga sola con più titoli separati da ";" o da almeno due ", ": la divido.
    if (lines.length === 1 && (lines[0].includes(";") || (lines[0].match(/,\s/g) || []).length >= 2)) {
        lines = lines[0].split(/;|,\s/).map((l) => l.trim()).filter(Boolean);
    }
    const out = [];
    const seen = new Set();
    for (const raw of lines) {
        const checked = CHECKED_LEAD.test(raw) || CHECKED_TRAIL.test(raw) ? true : (UNCHECKED_LEAD.test(raw) ? false : null);
        let title = raw;
        for (let i = 0; i < 3; i++) title = title.replace(LEADING_MARK, "");
        title = title.replace(TRAILING_MARK, "").trim();
        if (!title || /:\s*$/.test(title)) continue;          // "Film da vedere:" è un titolo della nota
        let year = null;
        let alt = null;
        const marked = YEAR_MARKED.exec(title);
        const spaced = marked ? null : YEAR_SPACED.exec(title);
        if (marked && plausibleYear(Number(marked[2] || marked[3]))) {
            title = marked[1].trim();
            year = Number(marked[2] || marked[3]);
        } else if (spaced && plausibleYear(Number(spaced[2]))) {
            alt = { title: cleanQuotes(spaced[1]).slice(0, TITLE_MAX), year: Number(spaced[2]) };
        }
        title = cleanQuotes(title).slice(0, TITLE_MAX);
        if (title.length < 2) continue;
        const key = `${normTitle(title)}|${year || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = { line: raw.slice(0, 200), title, year, checked };
        if (alt && alt.title.length >= 2) item.alt = alt;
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
