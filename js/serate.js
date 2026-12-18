// Date da confermare: risposte "Ci sei?" sulle card, riquadro che chiede la risposta all'apertura
// dell'app (e dal tocco sulla notifica), conferma della data da parte di chi gestisce la stanza.
//
// Le risposte stanno in rooms/{stanza}/weeks/{settimana}/rsvp/{uid}. Dopo un "sì" il sito chiede al
// servizio Cloudflare (POST /rsvp) di controllare se si è arrivati ad almeno metà dei membri: in quel
// caso è il servizio a segnare la data come confermata e ad avvisare tutti.
import { collection, doc, onSnapshot, setDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { api, escapeHtml, searchEnabled } from "./tmdb.js";
import { notifyOthers } from "./notifiche.js";
import {
    dateState, tally, myAnswer, pendingProposals,
    reasonOf, asksReason, seenByVotes, hasAlt, altTally, myAltAnswer, canDecideAlt, canProposeAlt
} from "./serate-logica.js";

const SHOWN_KEY = "cineclub_rsvp_mostrati";
const LABELS = { si: "✅ Ci sono", no: "❌ No", forse: "🤔 Forse" };

let ctx = {
    db: null,
    // () => { roomId, uid, weeks, members, manager, member, currentMonday, today } della stanza aperta
    getState: () => null,
    memberName: (uid) => uid,
    eventLabel: () => "",
    selectRoom: () => {},
    isMemberOfRoom: () => false,
    openModal: () => {},
    closeModal: () => {},
    isAnyModalOpen: () => false,
    showToast: () => {},
    render: () => {}
};

const rsvps = {};          // weekId -> [{ uid, answer, date, time, reason }]
const listeners = {};      // weekId -> stop
const altRsvps = {};       // weekId -> [{ uid, answer, date, time }] risposte a una data alternativa
const altListeners = {};   // weekId -> stop
const seenCounts = {};     // weekId -> quante persone hanno già visto il film (solo il numero)
const seenKeys = {};       // weekId -> cosa avevo chiesto, per non richiederlo se non cambia niente
let listenRoom = null;
let linkTarget = null;     // { roomId, weekId } dal tocco su una notifica
let popupWeekId = null;

const $ = (id) => document.getElementById(id);

export function initSerate(options) {
    ctx = { ...ctx, ...options };
    takeLinkFromUrl();
    // App già aperta: il service worker passa il tocco sulla notifica con un messaggio.
    navigator.serviceWorker?.addEventListener("message", (e) => {
        if (e.data?.type === "rsvp" && typeof e.data.roomId === "string" && typeof e.data.weekId === "string") {
            linkTarget = { roomId: e.data.roomId, weekId: e.data.weekId };
            followLink();
        }
    });
}

function takeLinkFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const value = params.get("rsvp") || "";
    const m = /^([A-Za-z0-9_-]{1,128}):([A-Za-z0-9_-]{1,128})$/.exec(value);
    if (m) linkTarget = { roomId: m[1], weekId: m[2] };
    if (params.has("rsvp")) {
        params.delete("rsvp");
        const rest = params.toString();
        history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
    }
}

// Chiamata dopo ogni aggiornamento dei dati: segue le risposte delle settimane con una data,
// da questa settimana in avanti, e apre il riquadro se serve.
export function syncSerate() {
    const st = ctx.getState();
    if (!st) {
        stopSerate();
        return;
    }
    if (listenRoom !== st.roomId) stopSerate();
    listenRoom = st.roomId;
    const wanted = new Set(st.weeks
        .filter((w) => dateState(w) !== "none" && w.startDate >= st.currentMonday)
        .map((w) => w.id));
    for (const weekId of wanted) {
        if (listeners[weekId]) continue;
        const roomId = st.roomId;
        listeners[weekId] = onSnapshot(collection(ctx.db, "rooms", roomId, "weeks", weekId, "rsvp"), (snap) => {
            if (listenRoom !== roomId) return;
            rsvps[weekId] = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
            ctx.render();
            maybeShowPopup();
        }, () => { /* senza permesso o offline: niente risposte da mostrare */ });
    }
    for (const weekId of Object.keys(listeners)) {
        if (!wanted.has(weekId)) {
            listeners[weekId]();
            delete listeners[weekId];
            delete rsvps[weekId];
        }
    }
    // Risposte alle date alternative, solo per le serate che ne hanno una aperta.
    const wantedAlt = new Set(st.weeks.filter((w) => hasAlt(w) && w.startDate >= st.currentMonday).map((w) => w.id));
    for (const weekId of wantedAlt) {
        if (altListeners[weekId]) continue;
        const roomId = st.roomId;
        altListeners[weekId] = onSnapshot(collection(ctx.db, "rooms", roomId, "weeks", weekId, "altRsvp"), (snap) => {
            if (listenRoom !== roomId) return;
            altRsvps[weekId] = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
            ctx.render();
            maybeShowPopup();
        }, () => { /* senza permesso o offline: niente risposte da mostrare */ });
    }
    for (const weekId of Object.keys(altListeners)) {
        if (!wantedAlt.has(weekId)) {
            altListeners[weekId]();
            delete altListeners[weekId];
            delete altRsvps[weekId];
        }
    }
    fetchSeenCounts(st);
    followLink();
    maybeShowPopup();
}

export function stopSerate() {
    Object.values(listeners).forEach((stop) => stop());
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    Object.keys(rsvps).forEach((k) => delete rsvps[k]);
    Object.values(altListeners).forEach((stop) => stop());
    Object.keys(altListeners).forEach((k) => delete altListeners[k]);
    Object.keys(altRsvps).forEach((k) => delete altRsvps[k]);
    Object.keys(seenCounts).forEach((k) => delete seenCounts[k]);
    Object.keys(seenKeys).forEach((k) => delete seenKeys[k]);
    listenRoom = null;
}

// Quante persone hanno già visto il film delle prossime serate: solo un numero, lo calcola il servizio
// (voti "già visto" e liste condivise). Si richiede di nuovo solo se cambia qualcosa.
function fetchSeenCounts(st) {
    if (!st.member || !searchEnabled() || !navigator.onLine) return;
    const weeks = st.weeks
        .filter((w) => w.startDate >= st.currentMonday && Number.isInteger(w.tmdbId) && w.tmdbId > 0 && w.status !== "visto")
        .slice(0, 6);
    for (const w of weeks) {
        if (dateState(w) !== "none" && !(w.id in rsvps)) continue;   // aspetto i voti
        const key = `${st.roomId}|${w.tmdbId}|${seenByVotes(rsvps[w.id], st.members, st.uid).join(",")}`;
        if (seenKeys[w.id] === key) continue;
        seenKeys[w.id] = key;
        const roomId = st.roomId;
        api("/seen-count", { body: { roomId, weekId: w.id, tmdbId: w.tmdbId } })
            .then((res) => {
                if (listenRoom !== roomId || !Number.isInteger(res.count)) return;
                seenCounts[w.id] = res.count;
                ctx.render();
            })
            .catch(() => { /* senza il numero la card resta com'è */ });
    }
}

const seenLineHtml = (week) => {
    const n = seenCounts[week.id] || 0;
    return n > 0
        ? `<p class="pr-2 text-[11px] text-sky-300">👀 ${n === 1 ? "1 persona ha già visto questo film" : `${n} persone hanno già visto questo film`}</p>`
        : "";
};

// --- Card della settimana ---

function namesOf(uids) {
    return uids.length ? uids.map((u) => escapeHtml(ctx.memberName(u))).join(", ") : "—";
}

const CHIP = "min-h-7 rounded-lg border px-2 text-[11px] font-semibold transition";
const chipClass = (on) => `${CHIP} ${on ? "border-amber-500 bg-amber-500 text-zinc-950" : "border-zinc-700 bg-zinc-800/80 text-zinc-200 hover:bg-zinc-700"}`;

// "Perché?" dopo un Forse o un No: facoltativo. Sulla serata confermata c'è anche la strada per proporre un'altra data.
function reasonRowHtml(week, st, mine, canAlt) {
    if (!st.member || !asksReason(mine)) return "";
    const reason = reasonOf((rsvps[week.id] || []).find((r) => r.uid === st.uid));
    const id = escapeHtml(week.id);
    return `
        <div class="flex flex-wrap items-center gap-1.5 pr-1" role="group" aria-label="Perché?">
            <span class="shrink-0 text-[11px] text-zinc-400">Perché?</span>
            <button type="button" data-action="rsvp-reason" data-week="${id}" data-reason="visto" aria-pressed="${reason === "visto"}" class="${chipClass(reason === "visto")}">👀 Ho già visto il film</button>
            <button type="button" data-action="rsvp-reason" data-week="${id}" data-reason="data" aria-pressed="${reason === "data"}" class="${chipClass(reason === "data")}">🗓️ Non riesco quella sera</button>
            ${canAlt ? `<button type="button" data-action="alt-open" data-week="${id}" class="${chipClass(false)} text-sky-300">🔄 Proponi un'altra data</button>` : ""}
        </div>`;
}

const namesLine = (label, uids) => (uids.length ? `${label}: ${namesOf(uids)}` : "");

// Proposta di spostare una serata già confermata: chi risponde, a che punto è, chi decide.
function altBoxHtml(week, st) {
    if (!hasAlt(week) || week.dateStatus !== "confermata") return "";
    const alt = altRsvps[week.id] || [];
    const t = altTally(week, rsvps[week.id] || [], alt, st.members);
    const id = escapeHtml(week.id);
    const when = escapeHtml(ctx.eventLabel({ eventDate: week.altDate, eventTime: week.altTime }));
    const mine = myAltAnswer(week, alt, st.uid);
    const votes = st.member && t.eligible.includes(st.uid) && st.uid !== week.altBy;
    const decides = st.member && canDecideAlt(week, st.uid, st.manager);
    const mayWithdraw = st.member && (week.altBy === st.uid || st.manager);
    const answerBtn = (a, label) => `
        <button type="button" data-action="alt-answer" data-week="${id}" data-answer="${a}" aria-pressed="${mine === a}"
            class="min-h-9 flex-1 rounded-lg border px-2 text-[11px] font-semibold transition ${mine === a
                ? "border-amber-500 bg-amber-500 text-zinc-950"
                : "border-zinc-700 bg-zinc-800/80 text-zinc-200 hover:bg-zinc-700"}">${label}</button>`;
    const status = t.nobody
        ? "Nessuno aveva detto «Ci sono»: decide chi ha proposto il film o un admin."
        : [`✅ ${t.yes.length} · ❌ ${t.no.length} · ⏳ ${t.waiting.length}`,
            namesLine("Non va bene a", t.no), namesLine("Aspettiamo", t.waiting)].filter(Boolean).join(" · ");
    return `
        <div class="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs text-zinc-200">
            <p class="font-semibold">🔄 ${escapeHtml(ctx.memberName(week.altBy))} propone di spostare a <span class="text-sky-300">${when}</span></p>
            <p class="text-[11px] leading-relaxed text-zinc-400">${status}</p>
            ${votes ? `<div class="flex gap-1.5" role="group" aria-label="Va bene la nuova data?">${answerBtn("si", "✅ Va bene")}${answerBtn("no", "❌ Non va bene")}</div>` : ""}
            ${decides ? `
            <div class="space-y-1">
                <p class="text-[10px] text-zinc-500">${t.disputed || t.nobody ? "Decidi tu:" : "Puoi anche decidere subito:"}</p>
                <div class="flex gap-1.5">
                    <button type="button" data-action="alt-decide" data-week="${id}" data-decision="move" class="min-h-8 flex-1 rounded-lg border border-emerald-600/50 bg-emerald-950/60 px-2 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-900/70">Sposta${t.disputed ? " lo stesso" : ""}</button>
                    <button type="button" data-action="alt-decide" data-week="${id}" data-decision="keep" class="min-h-8 flex-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2 text-[11px] font-semibold text-zinc-200 transition hover:bg-zinc-700">Tieni la data vecchia</button>
                </div>
            </div>` : ""}
            ${mayWithdraw ? `<button type="button" data-action="alt-withdraw" data-week="${id}" class="text-[11px] font-semibold text-zinc-400 hover:text-zinc-200">Ritira la proposta</button>` : ""}
            <p class="text-[10px] text-zinc-500">Si sposta da sola se accettano tutti quelli che c'erano.</p>
        </div>`;
}

// Il riquadro della data sulla card. `calendarButton` è il pulsante "Calendario" già pronto.
export function dateBlockHtml(week, calendarButton) {
    const st = ctx.getState();
    const state = dateState(week);
    if (state === "none" || !st) return "";
    const when = escapeHtml(ctx.eventLabel(week));
    const list = rsvps[week.id] || [];

    if (state === "confermata") {
        const t = tally(week, list, st.members);
        // Anche a data confermata si può cambiare risposta, fino al giorno della serata.
        // Solo per le date confermate davvero: le serate di prima delle conferme restano come prima.
        const canAnswer = st.member && week.dateStatus === "confermata" && week.eventDate >= (st.today || "");
        const mine = canAnswer ? myAnswer(week, list, st.uid) : null;
        const groups = [["✅ Ci sono", t.si], ["❌ No", t.no], ["🤔 Forse", t.forse]].filter(([, l]) => l.length);
        const summary = canAnswer
            ? groups.map(([label, l]) => `${label}: ${namesOf(l)}`).join(" · ")
            : (t.si.length ? `Ci sono: ${namesOf(t.si)}` : "");
        return `
            <div class="space-y-1 rounded-xl border border-zinc-800 bg-zinc-800/60 py-1.5 pl-3 pr-1.5 text-xs text-zinc-200">
                <div class="flex items-center justify-between gap-2">
                    <span class="flex min-w-0 flex-wrap items-center gap-1.5 font-semibold"><span class="text-amber-400">📅</span>${when}
                        ${week.dateStatus === "confermata" ? `<span class="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">✅ Confermata</span>` : ""}</span>
                    ${calendarButton}
                </div>
                ${canAnswer ? `
                <div class="flex items-center gap-1.5 pr-1" role="group" aria-label="Ci sei?">
                    <span class="shrink-0 text-[11px] text-zinc-400">Ci sei?</span>
                    ${["si", "no", "forse"].map((a) => `
                    <button type="button" data-action="rsvp-answer" data-week="${escapeHtml(week.id)}" data-answer="${a}" aria-pressed="${mine === a}"
                        class="min-h-7 flex-1 rounded-lg border px-1 text-[11px] font-semibold transition ${mine === a
                            ? "border-amber-500 bg-amber-500 text-zinc-950"
                            : "border-zinc-700 bg-zinc-800/80 text-zinc-200 hover:bg-zinc-700"}">${LABELS[a]}</button>`).join("")}
                </div>` : ""}
                ${summary ? `<p class="pr-2 text-[11px] text-zinc-400">${summary}</p>` : ""}
                ${canAnswer ? reasonRowHtml(week, st, mine, canProposeAlt(week, st.today || "")) : ""}
                ${seenLineHtml(week)}
                ${altBoxHtml(week, st)}
            </div>`;
    }

    const t = tally(week, list, st.members);
    const mine = myAnswer(week, list, st.uid);
    const buttons = st.member ? `
        <div class="grid grid-cols-3 gap-1.5" role="group" aria-label="Ci sei?">
            ${["si", "no", "forse"].map((a) => `
            <button type="button" data-action="rsvp-answer" data-week="${escapeHtml(week.id)}" data-answer="${a}" aria-pressed="${mine === a}"
                class="min-h-9 rounded-lg border px-1.5 text-[11px] font-semibold transition ${mine === a
                    ? "border-amber-500 bg-amber-500 text-zinc-950"
                    : "border-zinc-700 bg-zinc-800/80 text-zinc-200 hover:bg-zinc-700"}">${LABELS[a]}</button>`).join("")}
        </div>` : "";
    return `
        <div class="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs text-zinc-200">
            <div class="flex items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-1.5 font-semibold"><span class="text-amber-400">📅</span>${when}</span>
                <span class="shrink-0 rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">Da confermare · ${t.si.length}/${t.needed} sì</span>
            </div>
            ${buttons}
            ${reasonRowHtml(week, st, mine, false)}
            <p class="text-[11px] leading-relaxed text-zinc-400">${[
                ["✅ Ci sono", t.si], ["❌ No", t.no], ["🤔 Forse", t.forse]
            ].filter(([, list]) => list.length).map(([label, list]) => `${label}: ${namesOf(list)}`).join(" · ") || "Ancora nessuna risposta."}
                ${t.missing.length ? `<br><span class="text-zinc-500">⏳ Non ha ancora risposto: ${namesOf(t.missing)}</span>` : ""}</p>
            ${seenLineHtml(week)}
            <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] text-zinc-500">Si conferma da sola con ${t.needed} sì su ${st.members.length}.</span>
                <span class="flex shrink-0 items-center gap-1">
                    ${st.manager ? `<button type="button" data-action="confirm-date" data-week="${escapeHtml(week.id)}" class="rounded-lg border border-emerald-600/50 bg-emerald-950/60 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-900/70">Conferma data</button>` : ""}
                    ${calendarButton}
                </span>
            </div>
        </div>`;
}

// --- Risposte e conferma ---

async function writeAnswer(week, answer) {
    const st = ctx.getState();
    await setDoc(doc(ctx.db, "rooms", st.roomId, "weeks", week.id, "rsvp", st.uid), {
        answer,
        date: week.eventDate,
        time: week.eventTime || "",
        updatedAt: serverTimestamp()
    });
    // Un sì può bastare a confermare: lo controlla il servizio, che poi avvisa tutti.
    if (answer === "si" && searchEnabled() && navigator.onLine) {
        api("/rsvp", { body: { roomId: st.roomId, weekId: week.id } }).catch(() => {});
    }
}

async function answer(weekId, value) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member) return;
    const open = dateState(week) === "proposta"
        || (week.dateStatus === "confermata" && week.eventDate >= (st.today || ""));
    if (!open) return;
    try {
        await writeAnswer(week, value);
        ctx.showToast(value === "si" ? "Ci sei! ✅" : value === "no" ? "Risposta salvata: non ci sei" : "Risposta salvata: forse");
    } catch {
        ctx.showToast("Risposta non salvata: controlla la connessione.");
    }
    if (popupWeekId === weekId) {
        // Dopo un Forse o un No chiedo (senza obbligo) perché; con un sì ho finito.
        if (asksReason(value)) {
            openReasonStep(week);
            return;
        }
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
}

// --- Perché non ci sei ---

async function setReason(weekId, reason) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member) return null;
    const mine = myAnswer(week, rsvps[weekId], st.uid);
    if (!asksReason(mine)) return null;
    const current = reasonOf((rsvps[weekId] || []).find((r) => r.uid === st.uid));
    const next = current === reason ? "" : reason;       // lo stesso tocco due volte lo toglie
    try {
        await setDoc(doc(ctx.db, "rooms", st.roomId, "weeks", weekId, "rsvp", st.uid), {
            answer: mine,
            date: week.eventDate,
            time: week.eventTime || "",
            ...(next ? { reason: next } : {}),
            updatedAt: serverTimestamp()
        });
    } catch {
        ctx.showToast("Non salvato: controlla la connessione.");
        return null;
    }
    return { week, next };
}

async function reasonAction(weekId, reason) {
    const done = await setReason(weekId, reason);
    if (!done) return;
    const st = ctx.getState();
    if (done.next === "data" && canProposeAlt(done.week, st.today || "")) {
        openAltForm(done.week);   // "Non riesco": si può proporre un'altra data (o lasciar perdere)
        return;
    }
    if (popupWeekId === weekId) {
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
    ctx.showToast(done.next === "visto" ? "Segnato: hai già visto il film 👀" : done.next === "data" ? "Segnato: non riesci quella sera" : "Motivo tolto");
}

function openReasonStep(week) {
    const id = escapeHtml(week.id);
    $("rsvp-modal-body").innerHTML = `
        <h3 id="rsvp-modal-title" class="text-lg font-extrabold leading-tight text-white">Perché?</h3>
        <p class="text-xs text-zinc-400">Se vuoi dirlo agli altri. Non è obbligatorio.</p>
        <div class="grid gap-2 pt-1">
            <button type="button" data-action="rsvp-reason" data-week="${id}" data-reason="visto" class="min-h-12 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-sm font-bold text-zinc-100 transition hover:bg-zinc-700">👀 Ho già visto il film</button>
            <button type="button" data-action="rsvp-reason" data-week="${id}" data-reason="data" class="min-h-12 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-sm font-bold text-zinc-100 transition hover:bg-zinc-700">🗓️ Non riesco quella sera</button>
        </div>
        <button type="button" data-action="rsvp-later" class="w-full py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200">Preferisco non dirlo</button>`;
}

// --- Data alternativa ---

function openAltForm(week) {
    const st = ctx.getState();
    popupWeekId = week.id;
    const min = st.today || "";
    $("rsvp-modal-body").innerHTML = `
        <h3 id="rsvp-modal-title" class="text-lg font-extrabold leading-tight text-white">Proponi un'altra data</h3>
        <p class="text-xs text-zinc-400">Adesso è ${escapeHtml(ctx.eventLabel(week).toLowerCase())}. La proposta arriva a chi aveva detto «Ci sono»: se accettano tutti, la serata si sposta da sola.</p>
        <div class="flex gap-2">
            <input type="date" id="alt-date" min="${escapeHtml(min)}" value="${escapeHtml(week.eventDate)}" class="input min-w-0 flex-1" aria-label="Nuovo giorno">
            <input type="time" id="alt-time" step="300" value="${escapeHtml(week.eventTime || "21:00")}" class="input w-28" aria-label="Nuova ora">
        </div>
        <button type="button" data-action="alt-submit" data-week="${escapeHtml(week.id)}" class="btn-primary w-full py-2.5">Proponi</button>
        <button type="button" data-action="rsvp-later" class="w-full py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200">Preferisco non proporre nulla</button>`;
    ctx.openModal("rsvp-modal");
}

const ALT_STATE_TEXT = {
    moved: "Serata spostata ✅",
    disputed: "Risposta salvata. Qualcuno non può: decide chi ha proposto il film.",
    nobody: "Proposta inviata: decide chi ha proposto il film.",
    waiting: "Risposta salvata.",
    kept: "Resta la data vecchia.",
    none: "Fatto."
};

// Dopo ogni risposta il servizio controlla se si può spostare. Se non risponde, le risposte restano salvate.
async function checkAlt(roomId, weekId) {
    if (!searchEnabled() || !navigator.onLine) return null;
    try {
        return await api("/alt", { body: { roomId, weekId, action: "check" } });
    } catch {
        return null;
    }
}

async function altSubmit(weekId) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member || !canProposeAlt(week, st.today || "")) return;
    const date = $("alt-date")?.value || "";
    const time = $("alt-time")?.value || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < (st.today || "")) {
        ctx.showToast("Scegli un giorno che non sia già passato.");
        return;
    }
    if (date === week.eventDate && time === (week.eventTime || "")) {
        ctx.showToast("È la stessa data di adesso: scegline un'altra.");
        return;
    }
    try {
        await updateDoc(doc(ctx.db, "rooms", st.roomId, "weeks", weekId), {
            altDate: date, altTime: time, altBy: st.uid, updatedAt: serverTimestamp(), updatedBy: st.uid
        });
    } catch {
        ctx.showToast("Proposta non salvata: controlla la connessione.");
        return;
    }
    popupWeekId = null;
    ctx.closeModal("rsvp-modal");
    notifyOthers(st.roomId, weekId, ["alt"]);
    const res = await checkAlt(st.roomId, weekId);
    ctx.showToast(res?.state === "moved" ? ALT_STATE_TEXT.moved : "Proposta inviata a chi aveva detto «Ci sono».");
}

async function altAnswer(weekId, value) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member || !hasAlt(week) || !["si", "no"].includes(value)) return;
    try {
        await setDoc(doc(ctx.db, "rooms", st.roomId, "weeks", weekId, "altRsvp", st.uid), {
            answer: value, date: week.altDate, time: week.altTime || "", updatedAt: serverTimestamp()
        });
    } catch {
        ctx.showToast("Risposta non salvata: controlla la connessione.");
        return;
    }
    if (popupWeekId === weekId) {
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
    const res = await checkAlt(st.roomId, weekId);
    ctx.showToast(ALT_STATE_TEXT[res?.state] || ALT_STATE_TEXT.waiting);
}

async function altDecide(weekId, decision) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member || !hasAlt(week) || !canDecideAlt(week, st.uid, st.manager)) return;
    try {
        const res = await api("/alt", { body: { roomId: st.roomId, weekId, action: "decide", decision } });
        ctx.showToast(ALT_STATE_TEXT[res.state] || ALT_STATE_TEXT.none);
    } catch {
        ctx.showToast("Non sono riuscito a decidere: riprova tra poco.");
    }
}

async function altWithdraw(weekId) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.member || !hasAlt(week) || (week.altBy !== st.uid && !st.manager)) return;
    try {
        await updateDoc(doc(ctx.db, "rooms", st.roomId, "weeks", weekId), {
            altDate: "", altTime: "", altBy: "", updatedAt: serverTimestamp(), updatedBy: st.uid
        });
        ctx.showToast("Proposta ritirata.");
    } catch {
        ctx.showToast("Non sono riuscito a ritirarla: controlla la connessione.");
    }
}

// All'apertura dell'app: se c'è una proposta di spostamento che aspetta la mia risposta la chiedo una volta.
function openAltAsk(week) {
    const st = ctx.getState();
    popupWeekId = week.id;
    markShown(altPopupId(st.roomId, week));
    const id = escapeHtml(week.id);
    $("rsvp-modal-body").innerHTML = `
        <p class="text-[11px] font-bold uppercase tracking-wider text-sky-300">Serata di ${escapeHtml(ctx.memberName(week.proposerUid))}</p>
        <h3 id="rsvp-modal-title" class="text-lg font-extrabold leading-tight text-white">${escapeHtml(ctx.memberName(week.altBy))} propone di spostare la serata</h3>
        <p class="text-sm text-zinc-300">Da ${escapeHtml(ctx.eventLabel(week).toLowerCase())} a <strong class="text-sky-300">${escapeHtml(ctx.eventLabel({ eventDate: week.altDate, eventTime: week.altTime }).toLowerCase())}</strong>. Ti va bene?</p>
        <div class="grid grid-cols-2 gap-2 pt-1">
            <button type="button" data-action="alt-answer" data-week="${id}" data-answer="si" class="min-h-12 rounded-xl border border-zinc-700 bg-zinc-800 text-sm font-bold text-zinc-100 transition hover:bg-zinc-700">✅ Va bene</button>
            <button type="button" data-action="alt-answer" data-week="${id}" data-answer="no" class="min-h-12 rounded-xl border border-zinc-700 bg-zinc-800 text-sm font-bold text-zinc-100 transition hover:bg-zinc-700">❌ Non va bene</button>
        </div>
        <button type="button" data-action="rsvp-later" class="w-full py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200">Rispondo più tardi</button>`;
    ctx.openModal("rsvp-modal");
}

const altPopupId = (roomId, w) => `alt:${roomId}:${w.id}:${w.altDate}:${w.altTime || ""}`;

// Proposte di spostamento che aspettano la mia risposta (sono tra quelli che c'erano, non l'ho fatta io).
function pendingAlt(st) {
    return st.weeks
        .filter((w) => hasAlt(w) && w.dateStatus === "confermata" && w.startDate >= st.currentMonday && w.eventDate >= (st.today || "")
            && w.id in rsvps && w.id in altRsvps && w.altBy !== st.uid)
        .filter((w) => altTally(w, rsvps[w.id], altRsvps[w.id], st.members).eligible.includes(st.uid) && !myAltAnswer(w, altRsvps[w.id], st.uid))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
}

// Chi fissa o sposta la data è il primo a esserci.
export async function answerOwnProposal(week) {
    try {
        await writeAnswer(week, "si");
    } catch { /* non grave: può rispondere dalla card */ }
}

async function confirmDate(weekId) {
    const st = ctx.getState();
    const week = st?.weeks.find((w) => w.id === weekId);
    if (!week || !st.manager || dateState(week) !== "proposta") return;
    try {
        await updateDoc(doc(ctx.db, "rooms", st.roomId, "weeks", weekId), {
            dateStatus: "confermata",
            confirmedBy: st.uid,
            updatedAt: serverTimestamp(),
            updatedBy: st.uid
        });
        ctx.showToast("Data confermata ✅");
        notifyOthers(st.roomId, weekId, ["confirmed"]);
    } catch {
        ctx.showToast("Non sono riuscito a confermare: controlla la connessione.");
    }
}

// --- Riquadro "Ci sei?" ---

function shownSet() {
    try { return new Set(JSON.parse(sessionStorage.getItem(SHOWN_KEY) || "[]")); } catch { return new Set(); }
}

function markShown(id) {
    try {
        const set = shownSet();
        set.add(id);
        sessionStorage.setItem(SHOWN_KEY, JSON.stringify([...set].slice(-50)));
    } catch { /* niente */ }
}

const popupId = (roomId, w) => `${roomId}:${w.id}:${w.eventDate}:${w.eventTime || ""}`;

function openPopup(week) {
    const st = ctx.getState();
    const mine = myAnswer(week, rsvps[week.id], st.uid);
    popupWeekId = week.id;
    markShown(popupId(st.roomId, week));
    const film = typeof week.movieTitle === "string" && week.movieTitle.trim() ? `«${escapeHtml(week.movieTitle)}»` : "Film ancora da scegliere";
    $("rsvp-modal-body").innerHTML = `
        <p class="text-[11px] font-bold uppercase tracking-wider text-sky-300">Serata di ${escapeHtml(ctx.memberName(week.proposerUid))}</p>
        <h3 id="rsvp-modal-title" class="text-lg font-extrabold leading-tight text-white">Ci sei ${escapeHtml(ctx.eventLabel(week).toLowerCase())}?</h3>
        <p class="text-sm text-zinc-300">${film}</p>
        <div class="grid grid-cols-3 gap-2 pt-1">
            ${["si", "no", "forse"].map((a) => `
            <button type="button" data-action="rsvp-answer" data-week="${escapeHtml(week.id)}" data-answer="${a}" aria-pressed="${mine === a}"
                class="min-h-12 rounded-xl border text-sm font-bold transition ${mine === a
                    ? "border-amber-500 bg-amber-500 text-zinc-950"
                    : "border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"}">${LABELS[a]}</button>`).join("")}
        </div>
        <button type="button" data-action="rsvp-later" class="w-full py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-200">Rispondo più tardi</button>`;
    ctx.openModal("rsvp-modal");
}

// Dal tocco sulla notifica: apre la stanza giusta e il riquadro di quella settimana.
function followLink() {
    if (!linkTarget) return;
    const st = ctx.getState();
    if (!st) return;
    if (st.roomId !== linkTarget.roomId) {
        if (ctx.isMemberOfRoom(linkTarget.roomId)) ctx.selectRoom(linkTarget.roomId);
        else linkTarget = null;
        return;
    }
    const week = st.weeks.find((w) => w.id === linkTarget.weekId);
    if (!week) return;
    if (!(week.id in rsvps) && dateState(week) !== "none") return;   // aspetto le risposte
    if (hasAlt(week) && !(week.id in altRsvps)) return;
    linkTarget = null;
    if (dateState(week) === "proposta" && st.member) openPopup(week);
    else if (st.member && pendingAlt(st).some((w) => w.id === week.id)) openAltAsk(week);
}

function maybeShowPopup() {
    if (linkTarget || popupWeekId || ctx.isAnyModalOpen()) return;
    const st = ctx.getState();
    if (!st || !st.member) return;
    const shown = shownSet();
    const ready = st.weeks.filter((w) => w.id in rsvps);
    const next = pendingProposals(ready, rsvps, st.uid, st.currentMonday, st.today)
        .find((w) => !shown.has(popupId(st.roomId, w)));
    if (next) {
        openPopup(next);
        return;
    }
    const alt = pendingAlt(st).find((w) => !shown.has(altPopupId(st.roomId, w)));
    if (alt) openAltAsk(alt);
}

// Chi propone la data non deve vedersi chiedere "Ci sei?" (la sua risposta arriva subito dopo).
export function skipPopupFor(roomId, week) {
    markShown(popupId(roomId, week));
}

export function onRsvpModalClosed() {
    popupWeekId = null;
}

export const serateActions = {
    "rsvp-answer": (el) => answer(el.dataset.week, el.dataset.answer),
    "confirm-date": (el) => confirmDate(el.dataset.week),
    "rsvp-reason": (el) => reasonAction(el.dataset.week, el.dataset.reason),
    "alt-open": (el) => {
        const st = ctx.getState();
        const week = st?.weeks.find((w) => w.id === el.dataset.week);
        if (week && st.member && canProposeAlt(week, st.today || "")) openAltForm(week);
    },
    "alt-submit": (el) => altSubmit(el.dataset.week),
    "alt-answer": (el) => altAnswer(el.dataset.week, el.dataset.answer),
    "alt-decide": (el) => altDecide(el.dataset.week, el.dataset.decision),
    "alt-withdraw": (el) => altWithdraw(el.dataset.week),
    "rsvp-later": () => {
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
};
