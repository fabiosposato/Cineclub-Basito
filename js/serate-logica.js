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
