import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
    initializeAuth,
    indexedDBLocalPersistence,
    browserLocalPersistence,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    signOut
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    doc,
    collection,
    getDoc,
    onSnapshot,
    writeBatch,
    setDoc,
    updateDoc,
    deleteDoc,
    arrayUnion,
    serverTimestamp,
    Timestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { firebaseConfig, ROOM_ID, BOOTSTRAP_ADMIN_EMAIL } from "./firebase-config.js";

// ---------------------------------------------------------------------------
// Firebase
// ---------------------------------------------------------------------------

const firebaseApp = initializeApp(firebaseConfig);

// La sessione resta salvata sul dispositivo (IndexedDB) finché l'utente non fa logout.
const auth = initializeAuth(firebaseApp, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence]
});

// Cache locale: l'app si apre subito con gli ultimi dati e funziona anche offline.
let db;
try {
    db = initializeFirestore(firebaseApp, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
} catch (err) {
    console.warn("Cache offline non disponibile, uso solo la rete:", err);
    db = initializeFirestore(firebaseApp, {});
}

const roomRef = doc(db, "rooms", ROOM_ID);
const profilesCol = collection(db, "rooms", ROOM_ID, "profiles");
const weeksCol = collection(db, "rooms", ROOM_ID, "weeks");
const ratingsCol = collection(db, "rooms", ROOM_ID, "ratings");
const invitesCol = collection(db, "rooms", ROOM_ID, "invites");

const INVITE_STORAGE_KEY = "cineclub_pending_invite";
const PENDING_NAME_KEY = "cineclub_pending_name";
const INVITE_DAYS = 7;

// ---------------------------------------------------------------------------
// Stato
// ---------------------------------------------------------------------------

const state = {
    user: null,
    room: null,
    profiles: {},
    weeks: [],
    ratings: [],
    invites: [],
    loaded: { profiles: false, weeks: false, ratings: false },
    fromCache: false,
    activeTab: "calendar",
    selectedVoteWeekId: null,
    voteOnBehalfOf: null,
    settingsDraft: null
};

const unsub = { room: null, profiles: null, weeks: null, ratings: null, invites: null };

function stopListener(name) {
    if (unsub[name]) {
        unsub[name]();
        unsub[name] = null;
    }
}

function stopDataListeners() {
    ["profiles", "weeks", "ratings", "invites"].forEach(stopListener);
}

function stopAllListeners() {
    stopListener("room");
    stopDataListeners();
}

const uid = () => state.user?.uid || null;
const isMember = () => !!(state.room && uid() && state.room.members?.includes(uid()));
const isAdmin = () => !!(state.room && uid() && state.room.admins?.includes(uid()));
const memberName = (memberUid) => state.profiles[memberUid]?.name || "Ex membro";
const myName = () => memberName(uid());

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function showToast(message) {
    $("toast-msg").textContent = message;
    $("toast-box").hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { $("toast-box").hidden = true; }, 2800);
}

function showError(id, message) {
    const el = $(id);
    el.textContent = message;
    el.hidden = !message;
}

function setBusy(form, busy, busyLabel) {
    const btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    if (busy) {
        btn.dataset.label = btn.textContent;
        btn.textContent = busyLabel || "Attendi...";
        btn.disabled = true;
    } else {
        btn.textContent = btn.dataset.label || btn.textContent;
        btn.disabled = false;
    }
}

function authErrorMessage(err) {
    switch (err?.code) {
        case "auth/invalid-credential":
        case "auth/wrong-password":
        case "auth/user-not-found":
            return "Email o password non corretti.";
        case "auth/invalid-email":
            return "L'email non è valida.";
        case "auth/email-already-in-use":
            return "Esiste già un account con questa email. Usa la scheda Accedi.";
        case "auth/weak-password":
            return "La password deve avere almeno 6 caratteri.";
        case "auth/too-many-requests":
            return "Troppi tentativi. Riprova tra qualche minuto.";
        case "auth/network-request-failed":
            return "Sei offline o la rete non risponde.";
        case "auth/operation-not-allowed":
            return "Il login con email e password non è attivo su Firebase.";
        default:
            return "Qualcosa è andato storto. Riprova.";
    }
}

function randomCode(length = 20) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function appBaseUrl() {
    return window.location.origin + window.location.pathname;
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Date (tutte in ora locale, le settimane partono di lunedì)
// ---------------------------------------------------------------------------

const MONTHS = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];

function toYmd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function fromYmd(ymd) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(y, m - 1, d);
}

function addDays(ymd, days) {
    const date = fromYmd(ymd);
    date.setDate(date.getDate() + days);
    return toYmd(date);
}

function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = d.getDay();
    d.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
    return toYmd(d);
}

const currentMonday = () => mondayOf(new Date());

function weekLabel(startYmd) {
    const start = fromYmd(startYmd);
    const end = fromYmd(addDays(startYmd, 6));
    const m1 = MONTHS[start.getMonth()];
    const m2 = MONTHS[end.getMonth()];
    return m1 === m2
        ? `${start.getDate()}–${end.getDate()} ${m1}`
        : `${start.getDate()} ${m1} – ${end.getDate()} ${m2}`;
}

// ---------------------------------------------------------------------------
// Dati derivati
// ---------------------------------------------------------------------------

function sortedWeeks() {
    return [...state.weeks].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

function weekNumber(weekId) {
    return sortedWeeks().findIndex((w) => w.id === weekId) + 1;
}

function ratingsForWeek(weekId) {
    return state.ratings.filter((r) => r.weekId === weekId && typeof r.score === "number");
}

function weekStats(weekId) {
    const list = ratingsForWeek(weekId);
    if (list.length === 0) return { avg: null, count: 0 };
    return { avg: list.reduce((sum, r) => sum + r.score, 0) / list.length, count: list.length };
}

function nextInRotation(previousUid, members) {
    if (!members.length) return "";
    const idx = members.indexOf(previousUid);
    return idx === -1 ? members[0] : members[(idx + 1) % members.length];
}

function hasMovie(week) {
    return !!(week.movieTitle && week.movieTitle.trim());
}

// Una settimana futura "vuota": nessun film, nessun voto, ancora da proporre.
function isOpenFutureWeek(week) {
    return week.startDate >= currentMonday()
        && !hasMovie(week)
        && (week.status || "da_proporre") === "da_proporre"
        && ratingsForWeek(week.id).length === 0;
}

// ---------------------------------------------------------------------------
// Schermate
// ---------------------------------------------------------------------------

function showScreen(name) {
    $("screen-loading").hidden = name !== "loading";
    $("screen-auth").hidden = name !== "auth";
    $("screen-gate").hidden = name !== "gate";
    $("app").hidden = name !== "app";
}

function pendingInvite() {
    try { return localStorage.getItem(INVITE_STORAGE_KEY) || ""; } catch { return ""; }
}

function setPendingInvite(code) {
    try {
        if (code) localStorage.setItem(INVITE_STORAGE_KEY, code);
        else localStorage.removeItem(INVITE_STORAGE_KEY);
    } catch { /* storage non disponibile */ }
}

function pendingName() {
    try { return localStorage.getItem(PENDING_NAME_KEY) || ""; } catch { return ""; }
}

function setPendingName(name) {
    try {
        if (name) localStorage.setItem(PENDING_NAME_KEY, name);
        else localStorage.removeItem(PENDING_NAME_KEY);
    } catch { /* storage non disponibile */ }
}

// Il link d'invito è index.html#invito=CODICE: lo salvo e pulisco l'indirizzo.
function captureInviteFromUrl() {
    const match = window.location.hash.match(/invito=([A-Za-z0-9]+)/);
    if (match) {
        setPendingInvite(match[1]);
        history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    return !!match;
}

// Link d'invito aperto con l'app già aperta in questa scheda: il browser cambia solo l'hash.
window.addEventListener("hashchange", () => {
    if (!captureInviteFromUrl()) return;
    if (!state.user) renderAuthScreen();
    else if (state.room && !isMember()) handleNotMember();
    else if (!state.room) subscribeRoom();
});

function setAuthTab(tab) {
    const invite = !!pendingInvite();
    const showRegister = invite && tab === "register";
    $("form-register").hidden = !showRegister;
    $("form-login").hidden = showRegister;
    $("tab-register").setAttribute("aria-selected", String(showRegister));
    $("tab-login").setAttribute("aria-selected", String(!showRegister));
    showError("login-error", "");
    showError("register-error", "");
}

function renderAuthScreen() {
    const invite = !!pendingInvite();
    $("auth-invite-banner").hidden = !invite;
    $("auth-tabs").hidden = !invite;
    $("login-no-account-hint").hidden = invite;
    $("auth-subtitle").textContent = invite ? "Entra nel cineclub" : "Accedi per vedere calendario e voti";
    setAuthTab(invite ? "register" : "login");
    showScreen("auth");
}

function renderGate(mode, message = "") {
    $("form-join").hidden = mode !== "join";
    $("form-setup").hidden = mode !== "setup";
    $("gate-account").textContent = state.user?.email ? `Collegato come ${state.user.email}` : "";
    showError("gate-error", message);

    if (mode === "join") {
        $("gate-title").textContent = "Ci sei quasi!";
        $("gate-text").textContent = "Scegli il nome con cui ti vedranno gli altri nel cineclub.";
        if (!$("join-name").value) $("join-name").value = pendingName();
    } else if (mode === "setup") {
        $("gate-title").textContent = "Crea il cineclub";
        $("gate-text").textContent = "Il cineclub non esiste ancora. Sei l'admin: crealo, poi invita gli altri dalle impostazioni.";
    } else if (mode === "missing") {
        $("gate-title").textContent = "Cineclub non ancora pronto";
        $("gate-text").textContent = "L'admin non ha ancora creato il cineclub. Riprova più tardi.";
    } else {
        $("gate-title").textContent = "Non fai ancora parte del cineclub";
        $("gate-text").textContent = "Per entrare ti serve un link d'invito: chiedilo all'admin e aprilo da questo dispositivo.";
    }
    showScreen("gate");
}

// ---------------------------------------------------------------------------
// Flusso di accesso
// ---------------------------------------------------------------------------

onAuthStateChanged(auth, (user) => {
    state.user = user;
    stopAllListeners();
    state.room = null;
    state.profiles = {};
    state.weeks = [];
    state.ratings = [];
    state.invites = [];
    state.loaded = { profiles: false, weeks: false, ratings: false };

    if (!user) {
        renderAuthScreen();
        return;
    }
    showScreen("loading");
    subscribeRoom();
});

function subscribeRoom() {
    stopListener("room");
    unsub.room = onSnapshot(roomRef, { includeMetadataChanges: true }, (snap) => {
        if (!snap.exists()) {
            if (snap.metadata.fromCache) return; // aspetto la risposta del server
            state.room = null;
            stopDataListeners();
            renderGate(isBootstrapUser() ? "setup" : "missing");
            return;
        }
        state.room = snap.data();
        if (!isMember()) {
            stopDataListeners();
            handleNotMember();
            return;
        }
        // Già membro: un eventuale invito aperto di nuovo non serve più.
        if (pendingInvite()) setPendingInvite("");
        if (pendingName()) setPendingName("");
        startDataListeners();
        renderApp();
    }, (err) => {
        state.room = null;
        stopDataListeners();
        if (err.code === "permission-denied") {
            // Caso normale: l'utente non è (o non è più) membro.
            handleNotMember();
        } else {
            console.warn("Lettura del cineclub non riuscita:", err.code || err);
            renderGate("not-member", "Impossibile collegarsi al cineclub. Controlla la connessione e ricarica la pagina.");
        }
    });
}

function isBootstrapUser() {
    const email = (state.user?.email || "").trim().toLowerCase();
    return !!email && email === BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
}

function handleNotMember() {
    const code = pendingInvite();
    if (!code) {
        renderGate("not-member");
        return;
    }
    const name = pendingName();
    if (name) {
        // Appena registrato dal link d'invito: entro direttamente col nome già scritto.
        joinWithInvite(code, name);
    } else {
        renderGate("join");
    }
}

async function joinWithInvite(code, name) {
    showScreen("loading");
    try {
        const inviteSnap = await getDoc(doc(invitesCol, code));
        const invite = inviteSnap.exists() ? inviteSnap.data() : null;
        if (!invite || invite.revoked || invite.expiresAt.toMillis() < Date.now()) {
            setPendingInvite("");
            setPendingName("");
            renderGate("not-member", "Il link d'invito è scaduto o è stato revocato. Chiedine uno nuovo all'admin.");
            return;
        }

        const profileRef = doc(profilesCol, state.user.uid);
        const existing = await getDoc(profileRef);
        const batch = writeBatch(db);
        if (existing.exists()) {
            batch.update(profileRef, { name, inviteCode: code });
        } else {
            batch.set(profileRef, { name, inviteCode: code, joinedAt: serverTimestamp() });
        }
        batch.update(roomRef, { members: arrayUnion(state.user.uid) });
        await batch.commit();

        setPendingInvite("");
        setPendingName("");
        showToast(`Benvenuto/a ${name}!`);
        subscribeRoom();
    } catch (err) {
        console.error("Ingresso con invito non riuscito:", err);
        renderGate("join", "Non sono riuscito a farti entrare. Il link potrebbe non essere più valido: chiedine uno nuovo all'admin.");
    }
}

async function createClub(clubName, name) {
    showScreen("loading");
    try {
        const batch = writeBatch(db);
        batch.set(roomRef, {
            clubName,
            members: [state.user.uid],
            admins: [state.user.uid],
            createdAt: serverTimestamp(),
            createdBy: state.user.uid
        });
        batch.set(doc(profilesCol, state.user.uid), { name, joinedAt: serverTimestamp() });
        await batch.commit();
        showToast("Cineclub creato! Ora invita gli altri dalle impostazioni.");
        subscribeRoom();
    } catch (err) {
        console.error("Creazione cineclub non riuscita:", err);
        renderGate("setup", "Creazione non riuscita. Controlla che le regole Firestore siano pubblicate e che l'email admin coincida.");
    }
}

function startDataListeners() {
    if (!unsub.profiles) {
        unsub.profiles = onSnapshot(profilesCol, (snap) => {
            state.profiles = {};
            snap.forEach((d) => { state.profiles[d.id] = d.data(); });
            state.loaded.profiles = true;
            renderApp();
        }, listenerError);
    }
    if (!unsub.weeks) {
        unsub.weeks = onSnapshot(weeksCol, { includeMetadataChanges: true }, (snap) => {
            state.weeks = snap.docs
                .map((d) => ({ id: d.id, ...d.data() }))
                .filter((w) => typeof w.startDate === "string");
            state.fromCache = snap.metadata.fromCache;
            state.loaded.weeks = true;
            renderApp();
        }, listenerError);
    }
    if (!unsub.ratings) {
        unsub.ratings = onSnapshot(ratingsCol, (snap) => {
            state.ratings = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            state.loaded.ratings = true;
            renderApp();
        }, listenerError);
    }
    if (isAdmin() && !unsub.invites) {
        unsub.invites = onSnapshot(invitesCol, (snap) => {
            state.invites = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            renderInvites();
        }, listenerError);
    } else if (!isAdmin()) {
        stopListener("invites");
        state.invites = [];
    }
}

function listenerError(err) {
    console.warn("Errore di sincronizzazione:", err.code || err);
}

// ---------------------------------------------------------------------------
// Render dell'app
// ---------------------------------------------------------------------------

function renderApp() {
    if (!isMember()) return;
    const { profiles, weeks, ratings } = state.loaded;
    if (!profiles || !weeks || !ratings) {
        showScreen("loading");
        return;
    }
    showScreen("app");

    const admin = isAdmin();
    $("header-club-name").textContent = state.room.clubName || "Cineclub";
    document.title = state.room.clubName || "Cineclub";
    $("header-user-name").textContent = myName();
    $("header-role-icon").textContent = admin ? "👑" : "👤";
    $("admin-week-controls").hidden = !admin;
    $("calendar-subtitle").textContent = admin
        ? "Sei admin: aggiungi settimane, assegna i turni e gestisci il gruppo"
        : "Proponi il film quando è il tuo turno";

    renderSyncStatus();
    renderCalendar();
    renderVoting();
    renderLeaderboard();
}

function renderSyncStatus() {
    const online = navigator.onLine && !state.fromCache;
    $("sync-dot").className = `h-1.5 w-1.5 shrink-0 rounded-full ${online ? "bg-emerald-400" : "bg-amber-500"}`;
    $("sync-status").textContent = online ? "Sincronizzato" : "Offline: mostro gli ultimi dati salvati";
}

window.addEventListener("online", () => isMember() && renderSyncStatus());
window.addEventListener("offline", () => isMember() && renderSyncStatus());

const STATUS = {
    da_proporre: { label: "Da proporre", cls: "border-amber-500/30 bg-amber-500/15 text-amber-400" },
    in_programma: { label: "In programma", cls: "border-sky-500/30 bg-sky-500/15 text-sky-400" },
    visto: { label: "Visto ✓", cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400" }
};

function weekCard(week, number, isCurrent) {
    const admin = isAdmin();
    const st = STATUS[week.status] || STATUS.da_proporre;
    const movie = hasMovie(week);
    const stats = weekStats(week.id);
    const mine = week.proposerUid === uid();

    return `
    <article class="card space-y-3 p-4 shadow-md transition ${isCurrent ? "border-amber-500/60 ring-1 ring-amber-500/30" : "hover:border-zinc-700"}">
        <div class="flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
                <span class="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-bold text-zinc-200">Sett. ${number}</span>
                <span class="text-xs font-medium text-zinc-400">${escapeHtml(weekLabel(week.startDate))}</span>
                ${isCurrent ? `<span class="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-950">Questa settimana</span>` : ""}
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
                <span class="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${st.cls}">${st.label}</span>
                ${admin ? `
                <button type="button" data-action="delete-week" data-week="${escapeHtml(week.id)}" title="Elimina settimana" aria-label="Elimina settimana" class="rounded-lg border border-zinc-700/70 bg-zinc-800/90 p-1.5 text-zinc-400 transition hover:bg-rose-950/80 hover:text-rose-400">
                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                </button>` : ""}
            </div>
        </div>

        <div class="space-y-1.5">
            <div class="flex items-center gap-2 text-xs">
                <span class="text-zinc-500">Turno di:</span>
                <span class="rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 font-bold text-amber-400">🎟️ ${escapeHtml(memberName(week.proposerUid))}${mine ? " (tu)" : ""}</span>
            </div>
            ${movie
                ? `<h3 class="pt-0.5 text-base font-extrabold tracking-tight text-white">🎬 ${escapeHtml(week.movieTitle)}</h3>`
                : `<p class="pt-0.5 text-sm italic text-zinc-500">Nessun film ancora proposto...</p>`}
            ${week.notes ? `
            <p class="flex items-start gap-1.5 rounded-xl border border-zinc-800 bg-zinc-800/60 px-3 py-2 text-xs text-zinc-300">
                <span class="text-amber-400">📅</span><span>${escapeHtml(week.notes)}</span>
            </p>` : ""}
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
            <span class="text-[11px] text-zinc-500">${stats.count ? `Media ${stats.avg.toFixed(1)} su ${stats.count} ${stats.count === 1 ? "voto" : "voti"}` : ""}</span>
            <div class="flex items-center gap-2">
                ${week.status === "visto" && movie ? `<button type="button" data-action="jump-to-vote" data-week="${escapeHtml(week.id)}" class="btn-secondary py-1.5 text-amber-400">★ Vota</button>` : ""}
                <button type="button" data-action="edit-week" data-week="${escapeHtml(week.id)}" class="btn-secondary py-1.5">${movie ? "Modifica" : "+ Proponi film"}</button>
            </div>
        </div>
    </article>`;
}

function renderCalendar() {
    const container = $("weeks-container");
    const weeks = sortedWeeks();
    const monday = currentMonday();

    if (weeks.length === 0) {
        container.innerHTML = `
            <div class="card space-y-3 p-8 text-center">
                <p class="text-sm text-zinc-400">Nessuna settimana in calendario.</p>
                ${isAdmin()
                    ? `<button type="button" data-action="append-weeks" data-count="4" class="btn-primary px-4 py-2 text-xs">+ Crea le prossime 4 settimane</button>`
                    : `<p class="text-xs text-zinc-500">L'admin deve ancora creare il calendario.</p>`}
            </div>`;
        return;
    }

    const past = [];
    const upcoming = [];
    weeks.forEach((w, i) => {
        const entry = { week: w, number: i + 1 };
        (w.startDate < monday ? past : upcoming).push(entry);
    });

    const upcomingHtml = upcoming.length
        ? upcoming.map(({ week, number }) => weekCard(week, number, week.startDate === monday)).join("")
        : `<div class="card p-6 text-center text-sm text-zinc-400">Nessuna settimana in programma.${isAdmin() ? " Aggiungine qualcuna dal tasto in alto." : ""}</div>`;

    const pastHtml = past.length ? `
        <details class="group card p-3" ${state.archiveOpen ? "open" : ""} data-archive>
            <summary class="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-zinc-300">
                <span>🗂️ Archivio: ${past.length} ${past.length === 1 ? "settimana passata" : "settimane passate"}</span>
                <span class="text-zinc-500 transition group-open:rotate-180">▾</span>
            </summary>
            <div class="mt-3 space-y-3.5">
                ${past.slice().reverse().map(({ week, number }) => weekCard(week, number, false)).join("")}
            </div>
        </details>` : "";

    container.innerHTML = upcomingHtml + pastHtml;
    container.querySelector("[data-archive]")?.addEventListener("toggle", (e) => {
        state.archiveOpen = e.currentTarget.open;
    });
}

function renderVoting() {
    const select = $("vote-week-select");
    const content = $("voting-card-content");
    const candidates = sortedWeeks().filter(hasMovie).reverse();

    if (candidates.length === 0) {
        select.innerHTML = `<option value="">Nessun film proposto finora</option>`;
        select.disabled = true;
        content.innerHTML = `<p class="py-6 text-center text-xs text-zinc-400">Quando qualcuno propone un film nel <strong>Calendario</strong> lo trovi qui.</p>`;
        return;
    }
    select.disabled = false;

    if (!candidates.some((w) => w.id === state.selectedVoteWeekId)) {
        const lastSeen = candidates.find((w) => w.status === "visto");
        state.selectedVoteWeekId = (lastSeen || candidates[0]).id;
    }

    select.innerHTML = candidates.map((w) => `
        <option value="${escapeHtml(w.id)}" ${w.id === state.selectedVoteWeekId ? "selected" : ""}>
            Sett. ${weekNumber(w.id)} (${escapeHtml(weekLabel(w.startDate))}) · ${escapeHtml(w.movieTitle)}${w.status === "visto" ? "" : " · da vedere"}
        </option>`).join("");

    renderVotingCard();
}

function renderVotingCard() {
    const content = $("voting-card-content");
    const week = state.weeks.find((w) => w.id === state.selectedVoteWeekId);
    if (!week) {
        content.innerHTML = "";
        return;
    }

    const admin = isAdmin();
    const stats = weekStats(week.id);
    const members = state.room.members;
    const ratings = ratingsForWeek(week.id);

    if (!admin || !members.includes(state.voteOnBehalfOf)) state.voteOnBehalfOf = uid();
    const voterUid = state.voteOnBehalfOf;
    const existing = ratings.find((r) => r.uid === voterUid);
    const score = existing ? existing.score : 7;

    const header = `
        <div class="flex items-center justify-between rounded-2xl border border-zinc-700/60 bg-zinc-800/60 p-3.5">
            <div class="min-w-0">
                <span class="text-[11px] text-zinc-400">Proposto da <strong class="text-amber-400">${escapeHtml(memberName(week.proposerUid))}</strong></span>
                <h3 class="truncate text-base font-extrabold text-white">${escapeHtml(week.movieTitle)}</h3>
            </div>
            <div class="shrink-0 text-right">
                <div class="text-2xl font-black text-amber-400">${stats.avg !== null ? stats.avg.toFixed(1) : "–"}</div>
                <div class="text-[10px] uppercase tracking-wider text-zinc-400">Media / 10</div>
            </div>
        </div>`;

    let form;
    if (week.status !== "visto") {
        form = `
            <div class="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-center">
                <p class="text-xs text-zinc-300">Si vota dopo la visione. Quando avete visto il film, segnatelo come visto e si aprono i voti.</p>
                <button type="button" data-action="mark-seen" data-week="${escapeHtml(week.id)}" class="btn-secondary py-2 text-emerald-400">Segna come visto ✓</button>
            </div>`;
    } else {
        form = `
            <div class="space-y-3 pt-1">
                ${admin ? `
                <div>
                    <label for="vote-on-behalf" class="label">Voto di</label>
                    <select id="vote-on-behalf" class="input font-semibold">
                        ${members.map((m) => `<option value="${escapeHtml(m)}" ${m === voterUid ? "selected" : ""}>${escapeHtml(memberName(m))}${m === uid() ? " (tu)" : ""}</option>`).join("")}
                    </select>
                    <p class="mt-1 text-[11px] text-zinc-500">Da admin puoi registrare il voto anche per chi non usa l'app.</p>
                </div>` : ""}
                <div class="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3.5">
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-semibold text-zinc-300">${voterUid === uid() ? "Il tuo voto" : `Voto di ${escapeHtml(memberName(voterUid))}`}</span>
                        <span id="score-display" class="text-xl font-black text-amber-400">${score.toFixed(1)}</span>
                    </div>
                    <input type="range" id="vote-score" min="1" max="10" step="0.5" value="${score}" aria-label="Voto da 1 a 10">
                    <div class="flex justify-between text-[10px] font-medium text-zinc-500">
                        <span>1 (Inguardabile)</span><span>6 (Sufficiente)</span><span>10 (Capolavoro)</span>
                    </div>
                </div>
                <div>
                    <label for="vote-comment" class="label">Commento lampo (facoltativo)</label>
                    <input type="text" id="vote-comment" maxlength="280" value="${escapeHtml(existing?.comment || "")}" class="input" placeholder="Es. Finale pazzesco, colonna sonora top...">
                </div>
                <div class="flex gap-2">
                    ${existing ? `<button type="button" data-action="delete-vote" data-week="${escapeHtml(week.id)}" data-voter="${escapeHtml(voterUid)}" class="btn-secondary px-3.5 text-rose-400">Rimuovi</button>` : ""}
                    <button type="button" data-action="submit-vote" data-week="${escapeHtml(week.id)}" class="btn-primary flex-1">${existing ? "Aggiorna voto" : "Registra voto"}</button>
                </div>
            </div>`;
    }

    const voterUids = [...new Set([...members, ...ratings.map((r) => r.uid)])];
    const reportCards = `
        <div class="space-y-2 border-t border-zinc-800 pt-3">
            <h4 class="text-xs font-bold uppercase tracking-wider text-zinc-400">Pagelle del gruppo</h4>
            ${voterUids.map((m) => {
                const r = ratings.find((x) => x.uid === m);
                return `
                <div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-800/40 p-2.5">
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-zinc-200">${escapeHtml(memberName(m))}</div>
                        ${r?.comment ? `<p class="text-[11px] text-zinc-400">"${escapeHtml(r.comment)}"</p>` : ""}
                    </div>
                    ${r
                        ? `<span class="shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-xs font-extrabold text-amber-400">${r.score.toFixed(1)}</span>`
                        : `<span class="shrink-0 text-[11px] italic text-zinc-500">In attesa</span>`}
                </div>`;
            }).join("")}
        </div>`;

    content.innerHTML = header + form + reportCards;

    $("vote-score")?.addEventListener("input", (e) => {
        $("score-display").textContent = parseFloat(e.target.value).toFixed(1);
    });
    $("vote-on-behalf")?.addEventListener("change", (e) => {
        state.voteOnBehalfOf = e.target.value;
        renderVotingCard();
    });
}

function renderLeaderboard() {
    const rated = sortedWeeks()
        .filter(hasMovie)
        .map((w) => ({ week: w, stats: weekStats(w.id) }))
        .filter((x) => x.stats.avg !== null)
        .sort((a, b) => b.stats.avg - a.stats.avg);

    $("top-movies-list").innerHTML = rated.length === 0
        ? `<p class="py-2 text-xs text-zinc-500">Nessun film ancora votato.</p>`
        : rated.map(({ week, stats }, i) => {
            const medal = ["🥇", "🥈", "🥉"][i] || `#${i + 1}`;
            return `
            <div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-800/50 p-3">
                <div class="flex min-w-0 items-center gap-2.5">
                    <span class="w-6 shrink-0 text-center text-base font-bold">${medal}</span>
                    <div class="min-w-0">
                        <div class="truncate text-sm font-bold text-white">${escapeHtml(week.movieTitle)}</div>
                        <div class="text-[11px] text-zinc-400">Scelto da ${escapeHtml(memberName(week.proposerUid))} · ${stats.count} ${stats.count === 1 ? "voto" : "voti"}</div>
                    </div>
                </div>
                <span class="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-black text-zinc-950">${stats.avg.toFixed(2)}</span>
            </div>`;
        }).join("");

    const byProposer = {};
    state.room.members.forEach((m) => { byProposer[m] = []; });
    rated.forEach(({ week, stats }) => {
        (byProposer[week.proposerUid] ||= []).push(stats.avg);
    });
    const proposers = Object.entries(byProposer)
        .map(([m, avgs]) => ({ m, count: avgs.length, avg: avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null }))
        .sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));

    $("proposer-ranking-list").innerHTML = proposers.map((p, i) => `
        <div class="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-800/50 p-3">
            <div>
                <span class="text-xs font-bold text-white">${i + 1}. ${escapeHtml(memberName(p.m))}</span>
                <span class="ml-1.5 text-[11px] text-zinc-400">(${p.count} ${p.count === 1 ? "film votato" : "film votati"})</span>
            </div>
            <span class="text-xs font-extrabold ${p.avg !== null ? "text-rose-400" : "text-zinc-500"}">${p.avg !== null ? `${p.avg.toFixed(2)} / 10` : "N/D"}</span>
        </div>`).join("");

    const byVoter = {};
    state.ratings.forEach((r) => {
        if (typeof r.score === "number") (byVoter[r.uid] ||= []).push(r.score);
    });
    const voters = Object.entries(byVoter).map(([m, s]) => ({
        m, count: s.length, avg: s.reduce((a, b) => a + b, 0) / s.length
    }));
    // Severo e generoso hanno senso solo confrontando almeno due persone.
    const strict = voters.length > 1 ? [...voters].sort((a, b) => a.avg - b.avg)[0] : null;
    const generous = voters.length > 1 ? [...voters].sort((a, b) => b.avg - a.avg)[0] : null;
    const active = [...voters].sort((a, b) => b.count - a.count)[0];

    const tile = (title, cls, who, detail) => `
        <div class="card space-y-1 p-3.5">
            <div class="text-[11px] font-bold uppercase ${cls}">${title}</div>
            <div class="text-sm font-extrabold text-white">${who ? escapeHtml(memberName(who.m)) : "–"}</div>
            <div class="text-[11px] text-zinc-400">${who ? detail(who) : "Serve qualche voto in più"}</div>
        </div>`;

    $("fun-stats-grid").innerHTML =
        tile("🧐 Il critico severo", "text-rose-400", strict, (w) => `Media voti dati: ${w.avg.toFixed(1)}`) +
        tile("🍿 Il generoso", "text-emerald-400", generous, (w) => `Media voti dati: ${w.avg.toFixed(1)}`) +
        tile("🎟️ Sempre presente", "text-amber-400", active, (w) => `${w.count} ${w.count === 1 ? "film votato" : "film votati"}`);
}

function switchTab(tab) {
    state.activeTab = tab;
    ["calendar", "voting", "leaderboard"].forEach((t) => {
        $(`view-${t}`).hidden = t !== tab;
        const btn = $(`nav-${t}`);
        if (t === tab) btn.setAttribute("aria-current", "page");
        else btn.removeAttribute("aria-current");
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------------------------------------------------------------------------
// Modali
// ---------------------------------------------------------------------------

function openModal(id) {
    $(id).hidden = false;
}

function closeModal(id) {
    $(id).hidden = true;
}

function confirmAction(title, description, label, onConfirm) {
    $("confirm-title").textContent = title;
    $("confirm-desc").textContent = description;
    const btn = $("confirm-action-btn");
    btn.textContent = label;
    btn.onclick = async () => {
        btn.disabled = true;
        try {
            await onConfirm();
        } finally {
            btn.disabled = false;
            closeModal("confirm-modal");
        }
    };
    openModal("confirm-modal");
}

function openEditWeek(weekId) {
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week) return;
    const admin = isAdmin();

    $("edit-week-id").value = week.id;
    $("modal-week-badge").textContent = `Settimana ${weekNumber(week.id)}`;
    $("modal-week-dates").textContent = weekLabel(week.startDate);

    const options = [...new Set([...state.room.members, week.proposerUid].filter(Boolean))];
    const proposer = $("edit-week-proposer");
    proposer.innerHTML = options.map((m) =>
        `<option value="${escapeHtml(m)}" ${m === week.proposerUid ? "selected" : ""}>${escapeHtml(memberName(m))}</option>`
    ).join("");
    proposer.disabled = !admin;
    $("proposer-lock-hint").hidden = admin;
    $("delete-week-btn").hidden = !admin;

    $("edit-week-movie").value = week.movieTitle || "";
    $("edit-week-notes").value = week.notes || "";
    document.querySelectorAll('input[name="week-status"]').forEach((r) => {
        r.checked = r.value === (week.status || "da_proporre");
    });
    openModal("edit-week-modal");
}

async function saveWeek() {
    const id = $("edit-week-id").value;
    const week = state.weeks.find((w) => w.id === id);
    if (!week) return;

    const movieTitle = $("edit-week-movie").value.trim();
    const notes = $("edit-week-notes").value.trim();
    let status = document.querySelector('input[name="week-status"]:checked')?.value || "da_proporre";
    if (movieTitle && status === "da_proporre") status = "in_programma";
    if (!movieTitle) status = "da_proporre";

    const update = { movieTitle, notes, status, updatedAt: serverTimestamp(), updatedBy: uid() };
    if (isAdmin()) update.proposerUid = $("edit-week-proposer").value;

    closeModal("edit-week-modal");
    try {
        await updateDoc(doc(weeksCol, id), update);
        showToast("Settimana aggiornata!");
    } catch (err) {
        console.error(err);
        showToast("Salvataggio non riuscito: controlla la connessione.");
    }
}

function requestDeleteWeek(weekId) {
    if (!isAdmin()) return;
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week) return;
    const votes = ratingsForWeek(weekId).length;
    confirmAction(
        "Elimina settimana",
        `Vuoi eliminare la settimana ${weekLabel(week.startDate)}${hasMovie(week) ? ` (${week.movieTitle})` : ""}?${votes ? ` Verranno cancellati anche ${votes} ${votes === 1 ? "voto" : "voti"}.` : ""}`,
        "Elimina",
        async () => {
            const batch = writeBatch(db);
            ratingsForWeek(weekId).forEach((r) => batch.delete(doc(ratingsCol, r.id)));
            batch.delete(doc(weeksCol, weekId));
            closeModal("edit-week-modal");
            try {
                await batch.commit();
                showToast("Settimana eliminata");
            } catch (err) {
                console.error(err);
                showToast("Eliminazione non riuscita.");
            }
        }
    );
}

async function appendWeeks(count) {
    if (!isAdmin()) return;
    const members = state.room.members;
    const weeks = sortedWeeks();
    const last = weeks[weeks.length - 1];
    let start = last ? addDays(last.startDate, 7) : currentMonday();
    if (start < currentMonday()) start = currentMonday();
    let previous = last?.proposerUid || "";

    const batch = writeBatch(db);
    for (let i = 0; i < count; i++) {
        const proposerUid = nextInRotation(previous, members);
        batch.set(doc(weeksCol), {
            startDate: addDays(start, i * 7),
            proposerUid,
            movieTitle: "",
            notes: "",
            status: "da_proporre",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            updatedBy: uid()
        });
        previous = proposerUid;
    }
    try {
        await batch.commit();
        showToast(count === 1 ? "Aggiunta una settimana" : `Aggiunte ${count} settimane`);
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito ad aggiungere le settimane.");
    }
}

function clearFutureWeeks() {
    if (!isAdmin()) return;
    const targets = state.weeks.filter(isOpenFutureWeek);
    if (targets.length === 0) {
        showToast("Non ci sono settimane future vuote da togliere.");
        return;
    }
    confirmAction(
        "Svuota settimane future",
        `Tolgo ${targets.length} ${targets.length === 1 ? "settimana futura" : "settimane future"} senza film né voti. Lo storico resta com'è.`,
        "Togli",
        async () => {
            const batch = writeBatch(db);
            targets.forEach((w) => batch.delete(doc(weeksCol, w.id)));
            try {
                await batch.commit();
                showToast("Settimane future vuote tolte");
            } catch (err) {
                console.error(err);
                showToast("Operazione non riuscita.");
            }
        }
    );
}

async function submitVote(weekId) {
    const voterUid = isAdmin() ? state.voteOnBehalfOf || uid() : uid();
    const score = parseFloat($("vote-score").value);
    const comment = $("vote-comment").value.trim();
    try {
        await setDoc(doc(ratingsCol, `${weekId}_${voterUid}`), {
            weekId,
            uid: voterUid,
            score,
            comment,
            updatedAt: serverTimestamp(),
            updatedBy: uid()
        });
        showToast(voterUid === uid()
            ? `Voto salvato: ${score.toFixed(1)}`
            : `Voto di ${memberName(voterUid)} salvato: ${score.toFixed(1)}`);
    } catch (err) {
        console.error(err);
        showToast("Voto non salvato: controlla la connessione.");
    }
}

async function deleteVote(weekId, voterUid) {
    try {
        await deleteDoc(doc(ratingsCol, `${weekId}_${voterUid}`));
        showToast("Voto rimosso");
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a rimuovere il voto.");
    }
}

async function markSeen(weekId) {
    try {
        await updateDoc(doc(weeksCol, weekId), { status: "visto", updatedAt: serverTimestamp(), updatedBy: uid() });
        showToast("Segnato come visto: ora si vota!");
    } catch (err) {
        console.error(err);
        showToast("Aggiornamento non riuscito.");
    }
}

// --- Profilo ---------------------------------------------------------------

function openProfile() {
    $("profile-name").value = myName();
    $("profile-email").textContent = state.user?.email || "";
    $("profile-role").textContent = isAdmin() ? "👑 Sei admin del cineclub." : "👤 Sei membro del cineclub.";
    openModal("profile-modal");
}

async function saveProfile() {
    const name = $("profile-name").value.trim();
    if (!name) return;
    try {
        await updateDoc(doc(profilesCol, uid()), { name });
        closeModal("profile-modal");
        showToast("Nome aggiornato");
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a salvare il nome.");
    }
}

async function sendReset(email) {
    if (!email) {
        showToast("Scrivi prima la tua email.");
        return;
    }
    try {
        await sendPasswordResetEmail(auth, email);
        showToast("Ti ho mandato un'email per scegliere una nuova password.");
    } catch (err) {
        showToast(authErrorMessage(err));
    }
}

async function logout() {
    closeModal("profile-modal");
    setPendingName("");
    await signOut(auth);
    showToast("Sei uscito.");
}

// --- Impostazioni ----------------------------------------------------------

function openSettings() {
    const admin = isAdmin();
    $("settings-admin").hidden = !admin;
    $("settings-member").hidden = admin;
    $("settings-subtitle").textContent = admin ? "Membri, turni e inviti" : "Informazioni sul gruppo";

    if (admin) {
        $("settings-club-name").value = state.room.clubName || "";
        state.settingsDraft = { members: [...state.room.members], admins: [...state.room.admins] };
        renderSettingsMembers();
        renderInvites();
    } else {
        $("settings-admins-display").textContent = state.room.admins.map(memberName).join(", ");
        $("settings-members-display").textContent = state.room.members.map(memberName).join(" → ");
    }
    openModal("settings-modal");
}

function renderSettingsMembers() {
    const draft = state.settingsDraft;
    if (!draft) return;
    $("settings-members").innerHTML = draft.members.map((m, i) => {
        const isAdm = draft.admins.includes(m);
        const isMe = m === uid();
        return `
        <div class="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-800/50 px-2.5 py-2">
            <span class="w-5 text-center text-[11px] font-bold text-zinc-500">${i + 1}</span>
            <span class="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100">${escapeHtml(memberName(m))}${isMe ? " (tu)" : ""}</span>
            <button type="button" data-action="member-up" data-index="${i}" ${i === 0 ? "disabled" : ""} class="rounded-lg px-1.5 py-1 text-zinc-400 hover:text-white disabled:opacity-30" aria-label="Sposta su">▲</button>
            <button type="button" data-action="member-down" data-index="${i}" ${i === draft.members.length - 1 ? "disabled" : ""} class="rounded-lg px-1.5 py-1 text-zinc-400 hover:text-white disabled:opacity-30" aria-label="Sposta giù">▼</button>
            <button type="button" data-action="member-admin" data-index="${i}" ${isMe ? "disabled" : ""} title="${isAdm ? "Togli admin" : "Rendi admin"}" class="rounded-lg px-1.5 py-1 ${isAdm ? "" : "opacity-30 grayscale"} disabled:cursor-not-allowed">👑</button>
            <button type="button" data-action="member-remove" data-index="${i}" ${isMe ? "disabled" : ""} title="Togli dal cineclub" class="rounded-lg px-1.5 py-1 text-zinc-500 hover:text-rose-400 disabled:opacity-30">✕</button>
        </div>`;
    }).join("");
}

function editDraftMember(action, index) {
    const draft = state.settingsDraft;
    if (!draft) return;
    const m = draft.members[index];
    if (action === "member-up" && index > 0) {
        [draft.members[index - 1], draft.members[index]] = [draft.members[index], draft.members[index - 1]];
    } else if (action === "member-down" && index < draft.members.length - 1) {
        [draft.members[index + 1], draft.members[index]] = [draft.members[index], draft.members[index + 1]];
    } else if (action === "member-admin" && m !== uid()) {
        draft.admins = draft.admins.includes(m) ? draft.admins.filter((a) => a !== m) : [...draft.admins, m];
    } else if (action === "member-remove" && m !== uid()) {
        draft.members.splice(index, 1);
        draft.admins = draft.admins.filter((a) => a !== m);
    }
    renderSettingsMembers();
}

async function saveSettings() {
    if (!isAdmin() || !state.settingsDraft) return;
    const clubName = $("settings-club-name").value.trim() || "Cineclub";
    const { members, admins } = state.settingsDraft;

    // Ricalcolo i turni solo delle settimane future ancora vuote, seguendo il nuovo ordine.
    const batch = writeBatch(db);
    let previous = "";
    sortedWeeks().forEach((w) => {
        if (isOpenFutureWeek(w)) {
            const proposerUid = nextInRotation(previous, members);
            if (proposerUid !== w.proposerUid) {
                batch.update(doc(weeksCol, w.id), { proposerUid, updatedAt: serverTimestamp(), updatedBy: uid() });
            }
            previous = proposerUid;
        } else {
            previous = w.proposerUid;
        }
    });
    batch.update(roomRef, { clubName, members, admins });

    closeModal("settings-modal");
    try {
        await batch.commit();
        showToast("Gruppo salvato");
    } catch (err) {
        console.error(err);
        showToast("Salvataggio non riuscito.");
    }
}

function inviteUrl(code) {
    return `${appBaseUrl()}#invito=${code}`;
}

function renderInvites() {
    const list = $("invites-list");
    if (!list || !isAdmin()) return;
    const now = Date.now();
    const active = state.invites
        .filter((i) => !i.revoked && i.expiresAt?.toMillis() > now)
        .sort((a, b) => b.expiresAt.toMillis() - a.expiresAt.toMillis());

    if (active.length === 0) {
        list.innerHTML = `<p class="text-[11px] text-zinc-500">Nessun invito attivo.</p>`;
        return;
    }
    list.innerHTML = active.map((inv) => {
        const expires = inv.expiresAt.toDate().toLocaleDateString("it-IT", { day: "numeric", month: "short" });
        return `
        <div class="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
            <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] text-zinc-400">Valido fino al ${escapeHtml(expires)}</span>
                <button type="button" data-action="revoke-invite" data-code="${escapeHtml(inv.id)}" class="text-[11px] font-semibold text-rose-400 hover:text-rose-300">Revoca</button>
            </div>
            <div class="flex gap-2">
                <input type="text" readonly value="${escapeHtml(inviteUrl(inv.id))}" class="input flex-1 bg-zinc-950 py-2 text-xs text-zinc-400 sm:text-xs" aria-label="Link d'invito">
                <button type="button" data-action="share-invite" data-code="${escapeHtml(inv.id)}" class="rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500">Invia</button>
            </div>
        </div>`;
    }).join("");
}

async function createInvite() {
    if (!isAdmin()) return;
    const code = randomCode();
    try {
        await setDoc(doc(invitesCol, code), {
            createdBy: uid(),
            createdAt: serverTimestamp(),
            expiresAt: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
            revoked: false
        });
        await shareInvite(code);
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a creare l'invito.");
    }
}

async function shareInvite(code) {
    const url = inviteUrl(code);
    const text = `Entra nel ${state.room.clubName || "Cineclub"}: registrati da questo link`;
    if (navigator.share) {
        try {
            await navigator.share({ title: state.room.clubName || "Cineclub", text, url });
            return;
        } catch (err) {
            if (err?.name === "AbortError") return;
        }
    }
    showToast(await copyText(url) ? "Link d'invito copiato: incollalo nel gruppo" : "Copia il link dalla lista qui sotto");
}

async function revokeInvite(code) {
    try {
        await updateDoc(doc(invitesCol, code), { revoked: true });
        showToast("Invito revocato");
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a revocare l'invito.");
    }
}

// --- Installazione PWA -----------------------------------------------------

let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $("native-install-btn").hidden = false;
});

async function nativeInstall() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === "accepted") $("native-install-btn").hidden = true;
    deferredInstallPrompt = null;
}

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => console.warn("Service worker non registrato:", err));
    });
}

// ---------------------------------------------------------------------------
// Eventi
// ---------------------------------------------------------------------------

const actions = {
    "auth-tab": (el) => setAuthTab(el.dataset.tab),
    "toggle-password": (el) => {
        const input = $(el.dataset.target);
        input.type = input.type === "password" ? "text" : "password";
    },
    "reset-password": () => sendReset($("login-email").value.trim()),
    "send-password-reset": () => sendReset(state.user?.email),
    "logout": () => logout(),
    "switch-tab": (el) => switchTab(el.dataset.tab),
    "close-modal": (el) => closeModal(el.closest(".modal").id),
    "open-profile": () => openProfile(),
    "open-settings": () => openSettings(),
    "open-install": () => {
        $("share-url-input").value = appBaseUrl();
        openModal("install-modal");
    },
    "native-install": () => nativeInstall(),
    "copy": async (el) => {
        const ok = await copyText($(el.dataset.source).value);
        showToast(ok ? "Copiato!" : "Copia non riuscita: tieni premuto sul testo");
    },
    "edit-week": (el) => openEditWeek(el.dataset.week),
    "delete-week": (el) => requestDeleteWeek(el.dataset.week),
    "delete-week-from-modal": () => requestDeleteWeek($("edit-week-id").value),
    "append-weeks": (el) => appendWeeks(parseInt(el.dataset.count || $("generate-weeks-count").value, 10) || 1),
    "jump-to-vote": (el) => {
        state.selectedVoteWeekId = el.dataset.week;
        renderVoting();
        switchTab("voting");
    },
    "mark-seen": (el) => markSeen(el.dataset.week),
    "submit-vote": (el) => submitVote(el.dataset.week),
    "delete-vote": (el) => deleteVote(el.dataset.week, el.dataset.voter),
    "member-up": (el) => editDraftMember("member-up", Number(el.dataset.index)),
    "member-down": (el) => editDraftMember("member-down", Number(el.dataset.index)),
    "member-admin": (el) => editDraftMember("member-admin", Number(el.dataset.index)),
    "member-remove": (el) => editDraftMember("member-remove", Number(el.dataset.index)),
    "create-invite": () => createInvite(),
    "share-invite": (el) => shareInvite(el.dataset.code),
    "revoke-invite": (el) => revokeInvite(el.dataset.code),
    "clear-future-weeks": () => clearFutureWeeks()
};

document.addEventListener("click", (e) => {
    const modal = e.target.classList?.contains("modal") ? e.target : null;
    if (modal) {
        closeModal(modal.id);
        return;
    }
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled) return;
    const handler = actions[el.dataset.action];
    if (handler) handler(el);
});

document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    document.querySelectorAll(".modal:not([hidden])").forEach((m) => closeModal(m.id));
});

$("vote-week-select").addEventListener("change", (e) => {
    state.selectedVoteWeekId = e.target.value;
    renderVotingCard();
});

$("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const email = $("login-email").value.trim();
    const password = $("login-password").value;
    if (!email || !password) {
        showError("login-error", "Scrivi email e password.");
        return;
    }
    showError("login-error", "");
    setBusy(form, true, "Accesso...");
    try {
        await signInWithEmailAndPassword(auth, email, password);
        $("login-password").value = "";
    } catch (err) {
        showError("login-error", authErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
});

$("form-register").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = $("register-name").value.trim();
    const email = $("register-email").value.trim();
    const password = $("register-password").value;
    if (!name || !email || !password) {
        showError("register-error", "Compila nome, email e password.");
        return;
    }
    if (password.length < 6) {
        showError("register-error", "La password deve avere almeno 6 caratteri.");
        return;
    }
    showError("register-error", "");
    setPendingName(name);
    setBusy(form, true, "Creo l'account...");
    try {
        await createUserWithEmailAndPassword(auth, email, password);
        $("register-password").value = "";
    } catch (err) {
        setPendingName("");
        showError("register-error", authErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
});

$("form-join").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("join-name").value.trim();
    const code = pendingInvite();
    if (!name) {
        showError("gate-error", "Scrivi il tuo nome.");
        return;
    }
    if (!code) {
        renderGate("not-member");
        return;
    }
    joinWithInvite(code, name);
});

$("form-setup").addEventListener("submit", (e) => {
    e.preventDefault();
    const clubName = $("setup-club-name").value.trim();
    const name = $("setup-name").value.trim();
    if (!clubName || !name) {
        showError("gate-error", "Scrivi il nome del cineclub e il tuo.");
        return;
    }
    createClub(clubName, name);
});

$("form-week").addEventListener("submit", (e) => {
    e.preventDefault();
    saveWeek();
});

$("form-profile").addEventListener("submit", (e) => {
    e.preventDefault();
    saveProfile();
});

$("form-settings").addEventListener("submit", (e) => {
    e.preventDefault();
    saveSettings();
});

// Avvio
captureInviteFromUrl();
switchTab("calendar");
