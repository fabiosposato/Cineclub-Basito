// Date da confermare: risposte "Ci sei?" sulle card, riquadro che chiede la risposta all'apertura
// dell'app (e dal tocco sulla notifica), conferma della data da parte di chi gestisce la stanza.
//
// Le risposte stanno in rooms/{stanza}/weeks/{settimana}/rsvp/{uid}. Dopo un "sì" il sito chiede al
// servizio Cloudflare (POST /rsvp) di controllare se si è arrivati ad almeno metà dei membri: in quel
// caso è il servizio a segnare la data come confermata e ad avvisare tutti.
import { collection, doc, onSnapshot, setDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { api, escapeHtml, searchEnabled } from "./tmdb.js";
import { notifyOthers } from "./notifiche.js";
import { dateState, tally, myAnswer, pendingProposals } from "./serate-logica.js";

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

const rsvps = {};          // weekId -> [{ uid, answer, date, time }]
const listeners = {};      // weekId -> stop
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
    followLink();
    maybeShowPopup();
}

export function stopSerate() {
    Object.values(listeners).forEach((stop) => stop());
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    Object.keys(rsvps).forEach((k) => delete rsvps[k]);
    listenRoom = null;
}

// --- Card della settimana ---

function namesOf(uids) {
    return uids.length ? uids.map((u) => escapeHtml(ctx.memberName(u))).join(", ") : "—";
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
            <p class="text-[11px] leading-relaxed text-zinc-400">${[
                ["✅ Ci sono", t.si], ["❌ No", t.no], ["🤔 Forse", t.forse]
            ].filter(([, list]) => list.length).map(([label, list]) => `${label}: ${namesOf(list)}`).join(" · ") || "Ancora nessuna risposta."}
                ${t.missing.length ? `<br><span class="text-zinc-500">⏳ Non ha ancora risposto: ${namesOf(t.missing)}</span>` : ""}</p>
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
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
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
    linkTarget = null;
    if (dateState(week) === "proposta" && st.member) openPopup(week);
}

function maybeShowPopup() {
    if (linkTarget || popupWeekId || ctx.isAnyModalOpen()) return;
    const st = ctx.getState();
    if (!st || !st.member) return;
    const shown = shownSet();
    const ready = st.weeks.filter((w) => w.id in rsvps);
    const next = pendingProposals(ready, rsvps, st.uid, st.currentMonday, st.today)
        .find((w) => !shown.has(popupId(st.roomId, w)));
    if (next) openPopup(next);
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
    "rsvp-later": () => {
        popupWeekId = null;
        ctx.closeModal("rsvp-modal");
    }
};
