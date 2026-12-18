// Logica pura delle date da confermare: niente DOM, niente rete. La usano js/serate.js e i test.
//
// Chi fissa o sposta la data la mette "proposta"; gli altri rispondono sì, no o forse
// (rooms/{stanza}/weeks/{settimana}/rsvp/{uid}). La data diventa "confermata" quando i sì arrivano
// ad almeno metà dei membri (lo fa il servizio Cloudflare), oppure quando la conferma chi gestisce la stanza.
// Le settimane vecchie con una data e senza dateStatus valgono come confermate.

export const ANSWERS = ["si", "no", "forse"];

const isYmd = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function dateState(week) {
    if (!isYmd(week?.eventDate)) return "none";
    return week.dateStatus === "proposta" ? "proposta" : "confermata";
}

// Una risposta vale solo per la data e l'ora attuali: se la proposta cambia, si risponde di nuovo.
const matches = (week, r) => r && r.date === week.eventDate && (r.time || "") === (week.eventTime || "");

export function tally(week, rsvps, members) {
    const out = { si: [], no: [], forse: [], needed: Math.ceil((members || []).length / 2) };
    for (const r of rsvps || []) {
        if (!(members || []).includes(r.uid) || !matches(week, r) || !ANSWERS.includes(r.answer)) continue;
        out[r.answer].push(r.uid);
    }
    out.reached = out.si.length >= out.needed && out.needed > 0;
    // Chi è nella stanza ma non ha ancora risposto a questa data.
    const answered = new Set([...out.si, ...out.no, ...out.forse]);
    out.missing = (members || []).filter((m) => !answered.has(m));
    return out;
}

export function myAnswer(week, rsvps, uid) {
    const r = (rsvps || []).find((x) => x.uid === uid);
    return matches(week, r) && ANSWERS.includes(r.answer) ? r.answer : null;
}

// Proposte che aspettano la mia risposta: settimane da qui in avanti, con la data non ancora passata.
export function pendingProposals(weeks, rsvpsByWeek, uid, currentMonday, today) {
    return (weeks || [])
        .filter((w) => dateState(w) === "proposta"
            && typeof w.startDate === "string" && w.startDate >= currentMonday
            && w.eventDate >= today
            && !myAnswer(w, rsvpsByWeek[w.id], uid))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
}

// Stato della data dopo un salvataggio dal modale della settimana.
//   - data tolta: nessuno stato;
//   - chi gestisce decide con la casella "data già confermata";
//   - un membro che fissa o sposta la data la propone; se non la tocca, resta com'era (null = non cambiare).
export function nextDateStatus(before, after, { manager, confirmNow, uid }) {
    if (!isYmd(after.eventDate)) return { dateStatus: "", confirmedBy: "" };
    const moved = after.eventDate !== (before.eventDate || "") || (after.eventTime || "") !== (before.eventTime || "");
    if (manager) {
        if (confirmNow) {
            return !moved && dateState(before) === "confermata" && before.dateStatus === "confermata"
                ? null
                : { dateStatus: "confermata", confirmedBy: uid };
        }
        return moved || dateState(before) !== "proposta" ? { dateStatus: "proposta", confirmedBy: "" } : null;
    }
    return moved ? { dateStatus: "proposta", confirmedBy: "" } : null;
}

// --- Perché non ci sei ---
// Dopo "Forse" o "No" si può dire perché: "visto" (il film l'ho già visto) o "data" (non riesco quella sera).
// È facoltativo e non cambia la risposta.

export const REASONS = ["visto", "data"];

export const reasonOf = (r) => (r && REASONS.includes(r.reason) ? r.reason : "");

// Il motivo si chiede solo dopo "Forse" o "No".
export const asksReason = (answer) => answer === "no" || answer === "forse";

// Chi ha detto di aver già visto il film (con un "No" o un "Forse"), senza chi chiede il conto.
export function seenByVotes(rsvps, members, excludeUid = "") {
    const out = [];
    for (const r of rsvps || []) {
        if (!(members || []).includes(r.uid) || r.uid === excludeUid) continue;
        if (asksReason(r.answer) && reasonOf(r) === "visto" && !out.includes(r.uid)) out.push(r.uid);
    }
    return out;
}

// --- Spostare una serata già confermata ---
// Chi non riesce propone un'altra data e un altro orario (week.altDate, altTime, altBy). Rispondono "Va bene"
// o "Non va bene" (rooms/{stanza}/weeks/{settimana}/altRsvp/{uid}) solo quelli che avevano detto "Ci sono"
// alla data attuale. Se tutti accettano la serata si sposta da sola; se anche uno solo rifiuta decide
// chi ha proposto il film o chi gestisce la stanza. Chi propone la nuova data accetta di suo.

export const ALT_ANSWERS = ["si", "no"];

export const hasAlt = (week) => isYmd(week?.altDate);

const altMatches = (week, r) => r && r.date === week.altDate && (r.time || "") === (week.altTime || "");

// Chi ha detto "Ci sono" alla data attuale (e quindi vota lo spostamento).
export function altEligible(week, rsvps, members) {
    return (members || []).filter((m) => (rsvps || []).some((r) => r.uid === m && r.answer === "si" && matches(week, r)));
}

export function altTally(week, rsvps, altRsvps, members) {
    if (!hasAlt(week)) return null;
    const eligible = altEligible(week, rsvps, members);
    const out = { eligible, yes: [], no: [], waiting: [] };
    for (const uid of eligible) {
        const a = (altRsvps || []).find((r) => r.uid === uid && altMatches(week, r) && ALT_ANSWERS.includes(r.answer));
        if (uid === week.altBy || a?.answer === "si") out.yes.push(uid);
        else if (a?.answer === "no") out.no.push(uid);
        else out.waiting.push(uid);
    }
    out.allYes = eligible.length > 0 && out.no.length === 0 && out.waiting.length === 0;
    out.disputed = out.no.length > 0;
    out.nobody = eligible.length === 0;
    return out;
}

export function myAltAnswer(week, altRsvps, uid) {
    const a = (altRsvps || []).find((r) => r.uid === uid);
    return hasAlt(week) && altMatches(week, a) && ALT_ANSWERS.includes(a.answer) ? a.answer : null;
}

// Decide chi ha proposto il film di quella settimana e chi gestisce la stanza.
export const canDecideAlt = (week, uid, manager) => !!manager || (!!uid && week?.proposerUid === uid);

// Si può proporre di spostare solo una serata confermata, non ancora passata e senza un'altra proposta aperta.
export function canProposeAlt(week, today) {
    return week?.dateStatus === "confermata" && isYmd(week.eventDate) && week.eventDate >= today && !hasAlt(week);
}
