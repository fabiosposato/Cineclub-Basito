// Logica pura dei consigli: niente DOM, niente rete, niente import. La usano il sito
// (js/consigliami.js) e i test (test/consigli.test.mjs). La normalizzazione dei titoli servirà
// identica anche nel Worker per i consigli con descrizione (fase 3).

export const MIN_UNLOCK = 2;        // film visti proposti da sé che sbloccano "Per te"
export const MAX_SOURCES = 5;       // film usati per chiedere i consigli (i più recenti)
export const SHOWN = 3;             // consigli mostrati

// Minuscolo, senza accenti, senza punteggiatura, spazi compressi.
// "L'Ultimo  Samurai!" -> "l ultimo samurai"
export function normalizeTitle(title) {
    return String(title || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}+/gu, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

const validTmdbId = (v) => Number.isInteger(v) && v > 0;

// Film che sbloccano i consigli: settimane della stanza proposte dall'utente, segnate "visto",
// di una settimana già passata (prima del lunedì corrente) e con un film TMDB.
// Ordinati dal più recente.
export function unlockingWeeks(weeks, uid, currentMonday) {
    return (weeks || [])
        .filter((w) => w.proposerUid === uid
            && w.status === "visto"
            && typeof w.startDate === "string" && w.startDate < currentMonday
            && validTmdbId(w.tmdbId))
        .sort((a, b) => b.startDate.localeCompare(a.startDate));
}

// Gli id da mandare al Worker: gli ultimi MAX_SOURCES film che sbloccano, senza doppioni.
export function sourceIds(unlocking) {
    return [...new Set(unlocking.map((w) => w.tmdbId))].slice(0, MAX_SOURCES);
}

// Cosa escludere: ogni film presente in una settimana della stanza, con qualsiasi proponente e
// stato. Per id TMDB e, per le settimane scritte a mano, per titolo normalizzato.
export function exclusionsFor(weeks) {
    const ids = new Set();
    const titles = new Set();
    for (const w of weeks || []) {
        if (validTmdbId(w.tmdbId)) ids.add(w.tmdbId);
        const t = normalizeTitle(w.movieTitle);
        if (t) titles.add(t);
    }
    return { ids, titles };
}

export function isExcluded(candidate, exclusions) {
    if (exclusions.ids.has(candidate.tmdbId)) return true;
    const t = normalizeTitle(candidate.title);
    const o = normalizeTitle(candidate.originalTitle);
    return (t && exclusions.titles.has(t)) || (o && exclusions.titles.has(o));
}

// I candidati del Worker, filtrati con le esclusioni della stanza: i primi `count`.
export function pickRecommendations(candidates, weeks, count = SHOWN) {
    const exclusions = exclusionsFor(weeks);
    return (candidates || []).filter((c) => !isExcluded(c, exclusions)).slice(0, count);
}

// "Simile a «Dune»" oppure "Simile a «Dune» e «Arrival»": i film dell'utente che lo consigliano.
export function becauseText(candidate, unlocking) {
    const titles = (candidate.because || [])
        .map((id) => unlocking.find((w) => w.tmdbId === id)?.movieTitle)
        .filter(Boolean)
        .slice(0, 2);
    if (!titles.length) return "";
    return `Simile a ${titles.map((t) => `«${t}»`).join(" e ")}`;
}
