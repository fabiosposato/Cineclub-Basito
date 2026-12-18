// Logica pura dei voti ai film: niente DOM, niente rete. La usano js/app.js e i test.
//
// Il voto di una serata si apre all'ora della serata e si chiude all'ora della serata successiva.
// Quindi è aperto un solo film per volta. Dopo la chiusura il film passa nell'archivio in sola lettura
// (chi gestisce la stanza può comunque modificarlo). "Adesso" è una stringa AAAA-MM-GGTHH:MM, ora locale.

const isYmd = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const hasMovie = (w) => !!(w?.movieTitle && w.movieTitle.trim());

function addDays(ymd, days) {
    const [y, m, d] = ymd.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + days));
    return date.toISOString().slice(0, 10);
}

// Inizio della serata: data e ora. Le settimane vecchie senza data valgono dal lunedì della loro settimana.
export function startKey(week) {
    if (isYmd(week?.eventDate)) return `${week.eventDate}T${/^\d{2}:\d{2}$/.test(week.eventTime || "") ? week.eventTime : "00:00"}`;
    return isYmd(week?.startDate) ? `${week.startDate}T00:00` : "";
}

export function sortWeeks(weeks) {
    return [...(weeks || [])].filter((w) => isYmd(w?.startDate)).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

// Quando si chiude il voto di una settimana: all'inizio della prossima serata con una data.
// Se la serata successiva non ha ancora una data, il voto resta aperto finché non viene fissata (null).
// Le settimane senza data (le vecchie) si chiudono quando comincia la settimana dopo.
export function closesAt(week, sorted) {
    const i = sorted.findIndex((w) => w.id === week.id);
    if (i === -1) return null;
    const later = sorted.slice(i + 1);
    if (isYmd(week.eventDate)) {
        const next = later.find((w) => isYmd(w.eventDate));
        return next ? startKey(next) : null;
    }
    return later.length ? `${later[0].startDate}T00:00` : `${addDays(week.startDate, 7)}T00:00`;
}

// "future" (non ancora iniziata), "open" (si può votare), "closed" (archivio).
export function votingStatus(week, weeks, now) {
    const sorted = sortWeeks(weeks);
    const start = startKey(week);
    if (!start || now < start) return "future";
    const end = closesAt(week, sorted);
    return end && now >= end ? "closed" : "open";
}

// Il film da votare: l'ultimo che ha già avuto la sua serata e non è ancora chiuso.
export function openVotingWeek(weeks, now) {
    const open = sortWeeks(weeks)
        .filter((w) => hasMovie(w) && votingStatus(w, weeks, now) === "open");
    return open.length ? open[open.length - 1] : null;
}

// Film con una serata già iniziata, dal più recente: per il selettore (aperto per primo, poi l'archivio).
export function votableList(weeks, now) {
    return sortWeeks(weeks)
        .filter((w) => hasMovie(w) && votingStatus(w, weeks, now) !== "future")
        .reverse()
        .map((w) => ({ week: w, status: votingStatus(w, weeks, now) }));
}

// Film proposto per default: quello aperto; se non ce n'è, l'ultimo dell'archivio.
export function defaultVoteWeek(weeks, now) {
    const open = openVotingWeek(weeks, now);
    if (open) return open;
    const list = votableList(weeks, now);
    return list.length ? list[0].week : null;
}

// Chi può mettere o cambiare un voto su un film: chiunque finché è aperto, solo chi gestisce dopo.
export function canVoteOn(week, weeks, now, { manager }) {
    if (manager) return true;
    return votingStatus(week, weeks, now) === "open";
}
