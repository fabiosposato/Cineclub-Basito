import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
    initializeAuth,
    connectAuthEmulator,
    indexedDBLocalPersistence,
    browserLocalPersistence,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    sendEmailVerification,
    reauthenticateWithCredential,
    verifyBeforeUpdateEmail,
    EmailAuthProvider,
    signOut
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
    initializeFirestore,
    connectFirestoreEmulator,
    persistentLocalCache,
    persistentMultipleTabManager,
    doc,
    collection,
    query,
    where,
    getDoc,
    getDocs,
    onSnapshot,
    runTransaction,
    writeBatch,
    setDoc,
    updateDoc,
    deleteDoc,
    arrayUnion,
    serverTimestamp,
    Timestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { firebaseConfig, SUPER_ADMIN_EMAIL, LEGACY_ROOM_ID, EMULATORS } from "./firebase-config.js";
import { initSerate, syncSerate, stopSerate, dateBlockHtml, answerOwnProposal, skipPopupFor, onRsvpModalClosed, serateActions } from "./serate.js";
import { nextDateStatus, dateState } from "./serate-logica.js";
import { votableList, defaultVoteWeek, votingStatus, canVoteOn, closesAt, sortWeeks } from "./voti-logica.js";
import { initNotifiche, watchNotificationSettings, stopNotificationSettings, renderNotifyBox, changedKinds, notifyOthers, notificheActions } from "./notifiche.js";
import { initLista, watchList, stopList, renderList, syncClubSeen, renderProposeStrip, onImportClosed, onItemModalClosed, listaActions } from "./lista.js";
import { initConsigliami, renderConsigliami, renderSuggestBox, renderSavedSuggestions, clearSuggestResults, consigliamiActions } from "./consigliami.js";
import { initTmdb, tmdbActions, setMovieField, readMovieField, movieFieldReady, weekMovieHtml, thumbHtml, api, stopTrailer } from "./tmdb.js";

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
if (EMULATORS) {
    db = initializeFirestore(firebaseApp, {});
    connectAuthEmulator(auth, EMULATORS.auth, { disableWarnings: true });
    connectFirestoreEmulator(db, EMULATORS.firestoreHost, EMULATORS.firestorePort);
} else {
    try {
        db = initializeFirestore(firebaseApp, {
            localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        });
    } catch (err) {
        console.warn("Cache offline non disponibile, uso solo la rete:", err);
        db = initializeFirestore(firebaseApp, {});
    }
}

const usersCol = collection(db, "users");
const usernamesCol = collection(db, "usernames");
const roomsCol = collection(db, "rooms");
const roomDoc = (roomId) => doc(db, "rooms", roomId);
const roomCol = (roomId, sub) => collection(db, "rooms", roomId, sub);

const INVITE_STORAGE_KEY = "cineclub_pending_invite";
const PENDING_NAME_KEY = "cineclub_pending_name";
const ROOM_STORAGE_KEY = "cineclub_current_room";
const INVITE_DAYS = 7;
const MOVIE_NIGHT_MINUTES = 150;

// ---------------------------------------------------------------------------
// Stato
// ---------------------------------------------------------------------------

function emptyState() {
    return {
        user: null,
        me: null,               // users/{uid}: il proprio username
        meLoaded: false,
        rooms: {},              // stanze visibili: le proprie, oppure tutte per il super admin
        roomsLoaded: false,
        roomId: null,           // stanza aperta
        preferRoomId: null,     // stanza da aprire appena compare (appena creata o appena entrato)
        names: {},              // uid -> username
        legacyNames: {},        // uid -> nome scelto prima degli username unici
        profileIds: [],         // uid di chi è entrato almeno una volta nella stanza aperta (per gli "usciti")
        weeks: [],
        ratings: [],
        invites: [],
        allUsers: [],           // solo super admin
        notifyStatus: null,     // solo super admin: uid -> { devices, film, date, seen } dal servizio (null = non ancora letto)
        savedSuggestions: [],   // consigli con descrizione salvati (users/{uid}/savedSuggestions)
        loaded: { weeks: false, ratings: false },
        fromCache: false,
        joining: false,
        autoClaimTried: false,
        gateMessage: "",
        activeTab: state?.activeTab || "calendar",
        selectedVoteWeekId: null,
        voteView: null,
        voteOnBehalfOf: null,
        settingsDraft: null,
        archiveOpen: false
    };
}

let state = null;
state = emptyState();

const unsub = {};
const nameUnsubs = {};

function stopListener(name) {
    if (unsub[name]) {
        unsub[name]();
        delete unsub[name];
    }
}

function stopRoomListeners() {
    stopSerate();
    ["weeks", "ratings", "profiles", "invites"].forEach(stopListener);
}

function stopAllListeners() {
    stopNotificationSettings();
    stopList();
    stopSerate();
    Object.keys(unsub).forEach(stopListener);
    Object.keys(nameUnsubs).forEach((u) => {
        nameUnsubs[u]();
        delete nameUnsubs[u];
    });
}

const uid = () => state.user?.uid || null;
const room = () => (state.roomId && state.rooms[state.roomId]) || null;
const isSuperAdmin = () => !!state.user?.emailVerified
    && (state.user.email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL.trim().toLowerCase();
const isMemberOf = (r) => !!(r && uid() && r.members?.includes(uid()));
const isSubadminOf = (r) => !!(r && uid() && r.admins?.includes(uid()));
const isMember = () => isMemberOf(room());
const isRoomAdmin = () => isSubadminOf(room());
const canManage = () => isSuperAdmin() || isRoomAdmin();
const canView = () => isSuperAdmin() || isMember();
const memberName = (memberUid) => state.names[memberUid] || state.legacyNames[memberUid] || (memberUid ? "Ex membro" : "Nessuno");
const myName = () => state.me?.name || memberName(uid());
const roomBlocked = (r) => (Array.isArray(r?.blocked) ? r.blocked.filter((u) => typeof u === "string") : []);
const roomClosed = (r) => r?.joinsClosed === true;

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
    showToast.timer = setTimeout(() => { $("toast-box").hidden = true; }, 3200);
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
        case "auth/invalid-new-email":
            return "L'email non è valida.";
        case "auth/email-already-in-use":
            return "Esiste già un account con questa email.";
        case "auth/weak-password":
            return "La password deve avere almeno 6 caratteri.";
        case "auth/too-many-requests":
            return "Troppi tentativi. Riprova tra qualche minuto.";
        case "auth/network-request-failed":
            return "Sei offline o la rete non risponde.";
        case "auth/operation-not-allowed":
            return "Operazione non attiva su Firebase.";
        case "auth/requires-recent-login":
            return "Per sicurezza esci, rientra e riprova.";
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

function storageGet(key) {
    try { return localStorage.getItem(key) || ""; } catch { return ""; }
}

function storageSet(key, value) {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch { /* storage non disponibile */ }
}

const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(navigator.userAgent);

// ---------------------------------------------------------------------------
// Username
// ---------------------------------------------------------------------------

// Spazi in più tolti: "  Spo   Fabio " diventa "Spo Fabio".
function normalizeName(raw) {
    return String(raw || "").trim().replace(/\s+/g, " ");
}

const nameKey = (name) => normalizeName(name).toLowerCase();

function usernameProblem(name) {
    if (!name) return "Scrivi uno username.";
    if (name.length > 24) return "Massimo 24 caratteri.";
    if (name.includes("/")) return "Lo username non può contenere \"/\".";
    if (/^\.+$/.test(name) || /^__.*__$/.test(name)) return "Scegli un altro username.";
    return "";
}

class UsernameTakenError extends Error {}

// Prende lo username per targetUid (sé stessi, o chiunque se si è super admin) e libera quello
// vecchio. La transazione garantisce che due persone non prendano lo stesso nome insieme.
async function claimUsername(rawName, targetUid = uid()) {
    const name = normalizeName(rawName);
    const problem = usernameProblem(name);
    if (problem) throw new Error(problem);
    const key = nameKey(name);
    const userRef = doc(usersCol, targetUid);
    const keyRef = doc(usernamesCol, key);

    await runTransaction(db, async (tx) => {
        const taken = await tx.get(keyRef);
        if (taken.exists() && taken.data().uid !== targetUid) throw new UsernameTakenError();
        const current = await tx.get(userRef);
        const oldKey = current.exists() ? current.data().nameKey : null;
        let oldKeySnap = null;
        if (oldKey && oldKey !== key) oldKeySnap = await tx.get(doc(usernamesCol, oldKey));

        tx.set(userRef, { name, nameKey: key, updatedAt: serverTimestamp() });
        if (!taken.exists()) tx.set(keyRef, { uid: targetUid });
        if (oldKeySnap?.exists() && oldKeySnap.data().uid === targetUid) tx.delete(oldKeySnap.ref);
    });
    state.names[targetUid] = name;
    return name;
}

function claimErrorMessage(err) {
    if (err instanceof UsernameTakenError) return "Questo username è già in uso: scegline un altro.";
    if (err?.code === "unavailable") return "Sei offline: riprova quando torna la rete.";
    if (err?.message && !err.code) return err.message;
    return "Non sono riuscito a salvare lo username. Riprova.";
}

// Controllo dal vivo mentre si scrive: "disponibile" o "già in uso".
function watchUsernameInput(inputId, hintId, ownerUid = () => uid()) {
    const input = $(inputId);
    const hint = $(hintId);
    let timer = null;
    let seq = 0;

    const check = async () => {
        const name = normalizeName(input.value);
        const mySeq = ++seq;
        if (!name) {
            hint.textContent = "";
            return;
        }
        const problem = usernameProblem(name);
        if (problem) {
            hint.className = "mt-1 text-[11px] text-rose-400";
            hint.textContent = problem;
            return;
        }
        try {
            const snap = await getDoc(doc(usernamesCol, nameKey(name)));
            if (mySeq !== seq) return;
            const free = !snap.exists() || snap.data().uid === ownerUid();
            hint.className = `mt-1 text-[11px] ${free ? "text-emerald-400" : "text-rose-400"}`;
            hint.textContent = free ? "✓ Disponibile" : "✗ Già in uso, scegline un altro";
        } catch {
            if (mySeq === seq) hint.textContent = "";
        }
    };

    input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(check, 350);
    });
    return { reset: () => { seq++; hint.textContent = ""; }, check };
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
        ? `${start.getDate()}-${end.getDate()} ${m1}`
        : `${start.getDate()} ${m1} - ${end.getDate()} ${m2}`;
}

const isYmd = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isHm = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);

// "Giovedì 12 dicembre, ore 21:00"
function eventLabel(week) {
    if (!isYmd(week.eventDate)) return "";
    const day = fromYmd(week.eventDate).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
    const text = day.charAt(0).toUpperCase() + day.slice(1);
    return isHm(week.eventTime) ? `${text}, ore ${week.eventTime}` : text;
}

// Adesso, ora locale, come AAAA-MM-GGTHH:MM (per aprire e chiudere i voti).
function nowKey() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${toYmd(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Fino a quando si vota un film: l'ora della serata successiva.
function voteCloseLabel(week) {
    const end = closesAt(week, sortWeeks(state.weeks));
    if (!end) return "alla prossima serata";
    const [date, time] = end.split("T");
    return eventLabel({ eventDate: date, eventTime: time === "00:00" ? "" : time }).toLowerCase();
}

// ---------------------------------------------------------------------------
// Aggiungi al calendario (Google Calendar o file .ics per iPhone, Outlook e gli altri)
// ---------------------------------------------------------------------------

function eventDetails(week) {
    const r = room();
    const title = `🎬 ${hasMovie(week) ? week.movieTitle : "Serata cinema"}`;
    const description = [
        `${r?.clubName || "Cineclub"}: turno di ${memberName(week.proposerUid)}`,
        week.notes || ""
    ].filter(Boolean).join("\n");

    if (isHm(week.eventTime)) {
        const [y, m, d] = week.eventDate.split("-").map(Number);
        const [hh, mm] = week.eventTime.split(":").map(Number);
        const start = new Date(y, m - 1, d, hh, mm);
        const end = new Date(start.getTime() + MOVIE_NIGHT_MINUTES * 60 * 1000);
        return { title, description, allDay: false, start, end };
    }
    return { title, description, allDay: true, startYmd: week.eventDate, endYmd: addDays(week.eventDate, 1) };
}

const utcStamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const compactYmd = (ymd) => ymd.replace(/-/g, "");

function googleCalendarUrl(week) {
    const ev = eventDetails(week);
    const dates = ev.allDay
        ? `${compactYmd(ev.startYmd)}/${compactYmd(ev.endYmd)}`
        : `${utcStamp(ev.start)}/${utcStamp(ev.end)}`;
    const params = new URLSearchParams({ action: "TEMPLATE", text: ev.title, dates, details: ev.description });
    return `https://calendar.google.com/calendar/render?${params}`;
}

function icsEscape(text) {
    return String(text).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function buildIcs(week) {
    const ev = eventDetails(week);
    const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Cineclub//IT",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        `UID:${state.roomId}-${week.id}@cineclub`,
        `DTSTAMP:${utcStamp(new Date())}`,
        ev.allDay ? `DTSTART;VALUE=DATE:${compactYmd(ev.startYmd)}` : `DTSTART:${utcStamp(ev.start)}`,
        ev.allDay ? `DTEND;VALUE=DATE:${compactYmd(ev.endYmd)}` : `DTEND:${utcStamp(ev.end)}`,
        `SUMMARY:${icsEscape(ev.title)}`,
        `DESCRIPTION:${icsEscape(ev.description)}`,
        "END:VEVENT",
        "END:VCALENDAR"
    ];
    return lines.join("\r\n");
}

function downloadIcs(week) {
    const ics = buildIcs(week);
    if (isIOS()) {
        // Safari su iPhone apre il file .ics con la scheda "Aggiungi al calendario".
        window.location.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
        return;
    }
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `cineclub-${week.eventDate}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function openCalendarChooser(weekId) {
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week || !isYmd(week.eventDate)) return;
    $("calendar-event-title").textContent = hasMovie(week) ? week.movieTitle : "Serata cinema";
    $("calendar-event-when").textContent = eventLabel(week);
    $("calendar-google-link").href = googleCalendarUrl(week);
    $("calendar-ics-btn").dataset.week = week.id;
    // L'opzione più comoda per il telefono in uso va per prima.
    const list = $("calendar-options");
    const google = $("calendar-google-link");
    const ics = $("calendar-ics-btn");
    if (isIOS()) list.append(ics, google);
    else list.append(google, ics);
    openModal("calendar-modal");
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

// Stanze in ordine: prima quelle di cui si fa parte, poi (solo super admin) le altre.
function roomList() {
    return Object.entries(state.rooms)
        .map(([id, r]) => ({ id, ...r }))
        .sort((a, b) => (isMemberOf(b) - isMemberOf(a)) || (a.clubName || "").localeCompare(b.clubName || ""));
}

function roleIn(r) {
    if (isSuperAdmin()) return { icon: "🛡️", label: "Super admin" };
    if (isSubadminOf(r)) return { icon: "👑", label: "Subadmin" };
    return { icon: "👤", label: "Membro" };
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

// L'invito salvato è { roomId, code }. I vecchi link avevano solo il codice: stanza originale.
function pendingInvite() {
    const raw = storageGet(INVITE_STORAGE_KEY);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        if (parsed?.roomId && parsed?.code) return parsed;
    } catch { /* formato vecchio */ }
    return { roomId: LEGACY_ROOM_ID, code: raw };
}

function setPendingInvite(invite) {
    storageSet(INVITE_STORAGE_KEY, invite ? JSON.stringify(invite) : "");
}

const pendingName = () => storageGet(PENDING_NAME_KEY);
const setPendingName = (name) => storageSet(PENDING_NAME_KEY, name);

// Il link d'invito è index.html#invito=STANZA.CODICE (o #invito=CODICE per i vecchi link).
function captureInviteFromUrl() {
    const match = window.location.hash.match(/invito=([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9]+))?/);
    if (match) {
        setPendingInvite(match[2] ? { roomId: match[1], code: match[2] } : { roomId: LEGACY_ROOM_ID, code: match[1] });
        history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    return !!match;
}

// Link d'invito aperto con l'app già aperta in questa scheda: il browser cambia solo l'hash.
window.addEventListener("hashchange", () => {
    if (!captureInviteFromUrl()) return;
    if (!state.user) renderAuthScreen();
    else route();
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
    $("form-username").hidden = mode !== "username";
    $("gate-superadmin-btn").hidden = mode !== "no-rooms-super";
    $("gate-account").textContent = state.user?.email ? `Collegato come ${state.user.email}` : "";
    showError("gate-error", message);

    if (mode === "username") {
        $("gate-title").textContent = "Scegli il tuo username";
        $("gate-text").textContent = "È il nome con cui ti vedranno gli altri, in tutte le stanze. Ognuno ha il suo: se è già preso te lo dico subito.";
    } else if (mode === "no-rooms-super") {
        $("gate-title").textContent = "Nessuna stanza";
        $("gate-text").textContent = "Sei il super admin: crea la prima stanza dal pannello, poi invita gli altri.";
    } else {
        $("gate-title").textContent = "Non fai ancora parte di nessuna stanza";
        $("gate-text").textContent = "Per entrare ti serve un link d'invito: chiedilo a chi gestisce la stanza e aprilo da questo dispositivo.";
    }
    showScreen("gate");
}

// ---------------------------------------------------------------------------
// Flusso di accesso
// ---------------------------------------------------------------------------

onAuthStateChanged(auth, (user) => {
    stopAllListeners();
    state = emptyState();
    state.user = user;

    if (!user) {
        renderAuthScreen();
        return;
    }
    showScreen("loading");
    subscribeMe();
    subscribeRooms();
    subscribeSavedSuggestions();
    watchList();
    watchNotificationSettings();
    if (isSuperAdmin()) subscribeAllUsers();
});

// Consigli con descrizione salvati dall'utente: restano finché non li toglie.
function subscribeSavedSuggestions() {
    unsub.saved = onSnapshot(collection(db, "users", uid(), "savedSuggestions"), (snap) => {
        state.savedSuggestions = snap.docs.map((d) => d.data());
        if (state.activeTab === "consigliami" && room()) renderSavedSuggestions();
    }, listenerError);
}

async function saveSuggestions(items, query) {
    const batch = writeBatch(db);
    items.forEach((it) => {
        batch.set(doc(db, "users", uid(), "savedSuggestions", String(it.tmdbId)), {
            tmdbId: it.tmdbId,
            title: String(it.title || "").slice(0, 200),
            year: Number.isInteger(it.year) ? it.year : null,
            posterPath: typeof it.posterPath === "string" ? it.posterPath : "",
            genres: Array.isArray(it.genres) ? it.genres.filter((g) => typeof g === "string" && g).map((g) => g.slice(0, 30)).slice(0, 5) : [],
            why: String(it.why || "").slice(0, 200),
            query: String(query || "").slice(0, 400),
            savedAt: serverTimestamp()
        });
    });
    await batch.commit();
}

async function removeSuggestion(tmdbId) {
    await deleteDoc(doc(db, "users", uid(), "savedSuggestions", String(tmdbId)));
}

function subscribeMe() {
    unsub.me = onSnapshot(doc(usersCol, uid()), { includeMetadataChanges: true }, (snap) => {
        if (!snap.exists() && snap.metadata.fromCache) return; // aspetto la risposta del server
        state.me = snap.exists() ? snap.data() : null;
        state.meLoaded = true;
        if (state.me) state.names[uid()] = state.me.name;
        route();
    }, (err) => {
        console.warn("Lettura del profilo non riuscita:", err.code || err);
        renderGate("no-rooms", "Impossibile collegarsi. Controlla la connessione e ricarica la pagina.");
    });
}

function subscribeRooms() {
    const q = isSuperAdmin() ? roomsCol : query(roomsCol, where("members", "array-contains", uid()));
    unsub.rooms = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
        if (snap.empty && snap.metadata.fromCache && !state.roomsLoaded) return;
        state.rooms = {};
        snap.forEach((d) => { state.rooms[d.id] = d.data(); });
        state.roomsLoaded = true;
        route();
    }, (err) => {
        console.warn("Lettura delle stanze non riuscita:", err.code || err);
        state.rooms = {};
        state.roomsLoaded = true;
        route();
    });
}

function subscribeAllUsers() {
    unsub.allUsers = onSnapshot(usersCol, (snap) => {
        state.allUsers = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
        state.allUsers.forEach((u) => { state.names[u.uid] = u.name; });
        if (room()) renderApp();
        if (!$("superadmin-modal").hidden) renderSuperAdmin();
    }, listenerError);
}

// Decide cosa mostrare: username da scegliere, invito da usare, stanza da aprire.
function route() {
    if (!state.user || state.joining) return;
    if (!state.meLoaded || !state.roomsLoaded) {
        showScreen("loading");
        return;
    }
    if (!state.me) {
        handleMissingUsername();
        return;
    }

    const invite = pendingInvite();
    if (invite) {
        if (isMemberOf(state.rooms[invite.roomId])) {
            setPendingInvite(null);
            state.preferRoomId = invite.roomId;
        } else {
            joinWithInvite(invite);
            return;
        }
    }
    if (pendingName()) setPendingName("");

    // Stanza aperta sparita (tolto dal gruppo, stanza eliminata): ne apro un'altra.
    if (state.roomId && !state.rooms[state.roomId]) {
        stopRoomListeners();
        state.roomId = null;
    }
    if (state.preferRoomId && state.rooms[state.preferRoomId]) {
        selectRoom(state.preferRoomId);
        state.preferRoomId = null;
    }
    if (!state.roomId) {
        const saved = storageGet(ROOM_STORAGE_KEY);
        const list = roomList();
        const next = (saved && state.rooms[saved]) ? saved : list[0]?.id;
        if (!next) {
            renderGate(isSuperAdmin() ? "no-rooms-super" : "no-rooms", state.gateMessage);
            return;
        }
        selectRoom(next);
    }
    ensureInvitesListener();
    renderApp();
}

// Niente username ancora: chi si è appena registrato o chi aveva già un nome nella prima stanza
// lo riceve in automatico, se è libero. Altrimenti lo sceglie.
async function handleMissingUsername() {
    if (state.claiming) return;
    if (state.autoClaimTried) {
        renderGate("username", state.gateMessage);
        return;
    }
    state.autoClaimTried = true;
    state.claiming = true;
    showScreen("loading");

    let candidate = pendingName();
    if (!candidate) {
        try {
            const legacy = await getDoc(doc(db, "rooms", LEGACY_ROOM_ID, "profiles", uid()));
            candidate = legacy.exists() ? legacy.data().name || "" : "";
        } catch { /* nessun profilo vecchio */ }
    }
    $("username-input").value = normalizeName(candidate);

    if (candidate) {
        try {
            await claimUsername(candidate);
            setPendingName("");
            state.claiming = false;
            return; // il listener del profilo rifà route()
        } catch (err) {
            state.gateMessage = err instanceof UsernameTakenError
                ? `"${normalizeName(candidate)}" è già in uso da un'altra persona: scegli un username diverso.`
                : claimErrorMessage(err);
        }
    }
    state.claiming = false;
    if (state.me) return;
    renderGate("username", state.gateMessage);
    usernameWatchers.gate.check();
}

async function joinWithInvite(invite) {
    state.joining = true;
    showScreen("loading");
    const { roomId, code } = invite;
    try {
        const inviteSnap = await getDoc(doc(db, "rooms", roomId, "invites", code));
        const data = inviteSnap.exists() ? inviteSnap.data() : null;
        if (!data || data.revoked || data.expiresAt.toMillis() < Date.now()) {
            setPendingInvite(null);
            state.gateMessage = "Il link d'invito è scaduto o è stato revocato. Chiedine uno nuovo.";
            showToast(state.gateMessage);
            return;
        }

        const profileRef = doc(db, "rooms", roomId, "profiles", uid());
        const existing = await getDoc(profileRef);
        const batch = writeBatch(db);
        if (existing.exists()) batch.update(profileRef, { inviteCode: code });
        else batch.set(profileRef, { inviteCode: code, joinedAt: serverTimestamp() });
        batch.update(roomDoc(roomId), { members: arrayUnion(uid()) });
        await batch.commit();

        setPendingInvite(null);
        state.preferRoomId = roomId;
        state.gateMessage = "";
        showToast(`Benvenuto/a${data.roomName ? ` in ${data.roomName}` : ""}!`);
    } catch (err) {
        console.error("Ingresso con invito non riuscito:", err);
        setPendingInvite(null);
        state.gateMessage = "Non sono riuscito a farti entrare: il link non è più valido o la stanza non accetta nuovi ingressi. Chiedi a chi gestisce la stanza.";
        showToast(state.gateMessage);
    } finally {
        state.joining = false;
        route();
    }
}

function selectRoom(roomId) {
    if (roomId === state.roomId) return;
    clearSuggestResults();
    stopRoomListeners();
    state.roomId = roomId;
    state.weeks = [];
    state.ratings = [];
    state.invites = [];
    state.legacyNames = {};
    state.profileIds = [];
    state.loaded = { weeks: false, ratings: false };
    state.selectedVoteWeekId = null;
    state.voteView = null;
    state.voteOnBehalfOf = null;
    storageSet(ROOM_STORAGE_KEY, roomId);
    startRoomListeners(roomId);
}

function startRoomListeners(roomId) {
    const current = () => state.roomId === roomId;
    unsub.weeks = onSnapshot(roomCol(roomId, "weeks"), { includeMetadataChanges: true }, (snap) => {
        if (!current()) return;
        state.weeks = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((w) => typeof w.startDate === "string");
        state.fromCache = snap.metadata.fromCache;
        state.loaded.weeks = true;
        renderApp();
    }, listenerError);
    unsub.ratings = onSnapshot(roomCol(roomId, "ratings"), (snap) => {
        if (!current()) return;
        state.ratings = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        state.loaded.ratings = true;
        renderApp();
    }, listenerError);
    // I profili della stanza servono solo per i nomi di chi non ha ancora scelto lo username.
    unsub.profiles = onSnapshot(roomCol(roomId, "profiles"), (snap) => {
        if (!current()) return;
        state.legacyNames = {};
        state.profileIds = snap.docs.map((d) => d.id);
        snap.forEach((d) => { if (d.data().name) state.legacyNames[d.id] = d.data().name; });
        renderApp();
    }, listenerError);
}

function ensureInvitesListener() {
    if (canManage() && !unsub.invites && state.roomId) {
        const roomId = state.roomId;
        unsub.invites = onSnapshot(roomCol(roomId, "invites"), (snap) => {
            if (state.roomId !== roomId) return;
            state.invites = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            renderInvites();
        }, listenerError);
    } else if (!canManage()) {
        stopListener("invites");
        state.invites = [];
    }
}

// Username dei membri della stanza aperta (il super admin li riceve già tutti).
function syncNameListeners() {
    if (isSuperAdmin() || !room()) return;
    const wanted = new Set([
        ...room().members,
        ...state.weeks.map((w) => w.proposerUid),
        ...state.ratings.map((r) => r.uid),
        ...(canManage() ? [...state.profileIds, ...roomBlocked(room())] : [])
    ].filter((u) => typeof u === "string" && u));
    wanted.forEach((u) => {
        if (nameUnsubs[u]) return;
        nameUnsubs[u] = onSnapshot(doc(usersCol, u), (snap) => {
            if (snap.exists()) state.names[u] = snap.data().name;
            else delete state.names[u];
            renderAppSoon();
        }, () => { /* utente non leggibile: resta il nome di riserva */ });
    });
}

function renderAppSoon() {
    clearTimeout(renderAppSoon.timer);
    renderAppSoon.timer = setTimeout(renderApp, 30);
}

function listenerError(err) {
    console.warn("Errore di sincronizzazione:", err.code || err);
}

// ---------------------------------------------------------------------------
// Render dell'app
// ---------------------------------------------------------------------------

function renderApp() {
    if (!state.me || !room() || !canView()) return;
    if (!state.loaded.weeks || !state.loaded.ratings) {
        showScreen("loading");
        return;
    }
    showScreen("app");
    syncNameListeners();

    const r = room();
    const manage = canManage();
    const role = roleIn(r);
    const many = roomList().length > 1 || isSuperAdmin();
    $("header-club-name").textContent = r.clubName || "Cineclub";
    $("header-room-caret").hidden = !many;
    $("header-room-btn").disabled = !many;
    document.title = r.clubName || "Cineclub";
    renderProfileHeader();
    $("superadmin-btn").hidden = !isSuperAdmin();
    $("admin-week-controls").hidden = !manage;
    $("calendar-subtitle").textContent = !isMember() && isSuperAdmin()
        ? "Non partecipi a questa stanza: la vedi e la gestisci da super admin"
        : manage
            ? "Gestisci tu questa stanza: aggiungi settimane, assegna i turni e gestisci il gruppo"
            : "Proponi il film quando è il tuo turno";

    renderSyncStatus();
    renderCalendar();
    renderVoting();
    renderLeaderboard();
    syncSerate();
    syncClubSeen();
    if (state.activeTab === "consigliami") {
        renderConsigliami();
        renderSavedSuggestions();
    }
    if (!$("superadmin-modal").hidden) renderSuperAdmin();
    if (!$("rooms-modal").hidden) renderRoomsModal();
}

function renderSyncStatus() {
    const online = navigator.onLine && !state.fromCache;
    $("sync-dot").className = `h-1.5 w-1.5 shrink-0 rounded-full ${online ? "bg-emerald-400" : "bg-amber-500"}`;
    $("sync-status").textContent = online ? "Sincronizzato" : "Offline: mostro gli ultimi dati salvati";
}

window.addEventListener("online", () => room() && renderSyncStatus());
window.addEventListener("offline", () => room() && renderSyncStatus());

const STATUS = {
    da_proporre: { label: "Da proporre", cls: "border-amber-500/30 bg-amber-500/15 text-amber-400" },
    in_programma: { label: "In programma", cls: "border-sky-500/30 bg-sky-500/15 text-sky-400" },
    visto: { label: "Visto ✓", cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-400" }
};

const CALENDAR_PLUS_ICON = `<svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M12 13v6M9 16h6"/></svg>`;

function weekCard(week, number, isCurrent) {
    const manage = canManage();
    const st = STATUS[week.status] || STATUS.da_proporre;
    const movie = hasMovie(week);
    const stats = weekStats(week.id);
    const mine = week.proposerUid === uid();
    const when = eventLabel(week);
    const canEdit = manage || (isMember() && mine);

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
                ${manage ? `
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
                ? weekMovieHtml(week)
                : `<p class="pt-0.5 text-sm italic text-zinc-500">Nessun film ancora proposto...</p>`}
            ${when ? dateBlockHtml(week, `<button type="button" data-action="add-calendar" data-week="${escapeHtml(week.id)}" title="Aggiungi al calendario" aria-label="Aggiungi al calendario" class="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-amber-400 transition hover:bg-zinc-700/70">${CALENDAR_PLUS_ICON}<span class="hidden min-[380px]:inline">Calendario</span></button>`) : ""}
            ${week.notes ? `
            <p class="flex items-start gap-1.5 rounded-xl border border-zinc-800 bg-zinc-800/40 px-3 py-2 text-xs text-zinc-300">
                <span class="text-zinc-500">📝</span><span>${escapeHtml(week.notes)}</span>
            </p>` : ""}
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
            <span class="text-[11px] text-zinc-500">${stats.count ? `Media ${stats.avg.toFixed(1)} su ${stats.count} ${stats.count === 1 ? "voto" : "voti"}` : ""}</span>
            <div class="flex items-center gap-2">
                ${isSuperAdmin() && week.status !== "visto" && (movie || when) ? `<button type="button" data-action="remind-week" data-week="${escapeHtml(week.id)}" title="Rimanda la notifica di questa serata" aria-label="Avvisa di nuovo" class="btn-secondary py-1.5">🔔 Avvisa</button>` : ""}
                ${week.status === "visto" && movie ? `<button type="button" data-action="jump-to-vote" data-week="${escapeHtml(week.id)}" class="btn-secondary py-1.5 text-amber-400">${votingStatus(week, state.weeks, nowKey()) === "open" ? "★ Vota" : "★ Pagelle"}</button>` : ""}
                ${canEdit ? `<button type="button" data-action="edit-week" data-week="${escapeHtml(week.id)}" class="btn-secondary py-1.5">${movie ? "Modifica" : "+ Proponi film"}</button>` : ""}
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
                ${canManage()
                    ? `<button type="button" data-action="append-weeks" data-count="4" class="btn-primary px-4 py-2 text-xs">+ Crea le prossime 4 settimane</button>`
                    : `<p class="text-xs text-zinc-500">Chi gestisce la stanza deve ancora creare il calendario.</p>`}
            </div>`;
        return;
    }

    const past = [];
    const upcoming = [];
    const now = nowKey();
    weeks.forEach((w, i) => {
        const entry = { week: w, number: i + 1 };
        // Un film passa nell'archivio solo quando il suo voto si chiude (come nei Voti); una settimana senza film
        // passa quando è trascorsa.
        const archived = hasMovie(w) ? votingStatus(w, weeks, now) === "closed" : w.startDate < monday;
        (archived ? past : upcoming).push(entry);
    });

    const upcomingHtml = upcoming.length
        ? upcoming.map(({ week, number }) => weekCard(week, number, week.startDate === monday)).join("")
        : `<div class="card p-6 text-center text-sm text-zinc-400">Nessuna settimana in programma.${canManage() ? " Aggiungine qualcuna dal tasto in alto." : ""}</div>`;

    const pastHtml = past.length ? `
        <details class="group card p-3" ${state.archiveOpen ? "open" : ""} data-archive>
            <summary class="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-zinc-300">
                <span>🗂️ Archivio: ${past.length} ${past.length === 1 ? "serata chiusa" : "serate chiuse"}</span>
                <span class="text-zinc-500 transition group-open:rotate-180">▾</span>
            </summary>
            <div class="mt-3 space-y-3.5">
                ${past.slice().reverse().map(({ week, number }) => weekCard(week, number, false)).join("")}
            </div>
        </details>` : "";

    container.innerHTML = pastHtml + upcomingHtml;
    container.querySelector("[data-archive]")?.addEventListener("toggle", (e) => {
        state.archiveOpen = e.currentTarget.open;
    });
}

function renderVoting() {
    const content = $("voting-card-content");
    const now = nowKey();
    const list = votableList(state.weeks, now);
    const openList = list.filter((x) => x.status === "open");
    const archiveList = list.filter((x) => x.status !== "open");

    if (list.length === 0) {
        $("vote-view-tabs").hidden = true;
        content.innerHTML = `<p class="py-6 text-center text-xs text-zinc-400">Il voto si apre all'ora della serata. Quando qualcuno propone un film nel <strong>Calendario</strong> lo trovi qui.</p>`;
        return;
    }
    $("vote-view-tabs").hidden = false;

    // Quale scheda: quella toccata; altrimenti quella del film selezionato (per esempio dal Calendario);
    // altrimenti "In votazione" se c'è un film aperto, sennò l'archivio.
    const selected = list.find((x) => x.week.id === state.selectedVoteWeekId);
    let view = state.voteView;
    if (view !== "open" && view !== "archive") {
        view = selected ? (selected.status === "open" ? "open" : "archive") : openList.length ? "open" : "archive";
    }
    $("vote-view-open").setAttribute("aria-selected", String(view === "open"));
    $("vote-view-archive").setAttribute("aria-selected", String(view === "archive"));
    $("vote-view-archive").textContent = `🔒 Archivio${archiveList.length ? ` (${archiveList.length})` : ""}`;

    if (view === "open") {
        // Un solo film è aperto alla volta: si vota direttamente.
        if (openList.length === 0) {
            state.selectedVoteWeekId = null;
            content.innerHTML = `<p class="py-6 text-center text-xs text-zinc-400">Nessun film in votazione adesso. Il voto si apre all'ora della prossima serata; i film già chiusi sono nell'<strong>Archivio</strong>.</p>`;
            return;
        }
        state.selectedVoteWeekId = openList[0].week.id;
        renderVotingCard();
        return;
    }

    // Archivio: l'elenco dei film chiusi; si tocca un film per vedere le pagelle.
    if (archiveList.length === 0) {
        state.selectedVoteWeekId = null;
        content.innerHTML = `<p class="py-6 text-center text-xs text-zinc-400">L'archivio è vuoto: i film finiscono qui quando il loro voto si chiude.</p>`;
        return;
    }
    if (selected && selected.status !== "open") {
        renderVotingCard();
        return;
    }
    state.selectedVoteWeekId = null;
    content.innerHTML = `
        <div class="space-y-2">
            ${archiveList.map(({ week: w }) => {
                const st = weekStats(w.id);
                return `
                <button type="button" data-action="vote-pick" data-week="${escapeHtml(w.id)}" class="flex w-full items-center gap-3 rounded-2xl border border-zinc-700/60 bg-zinc-800/60 p-3 text-left transition hover:border-zinc-600">
                    ${thumbHtml(w)}
                    <div class="min-w-0 flex-1">
                        <div class="truncate text-sm font-semibold text-white">${escapeHtml(w.movieTitle)}</div>
                        <div class="text-[11px] text-zinc-400">Sett. ${weekNumber(w.id)} · ${escapeHtml(weekLabel(w.startDate))}</div>
                    </div>
                    <div class="shrink-0 text-right text-xs font-bold text-amber-400">${st.count ? st.avg.toFixed(1) : "—"}</div>
                </button>`;
            }).join("")}
        </div>`;
}

function renderVotingCard() {
    const content = $("voting-card-content");
    const week = state.weeks.find((w) => w.id === state.selectedVoteWeekId);
    if (!week) {
        content.innerHTML = "";
        return;
    }

    const manage = canManage();
    const stats = weekStats(week.id);
    const members = room().members;
    const ratings = ratingsForWeek(week.id);
    const now = nowKey();
    const voteStatus = votingStatus(week, state.weeks, now);
    const mayVote = canVoteOn(week, state.weeks, now, { manager: manage });

    if (!manage || !members.includes(state.voteOnBehalfOf)) {
        state.voteOnBehalfOf = members.includes(uid()) || !manage ? uid() : members[0] || null;
    }
    const voterUid = state.voteOnBehalfOf;
    const existing = ratings.find((r) => r.uid === voterUid);
    const score = existing ? existing.score : 7;

    const header = `
        <div class="flex items-center justify-between rounded-2xl border border-zinc-700/60 bg-zinc-800/60 p-3.5">
            <div class="flex min-w-0 items-center gap-3">
                ${thumbHtml(week)}
                <div class="min-w-0">
                    <span class="text-[11px] text-zinc-400">Proposto da <strong class="text-amber-400">${escapeHtml(memberName(week.proposerUid))}</strong></span>
                    <h3 class="truncate text-base font-extrabold text-white">${escapeHtml(week.movieTitle)}</h3>
                    <span class="text-[11px] font-semibold ${voteStatus === "open" ? "text-emerald-400" : "text-zinc-500"}">${voteStatus === "open" ? `🟢 Si vota fino a ${escapeHtml(voteCloseLabel(week))}` : "🔒 Voto chiuso"}</span>
                </div>
            </div>
            <div class="shrink-0 text-right">
                <div class="text-2xl font-black text-amber-400">${stats.avg !== null ? stats.avg.toFixed(1) : "-"}</div>
                <div class="text-[10px] uppercase tracking-wider text-zinc-400">Media / 10</div>
            </div>
        </div>`;

    let form;
    if (week.status !== "visto") {
        form = voteStatus === "open"
            ? `
            <div class="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-center">
                <p class="text-xs text-zinc-300">Si vota dopo la visione. Quando avete visto il film, tocca qui e si aprono i voti.</p>
                ${isMember() || manage ? `<button type="button" data-action="mark-seen" data-week="${escapeHtml(week.id)}" class="btn-secondary py-2 text-emerald-400">Apri i voti ✓</button>` : ""}
            </div>`
            : `<p class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">Questo film non è stato segnato come visto: non ci sono voti.${manage ? " Come admin puoi aprirlo." : ""}</p>
               ${manage ? `<div class="text-center"><button type="button" data-action="mark-seen" data-week="${escapeHtml(week.id)}" class="btn-secondary py-2 text-emerald-400">Apri i voti ✓</button></div>` : ""}`;
    } else if (!mayVote) {
        form = `<p class="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">🔒 Il voto di questo film è chiuso: qui sotto trovi le pagelle del gruppo. Chi gestisce la stanza può ancora modificarle.</p>`;
    } else if (!voterUid) {
        form = `<p class="py-3 text-center text-xs text-zinc-400">Nella stanza non c'è ancora nessuno che possa votare.</p>`;
    } else {
        form = `
            <div class="space-y-3 pt-1">
                ${manage ? `
                <div>
                    <label for="vote-on-behalf" class="label">Voto di</label>
                    <select id="vote-on-behalf" class="input font-semibold">
                        ${members.map((m) => `<option value="${escapeHtml(m)}" ${m === voterUid ? "selected" : ""}>${escapeHtml(memberName(m))}${m === uid() ? " (tu)" : ""}</option>`).join("")}
                    </select>
                    <p class="mt-1 text-[11px] text-zinc-500">Puoi registrare il voto anche per chi non usa l'app.</p>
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
                        : `<span class="shrink-0 text-[11px] italic text-zinc-500">${voteStatus === "open" ? "In attesa" : "Non ha votato"}</span>`}
                </div>`;
            }).join("")}
        </div>`;

    const back = voteStatus !== "open"
        ? `<button type="button" data-action="vote-back" class="text-xs font-semibold text-zinc-400 hover:text-white">← Archivio</button>`
        : "";
    content.innerHTML = back + header + form + reportCards;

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
                    ${thumbHtml(week)}
                    <div class="min-w-0">
                        <div class="truncate text-sm font-bold text-white">${escapeHtml(week.movieTitle)}</div>
                        <div class="text-[11px] text-zinc-400">Scelto da ${escapeHtml(memberName(week.proposerUid))} · ${stats.count} ${stats.count === 1 ? "voto" : "voti"}</div>
                    </div>
                </div>
                <span class="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-black text-zinc-950">${stats.avg.toFixed(2)}</span>
            </div>`;
        }).join("");

    const byProposer = {};
    room().members.forEach((m) => { byProposer[m] = []; });
    rated.forEach(({ week, stats }) => {
        (byProposer[week.proposerUid] ||= []).push(stats.avg);
    });
    const proposers = Object.entries(byProposer)
        .map(([m, avgs]) => ({ m, count: avgs.length, avg: avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null }))
        .sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));

    $("proposer-ranking-list").innerHTML = proposers.length === 0
        ? `<p class="py-2 text-xs text-zinc-500">Nessun membro nella stanza.</p>`
        : proposers.map((p, i) => `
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
            <div class="text-sm font-extrabold text-white">${who ? escapeHtml(memberName(who.m)) : "-"}</div>
            <div class="text-[11px] text-zinc-400">${who ? detail(who) : "Serve qualche voto in più"}</div>
        </div>`;

    $("fun-stats-grid").innerHTML =
        tile("🧐 Il critico severo", "text-rose-400", strict, (w) => `Media voti dati: ${w.avg.toFixed(1)}`) +
        tile("🍿 Il generoso", "text-emerald-400", generous, (w) => `Media voti dati: ${w.avg.toFixed(1)}`) +
        tile("🎟️ Sempre presente", "text-amber-400", active, (w) => `${w.count} ${w.count === 1 ? "film votato" : "film votati"}`);
}

function switchTab(tab) {
    if (state.activeTab === "consigliami" && tab !== "consigliami") clearSuggestResults();
    state.activeTab = tab;
    ["calendar", "voting", "leaderboard", "consigliami", "io"].forEach((t) => {
        $(`view-${t}`).hidden = t !== tab;
        const btn = $(`nav-${t}`);
        if (t === tab) btn.setAttribute("aria-current", "page");
        else btn.removeAttribute("aria-current");
    });
    if (tab === "consigliami" && room()) {
        renderConsigliami();
        renderSuggestBox();
        renderSavedSuggestions();
    }
    if (tab === "io") {
        showProfile();
        renderList();
    }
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
    if (id === "rsvp-modal") onRsvpModalClosed();
    if (id === "movie-modal") stopTrailer();
    if (id === "import-modal") onImportClosed();
    if (id === "list-item-modal") onItemModalClosed();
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

// --- Settimane ---------------------------------------------------------------

function openEditWeek(weekId) {
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week) return;
    const manage = canManage();

    $("edit-week-id").value = week.id;
    $("modal-week-badge").textContent = `Settimana ${weekNumber(week.id)}`;
    $("modal-week-dates").textContent = weekLabel(week.startDate);

    const options = [...new Set([...room().members, week.proposerUid].filter(Boolean))];
    const proposer = $("edit-week-proposer");
    proposer.innerHTML = options.length
        ? options.map((m) => `<option value="${escapeHtml(m)}" ${m === week.proposerUid ? "selected" : ""}>${escapeHtml(memberName(m))}</option>`).join("")
        : `<option value="">Nessun membro</option>`;
    proposer.disabled = !manage;
    $("proposer-lock-hint").hidden = manage;
    $("delete-week-btn").hidden = !manage;

    // Il giorno si sceglie dentro la settimana: il selettore si apre già sulle date giuste.
    const dateInput = $("edit-week-date");
    dateInput.min = week.startDate;
    dateInput.max = addDays(week.startDate, 6);
    dateInput.value = isYmd(week.eventDate) ? week.eventDate : "";
    $("edit-week-time").value = isHm(week.eventTime) ? week.eventTime : "";
    $("edit-week-confirm-wrap").hidden = !manage;
    $("edit-week-confirm").checked = isYmd(week.eventDate) && week.dateStatus !== "proposta";
    $("edit-week-date-hint").hidden = manage;
    setMovieField(week);
    renderProposeStrip();
    $("edit-week-notes").value = week.notes || "";
    document.querySelectorAll('input[name="week-status"]').forEach((r) => {
        r.checked = r.value === (week.status || "da_proporre");
    });
    showError("week-error", "");
    openModal("edit-week-modal");
}

async function saveWeek() {
    const id = $("edit-week-id").value;
    const week = state.weeks.find((w) => w.id === id);
    if (!week) return;

    await movieFieldReady();
    const { movieTitle, fields: movieFields } = readMovieField(week);
    const notes = $("edit-week-notes").value.trim();
    const eventDate = $("edit-week-date").value;
    const eventTime = $("edit-week-time").value;
    if (eventDate && (!isYmd(eventDate) || eventDate < week.startDate || eventDate > addDays(week.startDate, 6))) {
        showError("week-error", `Scegli un giorno tra ${weekLabel(week.startDate)}.`);
        return;
    }
    if (eventTime && !eventDate) {
        showError("week-error", "Hai messo l'ora: scegli anche il giorno.");
        return;
    }
    let status = document.querySelector('input[name="week-status"]:checked')?.value || "da_proporre";
    if (movieTitle && status === "da_proporre") status = "in_programma";
    if (!movieTitle) status = "da_proporre";

    const update = {
        movieTitle,
        eventDate: eventDate || "",
        eventTime: eventDate && isHm(eventTime) ? eventTime : "",
        notes,
        status,
        ...movieFields,
        updatedAt: serverTimestamp(),
        updatedBy: uid()
    };
    if (canManage() && $("edit-week-proposer").value) update.proposerUid = $("edit-week-proposer").value;
    // Data fissata o spostata: diventa una proposta da confermare (o confermata, se lo decide chi gestisce).
    const dateUpdate = nextDateStatus(week, update, { manager: canManage(), confirmNow: $("edit-week-confirm").checked, uid: uid() });
    if (dateUpdate) Object.assign(update, dateUpdate);
    // Se la data cambia mentre c'era una proposta di spostamento, quella proposta non ha più senso.
    const dateMoved = update.eventDate !== (week.eventDate || "") || update.eventTime !== (week.eventTime || "");
    if (dateMoved && week.altDate) Object.assign(update, { altDate: "", altTime: "", altBy: "" });
    // Chi gestisce toglie la conferma senza cambiare la data: le vecchie risposte "Ci sei?" non devono
    // riconfermarla da sole, quindi si azzerano e tutti rispondono di nuovo.
    const unconfirmed = !dateMoved && dateUpdate?.dateStatus === "proposta" && dateState(week) === "confermata";
    if (unconfirmed && week.altDate) Object.assign(update, { altDate: "", altTime: "", altBy: "" });

    const commit = async () => {
        closeModal("edit-week-modal");
        const kinds = changedKinds(week, update);
        const roomId = state.roomId;
        if (update.dateStatus === "proposta") skipPopupFor(roomId, { ...week, ...update, id });
        try {
            await updateDoc(doc(roomCol(roomId, "weeks"), id), update);
            showToast("Settimana aggiornata!");
            if (unconfirmed) {
                try {
                    const answers = await getDocs(collection(db, "rooms", roomId, "weeks", id, "rsvp"));
                    const batch = writeBatch(db);
                    answers.forEach((d) => batch.delete(d.ref));
                    await batch.commit();
                } catch (err) {
                    console.error(err);
                    showToast("Conferma tolta, ma non sono riuscito ad azzerare le risposte.");
                }
            } else if (update.dateStatus === "proposta" && dateUpdate) await answerOwnProposal({ ...week, ...update, id });
            notifyOthers(roomId, id, kinds);
        } catch (err) {
            console.error(err);
            showToast("Salvataggio non riuscito: controlla la connessione.");
        }
    };
    if (unconfirmed) {
        // Togliere la conferma azzera le risposte "Ci sei?": prima si chiede conferma (la modifica resta aperta).
        confirmAction(
            "Togliere la conferma?",
            "La data torna da confermare e tutte le risposte \"Ci sei?\" di questa serata vengono cancellate: ognuno dovrà rispondere di nuovo.",
            "Togli conferma",
            commit
        );
        return;
    }
    await commit();
}

function requestDeleteWeek(weekId) {
    if (!canManage()) return;
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week) return;
    const votes = ratingsForWeek(weekId).length;
    const roomId = state.roomId;
    confirmAction(
        "Elimina settimana",
        `Vuoi eliminare la settimana ${weekLabel(week.startDate)}${hasMovie(week) ? ` (${week.movieTitle})` : ""}?${votes ? ` Verranno cancellati anche ${votes} ${votes === 1 ? "voto" : "voti"}.` : ""}`,
        "Elimina",
        async () => {
            const batch = writeBatch(db);
            ratingsForWeek(weekId).forEach((r) => batch.delete(doc(roomCol(roomId, "ratings"), r.id)));
            batch.delete(doc(roomCol(roomId, "weeks"), weekId));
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
    if (!canManage()) return;
    const members = room().members;
    if (!members.length) {
        showToast("La stanza non ha ancora membri: invita qualcuno prima di creare i turni.");
        return;
    }
    const weeks = sortedWeeks();
    const last = weeks[weeks.length - 1];
    let start = last ? addDays(last.startDate, 7) : currentMonday();
    if (start < currentMonday()) start = currentMonday();
    let previous = last?.proposerUid || "";

    const weeksCol = roomCol(state.roomId, "weeks");
    const batch = writeBatch(db);
    for (let i = 0; i < count; i++) {
        const proposerUid = nextInRotation(previous, members);
        batch.set(doc(weeksCol), {
            startDate: addDays(start, i * 7),
            proposerUid,
            movieTitle: "",
            eventDate: "",
            eventTime: "",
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

// Una settimana prima della più vecchia (o, se il calendario parte da qui, quella scorsa): serve
// a registrare serate già fatte. Il turno va alla persona che precede, nella rotazione, quella
// della settimana successiva.
async function addPastWeek() {
    if (!canManage()) return;
    const members = room().members;
    if (!members.length) {
        showToast("La stanza non ha ancora membri: invita qualcuno prima di creare i turni.");
        return;
    }
    const first = sortedWeeks()[0];
    const monday = currentMonday();
    const base = first && first.startDate < monday ? first.startDate : monday;
    const startDate = addDays(base, -7);
    const nextIdx = first ? members.indexOf(first.proposerUid) : -1;
    const proposerUid = nextIdx === -1 ? members[0] : members[(nextIdx - 1 + members.length) % members.length];
    try {
        await setDoc(doc(roomCol(state.roomId, "weeks")), {
            startDate,
            proposerUid,
            movieTitle: "",
            eventDate: "",
            eventTime: "",
            notes: "",
            status: "da_proporre",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            updatedBy: uid()
        });
        state.archiveOpen = true;
        closeModal("settings-modal");
        showToast(`Aggiunta la settimana ${weekLabel(startDate)}: la trovi nell'Archivio`);
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito ad aggiungere la settimana.");
    }
}

function clearFutureWeeks() {
    if (!canManage()) return;
    const targets = state.weeks.filter(isOpenFutureWeek);
    if (targets.length === 0) {
        showToast("Non ci sono settimane future vuote da togliere.");
        return;
    }
    const weeksCol = roomCol(state.roomId, "weeks");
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

// --- Voti ---------------------------------------------------------------------

async function submitVote(weekId) {
    if (voteLocked(weekId)) return;
    const voterUid = canManage() ? state.voteOnBehalfOf || uid() : uid();
    const score = parseFloat($("vote-score").value);
    const comment = $("vote-comment").value.trim();
    try {
        await setDoc(doc(roomCol(state.roomId, "ratings"), `${weekId}_${voterUid}`), {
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

// Il voto si cambia solo finché il film è aperto; chi gestisce la stanza può sempre.
function voteLocked(weekId) {
    const week = state.weeks.find((w) => w.id === weekId);
    if (!week || canVoteOn(week, state.weeks, nowKey(), { manager: canManage() })) return false;
    showToast("Il voto di questo film è chiuso.");
    renderVotingCard();
    return true;
}

async function deleteVote(weekId, voterUid) {
    if (voteLocked(weekId)) return;
    try {
        await deleteDoc(doc(roomCol(state.roomId, "ratings"), `${weekId}_${voterUid}`));
        showToast("Voto rimosso");
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a rimuovere il voto.");
    }
}

async function markSeen(weekId) {
    try {
        await updateDoc(doc(roomCol(state.roomId, "weeks"), weekId), { status: "visto", updatedAt: serverTimestamp(), updatedBy: uid() });
        notifyOthers(state.roomId, weekId, ["seen"]);
        showToast("Segnato come visto: ora si vota!");
    } catch (err) {
        console.error(err);
        showToast("Aggiornamento non riuscito.");
    }
}

// --- Profilo -----------------------------------------------------------------

// Nome, iniziale e ruolo in cima alla sezione Profilo.
function renderProfileHeader() {
    const name = myName() || "";
    const r = room();
    $("io-name").textContent = name || "Il tuo profilo";
    $("io-avatar").textContent = (name.trim()[0] || "?").toUpperCase();
    $("io-role").textContent = isSuperAdmin()
        ? "🛡️ Super admin"
        : isSubadminOf(r) ? `👑 Subadmin di ${r.clubName || "questa stanza"}` : `👤 Membro di ${r?.clubName || "questa stanza"}`;
}

// Riempie i campi del profilo quando si apre la sezione (non a ogni aggiornamento: si perderebbe ciò che si scrive).
function showProfile() {
    const r = room();
    renderProfileHeader();
    $("profile-name").value = myName();
    usernameWatchers.profile.reset();
    $("profile-email").textContent = state.user?.email || "";
    $("profile-role").textContent = isSuperAdmin()
        ? "🛡️ Sei il super admin: vedi e gestisci tutte le stanze."
        : isSubadminOf(r)
            ? `👑 Sei subadmin di ${r.clubName || "questa stanza"}.`
            : `👤 Sei membro di ${r?.clubName || "questa stanza"}.`;

    const email = (state.user?.email || "").trim().toLowerCase();
    const superPending = email === SUPER_ADMIN_EMAIL.toLowerCase() && !state.user.emailVerified;
    $("profile-verify-box").hidden = !superPending;
    $("form-email").hidden = true;
    $("email-new").value = "";
    $("email-password").value = "";
    showError("email-error", "");
    showError("profile-error", "");
    $("share-seen").checked = state.me?.shareSeen === true;
    renderNotifyBox();
}

// "Conta nei già visto del club": un'impostazione sul proprio profilo, spenta di base.
async function saveShareSeen(on) {
    const name = state.me?.name;
    if (!name) return;
    try {
        await updateDoc(doc(usersCol, uid()), { name, nameKey: name.toLowerCase(), shareSeen: on, updatedAt: serverTimestamp() });
        showToast(on ? "Ora conti nei «già visto» del club." : "Non conti più nei «già visto» del club.");
    } catch (err) {
        console.error(err);
        $("share-seen").checked = !on;
        showToast("Non salvato: controlla la connessione.");
    }
}

async function saveProfile() {
    const form = $("form-profile");
    const name = normalizeName($("profile-name").value);
    if (name === state.me?.name) {
        showToast("Lo username è già questo");
        return;
    }
    setBusy(form, true, "Salvo...");
    try {
        await claimUsername(name);
        showToast("Username aggiornato");
    } catch (err) {
        showError("profile-error", claimErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
}

// Cambio email: Firebase manda un link alla nuova casella e l'email cambia solo quando lo apri.
async function changeEmail() {
    const form = $("form-email");
    const newEmail = $("email-new").value.trim();
    const password = $("email-password").value;
    if (!newEmail || !password) {
        showError("email-error", "Scrivi la nuova email e la password attuale.");
        return;
    }
    showError("email-error", "");
    setBusy(form, true, "Invio...");
    try {
        await reauthenticateWithCredential(state.user, EmailAuthProvider.credential(state.user.email, password));
        await verifyBeforeUpdateEmail(state.user, newEmail);
        $("form-email").hidden = true;
        $("email-password").value = "";
        showToast(`Ti ho mandato un link a ${newEmail}: aprilo per confermare, poi accedi con la nuova email.`);
    } catch (err) {
        showError("email-error", authErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
}

async function sendVerification() {
    try {
        await sendEmailVerification(state.user);
        showToast("Ti ho mandato il link di verifica. Dopo averlo aperto, esci e rientra.");
    } catch (err) {
        showToast(authErrorMessage(err));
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
    document.querySelectorAll(".modal:not([hidden])").forEach((m) => closeModal(m.id));
    setPendingName("");
    await signOut(auth);
    showToast("Sei uscito.");
}

// --- Rinomina utente (super admin) ------------------------------------------

let renameTarget = null;

function openRename(targetUid) {
    if (!isSuperAdmin()) return;
    renameTarget = targetUid;
    $("rename-current").textContent = memberName(targetUid);
    $("rename-input").value = state.names[targetUid] || state.legacyNames[targetUid] || "";
    usernameWatchers.rename.reset();
    showError("rename-error", "");
    openModal("rename-modal");
}

async function saveRename() {
    if (!isSuperAdmin() || !renameTarget) return;
    const form = $("form-rename");
    setBusy(form, true, "Salvo...");
    try {
        const name = await claimUsername($("rename-input").value, renameTarget);
        closeModal("rename-modal");
        showToast(`Username cambiato in ${name}`);
        renderApp();
        if (!$("settings-modal").hidden) renderSettingsMembers();
        if (!$("superadmin-modal").hidden) renderSuperAdmin();
    } catch (err) {
        showError("rename-error", claimErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
}

// --- Impostazioni della stanza ---------------------------------------------

function openSettings() {
    const r = room();
    const manage = canManage();
    $("settings-admin").hidden = !manage;
    $("settings-member").hidden = manage;
    $("settings-title").textContent = r.clubName || "Stanza";
    $("settings-subtitle").textContent = manage ? "Membri, turni e inviti" : "Informazioni sul gruppo";

    if (manage) {
        $("settings-club-name").value = r.clubName || "";
        state.settingsDraft = { members: [...r.members], admins: [...(r.admins || [])], blocked: roomBlocked(r), original: [...r.members] };
        renderJoinsClosed();
        $("settings-admin-hint").textContent = isSuperAdmin()
            ? "L'ordine decide la rotazione. Salvando, i turni delle settimane future ancora vuote vengono ricalcolati. 👑 = subadmin di questa stanza (tocca per nominarlo o toglierlo), ✎ = cambia username."
            : "L'ordine decide la rotazione. Salvando, i turni delle settimane future ancora vuote vengono ricalcolati. 👑 = subadmin: li nomina il super admin.";
        renderSettingsMembers();
        renderInvites();
    } else {
        const admins = (r.admins || []).map(memberName);
        $("settings-admins-display").textContent = admins.length ? admins.join(", ") : "il super admin";
        $("settings-members-display").textContent = r.members.map(memberName).join(" → ");
    }
    openModal("settings-modal");
}

function renderSettingsMembers() {
    const draft = state.settingsDraft;
    if (!draft) return;
    const sup = isSuperAdmin();
    if (draft.members.length === 0) {
        $("settings-members").innerHTML = `<p class="rounded-xl border border-dashed border-zinc-700 p-3 text-center text-[11px] text-zinc-500">Nessun membro: crea un link d'invito qui sotto.</p>`;
        renderSettingsFormer();
        return;
    }
    $("settings-members").innerHTML = draft.members.map((m, i) => {
        const isAdm = draft.admins.includes(m);
        const isMe = m === uid();
        // Il subadmin non toglie sé stesso né gli altri subadmin.
        const canRemove = sup || (!isMe && !isAdm);
        return `
        <div class="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-800/50 px-2.5 py-2">
            <span class="w-5 text-center text-[11px] font-bold text-zinc-500">${i + 1}</span>
            <span class="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100">${escapeHtml(memberName(m))}${isMe ? " (tu)" : ""}</span>
            ${sup ? `<button type="button" data-action="rename-user" data-uid="${escapeHtml(m)}" title="Cambia username" aria-label="Cambia username" class="rounded-lg px-1.5 py-1 text-zinc-400 hover:text-white">✎</button>` : ""}
            <button type="button" data-action="member-up" data-index="${i}" ${i === 0 ? "disabled" : ""} class="rounded-lg px-1.5 py-1 text-zinc-400 hover:text-white disabled:opacity-30" aria-label="Sposta su">▲</button>
            <button type="button" data-action="member-down" data-index="${i}" ${i === draft.members.length - 1 ? "disabled" : ""} class="rounded-lg px-1.5 py-1 text-zinc-400 hover:text-white disabled:opacity-30" aria-label="Sposta giù">▼</button>
            ${sup
                ? `<button type="button" data-action="member-admin" data-index="${i}" title="${isAdm ? "Togli subadmin" : "Nomina subadmin"}" aria-label="${isAdm ? "Togli subadmin" : "Nomina subadmin"}" class="rounded-lg px-1.5 py-1 ${isAdm ? "" : "opacity-30 grayscale"}">👑</button>`
                : `<span class="px-1.5 py-1 ${isAdm ? "" : "invisible"}" title="Subadmin">👑</span>`}
            <button type="button" data-action="member-remove" data-index="${i}" ${canRemove ? "" : "disabled"} title="Togli dalla stanza" aria-label="Togli dalla stanza" class="rounded-lg px-1.5 py-1 text-zinc-500 hover:text-rose-400 disabled:opacity-30">✕</button>
        </div>`;
    }).join("");
    renderSettingsFormer();
}

// Chi è uscito (o è stato tolto) e può essere bloccato, e chi è già bloccato.
function renderSettingsFormer() {
    const draft = state.settingsDraft;
    if (!draft) return;
    const former = [...new Set([...state.profileIds, ...draft.original])]
        .filter((u) => u !== uid() && !draft.members.includes(u) && !draft.blocked.includes(u));
    const row = (u, action, label, cls) => `
        <div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-800/30 px-2.5 py-1.5">
            <span class="min-w-0 truncate text-sm text-zinc-300">${escapeHtml(memberName(u))}</span>
            <button type="button" data-action="${action}" data-uid="${escapeHtml(u)}" class="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold ${cls}">${label}</button>
        </div>`;
    $("settings-former-box").hidden = former.length === 0;
    $("settings-former").innerHTML = former.map((u) => row(u, "member-block", "⛔ Blocca", "text-rose-400 hover:bg-rose-950/60")).join("");
    $("settings-blocked-box").hidden = draft.blocked.length === 0;
    $("settings-blocked").innerHTML = draft.blocked.map((u) => row(u, "member-unblock", "Sblocca", "text-zinc-300 hover:bg-zinc-700/70")).join("");
}

function blockDraftUser(action, target) {
    const draft = state.settingsDraft;
    if (!draft || typeof target !== "string" || target === uid()) return;
    if (action === "member-block" && !draft.members.includes(target) && !draft.blocked.includes(target)) {
        draft.blocked = [...draft.blocked, target];
    } else if (action === "member-unblock") {
        draft.blocked = draft.blocked.filter((u) => u !== target);
    }
    renderSettingsFormer();
}

function renderJoinsClosed() {
    const closed = roomClosed(room());
    $("settings-joins-closed").checked = closed;
    $("create-invite-btn").disabled = closed;
    $("invites-closed-hint").hidden = !closed;
}

async function toggleJoinsClosed(closed) {
    if (!canManage() || !room()) return;
    const box = $("settings-joins-closed");
    box.disabled = true;
    try {
        await updateDoc(roomDoc(state.roomId), { joinsClosed: closed });
        showToast(closed ? "Stanza chiusa: nessuno può più entrare con i link" : "Stanza riaperta: i link attivi funzionano di nuovo");
    } catch (err) {
        console.error(err);
        box.checked = !closed;
        showToast("Non sono riuscito a cambiare l'apertura. Controlla che le regole Firestore siano pubblicate.");
    } finally {
        box.disabled = false;
        renderJoinsClosed();
    }
}

function editDraftMember(action, index) {
    const draft = state.settingsDraft;
    if (!draft) return;
    const sup = isSuperAdmin();
    const m = draft.members[index];
    if (action === "member-up" && index > 0) {
        [draft.members[index - 1], draft.members[index]] = [draft.members[index], draft.members[index - 1]];
    } else if (action === "member-down" && index < draft.members.length - 1) {
        [draft.members[index + 1], draft.members[index]] = [draft.members[index], draft.members[index + 1]];
    } else if (action === "member-admin" && sup) {
        draft.admins = draft.admins.includes(m) ? draft.admins.filter((a) => a !== m) : [...draft.admins, m];
    } else if (action === "member-remove" && (sup || (m !== uid() && !draft.admins.includes(m)))) {
        draft.members.splice(index, 1);
        draft.admins = draft.admins.filter((a) => a !== m);
    }
    renderSettingsMembers();
}

async function saveSettings() {
    if (!canManage() || !state.settingsDraft) return;
    const clubName = $("settings-club-name").value.trim() || "Cineclub";
    const { members, admins } = state.settingsDraft;
    // Chi è di nuovo membro non resta tra i bloccati.
    const blocked = state.settingsDraft.blocked.filter((u) => !members.includes(u));
    const roomId = state.roomId;
    const weeksCol = roomCol(roomId, "weeks");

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
    // Solo il super admin cambia i subadmin.
    // "blocked" si scrive solo se cambia: così il salvataggio funziona anche con le regole di prima.
    const before = roomBlocked(room());
    const blockedChanged = blocked.length !== before.length || blocked.some((u) => !before.includes(u));
    const update = isSuperAdmin() ? { clubName, members, admins } : { clubName, members };
    if (blockedChanged) update.blocked = blocked;
    batch.update(roomDoc(roomId), update);

    closeModal("settings-modal");
    try {
        await batch.commit();
        showToast("Stanza salvata");
    } catch (err) {
        console.error(err);
        showToast("Salvataggio non riuscito.");
    }
}

function inviteUrl(code) {
    return `${appBaseUrl()}#invito=${state.roomId}.${code}`;
}

function renderInvites() {
    const list = $("invites-list");
    if (!list || !canManage()) return;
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
    if (!canManage()) return;
    if (roomClosed(room())) {
        showToast("La stanza è chiusa ai nuovi ingressi: riaprila per creare un link.");
        return;
    }
    const code = randomCode();
    try {
        await setDoc(doc(roomCol(state.roomId, "invites"), code), {
            createdBy: uid(),
            createdAt: serverTimestamp(),
            expiresAt: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
            revoked: false,
            roomName: room().clubName || ""
        });
        await shareInvite(code);
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a creare l'invito.");
    }
}

async function shareInvite(code) {
    const url = inviteUrl(code);
    const name = room().clubName || "Cineclub";
    const text = `Entra nella stanza "${name}" del Cineclub: registrati da questo link`;
    if (navigator.share) {
        try {
            await navigator.share({ title: name, text, url });
            return;
        } catch (err) {
            if (err?.name === "AbortError") return;
        }
    }
    showToast(await copyText(url) ? "Link d'invito copiato: incollalo nel gruppo" : "Copia il link dalla lista qui sotto");
}

async function revokeInvite(code) {
    try {
        await updateDoc(doc(roomCol(state.roomId, "invites"), code), { revoked: true });
        showToast("Invito revocato");
    } catch (err) {
        console.error(err);
        showToast("Non sono riuscito a revocare l'invito.");
    }
}

// --- Cambio stanza ---------------------------------------------------------

function renderRoomsModal() {
    $("rooms-list").innerHTML = roomList().map((r) => {
        const current = r.id === state.roomId;
        const member = isMemberOf(r);
        const role = isSuperAdmin() ? (member ? "Partecipi · super admin" : "Non partecipi · super admin")
            : isSubadminOf(r) ? "Subadmin" : "Membro";
        return `
        <button type="button" data-action="select-room" data-room="${escapeHtml(r.id)}" class="flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition ${current ? "border-amber-500/60 bg-amber-500/10" : "border-zinc-800 bg-zinc-800/50 hover:border-zinc-700"}">
            <span class="min-w-0">
                <span class="block truncate text-sm font-bold text-white">${escapeHtml(r.clubName || "Stanza")}</span>
                <span class="text-[11px] text-zinc-400">${escapeHtml(role)} · ${r.members.length} ${r.members.length === 1 ? "membro" : "membri"}</span>
            </span>
            ${current ? `<span class="shrink-0 text-xs font-bold text-amber-400">Aperta</span>` : `<span class="shrink-0 text-zinc-500">›</span>`}
        </button>`;
    }).join("");
    $("rooms-superadmin-btn").hidden = !isSuperAdmin();
}

function openRooms() {
    renderRoomsModal();
    openModal("rooms-modal");
}

function switchRoom(roomId) {
    closeModal("rooms-modal");
    closeModal("superadmin-modal");
    if (!state.rooms[roomId]) return;
    selectRoom(roomId);
    route();
    switchTab("calendar");
}

// --- Pannello super admin ---------------------------------------------------

function openSuperAdmin() {
    if (!isSuperAdmin()) return;
    showError("create-room-error", "");
    renderSuperAdmin();
    openModal("superadmin-modal");
    loadNotifyStatus();
}

// Chi ha attivato le notifiche: lo chiede al servizio, che risponde solo con conteggi e scelte.
async function loadNotifyStatus() {
    const uids = state.allUsers.map((u) => u.uid).filter(Boolean).slice(0, 200);
    if (!isSuperAdmin() || !uids.length) return;
    try {
        const res = await api("/admin/notify-status", { body: { uids } });
        state.notifyStatus = res && typeof res.status === "object" ? res.status : {};
    } catch (err) {
        console.warn("Stato delle notifiche non disponibile", err?.code || err);
        state.notifyStatus = { __error: true };
    }
    if (!$("superadmin-modal").hidden) renderSuperAdmin();
}

function notifyBadge(u) {
    const all = state.notifyStatus;
    if (!all) return `<span class="text-zinc-600">🔔 …</span>`;
    if (all.__error) return "";
    const s = all[u];
    if (!s || !(s.devices > 0)) return `<span class="text-zinc-500">🔕 spente</span>`;
    const kinds = [s.film && "film", s.date && "date", s.seen && "visti"].filter(Boolean);
    return `<span class="text-emerald-400">🔔 ${s.devices} ${s.devices === 1 ? "dispositivo" : "dispositivi"}${kinds.length ? ` · ${kinds.join(", ")}` : " · nessuna scelta"}</span>`;
}

function renderSuperAdmin() {
    const rooms = roomList();
    $("sa-rooms-count").textContent = `${rooms.length} ${rooms.length === 1 ? "stanza" : "stanze"}`;
    $("sa-rooms").innerHTML = rooms.length === 0
        ? `<p class="text-[11px] text-zinc-500">Ancora nessuna stanza.</p>`
        : rooms.map((r) => {
            const admins = r.admins || [];
            const chips = r.members.map((m) => `
                <span class="inline-flex items-center gap-1 rounded-lg border border-zinc-700/70 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200">${admins.includes(m) ? "👑 " : ""}${escapeHtml(memberName(m))}</span>`).join("");
            return `
            <div class="space-y-2.5 rounded-2xl border ${r.id === state.roomId ? "border-amber-500/50" : "border-zinc-800"} bg-zinc-950/50 p-3.5">
                <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                        <h5 class="truncate text-sm font-bold text-white">${escapeHtml(r.clubName || "Stanza")}${roomClosed(r) ? ` <span class="ml-1 inline-block rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-zinc-300" title="Nessuno può entrare con i link">🔒 Chiusa</span>` : ""}</h5>
                        <p class="text-[11px] text-zinc-400">${r.members.length} ${r.members.length === 1 ? "membro" : "membri"}${isMemberOf(r) ? " · partecipi anche tu" : ""}</p>
                    </div>
                    <div class="flex shrink-0 gap-1.5">
                        <button type="button" data-action="select-room" data-room="${escapeHtml(r.id)}" class="btn-secondary py-1.5">${r.id === state.roomId ? "Ci sei dentro" : "Entra"}</button>
                        <button type="button" data-action="delete-room" data-room="${escapeHtml(r.id)}" title="Elimina stanza" aria-label="Elimina stanza" class="rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 text-xs text-zinc-400 transition hover:bg-rose-950/80 hover:text-rose-400">🗑</button>
                    </div>
                </div>
                <p class="text-[11px] text-zinc-400"><span class="font-semibold text-zinc-300">Subadmin:</span> ${admins.length ? admins.map((a) => escapeHtml(memberName(a))).join(", ") : "nessuno"}</p>
                <div class="flex flex-wrap gap-1.5">${chips || `<span class="text-[11px] text-zinc-500">Nessun membro</span>`}</div>
            </div>`;
        }).join("");

    const roomsOf = (u) => rooms.filter((r) => r.members.includes(u)).map((r) => r.clubName || "Stanza");
    const users = [...state.allUsers].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    $("sa-users-count").textContent = `${users.length} ${users.length === 1 ? "utente" : "utenti"}`;
    $("sa-users").innerHTML = users.length === 0
        ? `<p class="text-[11px] text-zinc-500">Nessun utente con username.</p>`
        : users.map((u) => {
            const where = roomsOf(u.uid);
            return `
            <div class="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-800/40 px-3 py-2">
                <div class="min-w-0">
                    <div class="truncate text-sm font-semibold text-zinc-100">${escapeHtml(u.name)}${u.uid === uid() ? " (tu)" : ""}</div>
                    <div class="truncate text-[11px] text-zinc-500">${where.length ? escapeHtml(where.join(", ")) : "In nessuna stanza"}</div>
                    <div class="truncate text-[11px]">${notifyBadge(u.uid)}</div>
                </div>
                <div class="flex shrink-0 gap-1.5">
                    <button type="button" data-action="rename-user" data-uid="${escapeHtml(u.uid)}" class="btn-secondary py-1.5">✎ Username</button>
                    ${u.uid === uid() ? "" : `<button type="button" data-action="delete-user" data-uid="${escapeHtml(u.uid)}" title="Elimina account" aria-label="Elimina account" class="rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 text-xs text-zinc-400 transition hover:bg-rose-950/80 hover:text-rose-400">🗑</button>`}
                </div>
            </div>`;
        }).join("");
}

async function createRoom() {
    if (!isSuperAdmin()) return;
    const form = $("form-create-room");
    const clubName = $("create-room-name").value.trim();
    const join = $("create-room-join").checked;
    if (!clubName) {
        showError("create-room-error", "Scrivi il nome della stanza.");
        return;
    }
    showError("create-room-error", "");
    setBusy(form, true, "Creo...");
    try {
        const ref = doc(roomsCol);
        await setDoc(ref, {
            clubName,
            members: join ? [uid()] : [],
            admins: [],
            createdAt: serverTimestamp(),
            createdBy: uid()
        });
        $("create-room-name").value = "";
        state.preferRoomId = ref.id;
        closeModal("superadmin-modal");
        showToast(`Stanza "${clubName}" creata. Ora invita gli altri dall'ingranaggio.`);
        route();
    } catch (err) {
        console.error(err);
        showError("create-room-error", "Creazione non riuscita. Controlla che le regole Firestore siano pubblicate.");
    } finally {
        setBusy(form, false);
    }
}

function requestDeleteRoom(roomId) {
    if (!isSuperAdmin()) return;
    const r = state.rooms[roomId];
    if (!r) return;
    confirmAction(
        "Elimina stanza",
        `Vuoi eliminare "${r.clubName || "Stanza"}"? Spariscono calendario, voti e inviti di questa stanza, per tutti i ${r.members.length} membri. Gli account restano.`,
        "Elimina",
        async () => {
            try {
                const refs = [];
                for (const sub of ["weeks", "ratings", "invites", "profiles"]) {
                    const snap = await getDocs(roomCol(roomId, sub));
                    snap.forEach((d) => refs.push(d.ref));
                }
                for (let i = 0; i < refs.length; i += 400) {
                    const batch = writeBatch(db);
                    refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
                    await batch.commit();
                }
                await deleteDoc(roomDoc(roomId));
                showToast("Stanza eliminata");
            } catch (err) {
                console.error(err);
                showToast("Eliminazione non riuscita.");
            }
        }
    );
}

const WORKER_ERRORS = {
    forbidden: "Solo il super admin può farlo.",
    too_soon: "Hai già mandato un promemoria per questa serata da poco: riprova tra mezz'ora.",
    offline: "Sei offline: riprova quando torna la connessione.",
    disabled: "Il servizio Cloudflare non è configurato.",
    upstream: "Il servizio non ha risposto. Controlla la configurazione su Cloudflare e riprova."
};
const workerError = (err) => WORKER_ERRORS[err?.code] || "Qualcosa è andato storto. Riprova.";

function requestDeleteUser(target) {
    if (!isSuperAdmin() || !target || target === uid()) return;
    const name = memberName(target);
    const inRooms = roomList().filter((r) => r.members.includes(target));
    if (inRooms.length) {
        showToast(`${name} è ancora in "${inRooms[0].clubName || "Stanza"}": prima toglilo dalla stanza (ingranaggio), così i turni si ricalcolano.`);
        return;
    }
    confirmAction(
        "Elimina account",
        `Vuoi eliminare davvero l'account di ${name}? Non potrà più accedere, lo username torna libero e spariscono i suoi consigli salvati. Voti e serate passate restano nello storico come "Ex membro". Non si può annullare. Se si registra di nuovo con la stessa email sarà un account nuovo: per tenerlo fuori chiudi la stanza ai nuovi ingressi.`,
        "Elimina",
        async () => {
            try {
                await api("/admin/delete-user", { body: { uid: target } });
                showToast(`Account di ${name} eliminato`);
            } catch (err) {
                console.error(err);
                showToast(`Eliminazione non riuscita. ${workerError(err)}`);
            }
        }
    );
}

async function remindWeek(weekId, button) {
    if (!isSuperAdmin() || !state.roomId) return;
    const roomId = state.roomId;
    if (button) button.disabled = true;
    try {
        const res = await api("/admin/remind", { body: { roomId, weekId } });
        if (res.reason === "nothing") showToast("Niente da ricordare per questa serata.");
        else if (res.reason === "everyone_answered") showToast("Hanno già risposto tutti alla data proposta.");
        else showToast(res.sent ? `Promemoria mandato (${res.sent} ${res.sent === 1 ? "dispositivo" : "dispositivi"})` : "Promemoria pronto, ma nessuno ha ancora attivato le notifiche.");
    } catch (err) {
        console.error(err);
        showToast(workerError(err));
    } finally {
        if (button) button.disabled = false;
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

if ("serviceWorker" in navigator && !EMULATORS) {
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
    "send-verification": () => sendVerification(),
    "toggle-email-form": () => {
        $("form-email").hidden = !$("form-email").hidden;
        if (!$("form-email").hidden) $("email-new").focus();
    },
    "logout": () => logout(),
    "switch-tab": (el) => switchTab(el.dataset.tab),
    "close-modal": (el) => closeModal(el.closest(".modal").id),
    "open-profile": () => switchTab("io"),
    "open-settings": () => openSettings(),
    "open-rooms": () => openRooms(),
    "select-room": (el) => switchRoom(el.dataset.room),
    "open-superadmin": () => {
        closeModal("rooms-modal");
        openSuperAdmin();
    },
    "delete-room": (el) => requestDeleteRoom(el.dataset.room),
    "rename-user": (el) => openRename(el.dataset.uid),
    "delete-user": (el) => requestDeleteUser(el.dataset.uid),
    "remind-week": (el) => remindWeek(el.dataset.week, el),
    "member-block": (el) => blockDraftUser("member-block", el.dataset.uid),
    "member-unblock": (el) => blockDraftUser("member-unblock", el.dataset.uid),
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
    "clear-event-date": () => {
        $("edit-week-date").value = "";
        $("edit-week-time").value = "";
    },
    "add-calendar": (el) => openCalendarChooser(el.dataset.week),
    "download-ics": (el) => {
        const week = state.weeks.find((w) => w.id === el.dataset.week);
        if (week) downloadIcs(week);
        closeModal("calendar-modal");
    },
    "append-weeks": (el) => appendWeeks(parseInt(el.dataset.count || $("generate-weeks-count").value, 10) || 1),
    "jump-to-vote": (el) => {
        state.selectedVoteWeekId = el.dataset.week;
        state.voteView = null;
        renderVoting();
        switchTab("voting");
    },
    "vote-view": (el) => {
        state.voteView = el.dataset.view === "archive" ? "archive" : "open";
        state.selectedVoteWeekId = null;
        renderVoting();
    },
    "vote-pick": (el) => {
        state.voteView = "archive";
        state.selectedVoteWeekId = el.dataset.week;
        renderVoting();
    },
    "vote-back": () => {
        state.voteView = "archive";
        state.selectedVoteWeekId = null;
        renderVoting();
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
    "clear-future-weeks": () => clearFutureWeeks(),
    "add-past-week": () => addPastWeek(),
    ...tmdbActions,
    ...consigliamiActions,
    ...notificheActions,
    ...serateActions,
    ...listaActions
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

// Scelta la data, se l'ora è vuota propongo le 21:00.
$("settings-joins-closed").addEventListener("change", (e) => toggleJoinsClosed(e.target.checked));
$("share-seen").addEventListener("change", (e) => saveShareSeen(e.target.checked));
$("edit-week-date").addEventListener("change", (e) => {
    if (e.target.value && !$("edit-week-time").value) $("edit-week-time").value = "21:00";
});

const usernameWatchers = {
    register: watchUsernameInput("register-name", "register-name-hint", () => null),
    gate: watchUsernameInput("username-input", "username-hint"),
    profile: watchUsernameInput("profile-name", "profile-name-hint"),
    rename: watchUsernameInput("rename-input", "rename-hint", () => renameTarget)
};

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
    const name = normalizeName($("register-name").value);
    const email = $("register-email").value.trim();
    const password = $("register-password").value;
    if (!name || !email || !password) {
        showError("register-error", "Compila username, email e password.");
        return;
    }
    const problem = usernameProblem(name);
    if (problem) {
        showError("register-error", problem);
        return;
    }
    if (password.length < 6) {
        showError("register-error", "La password deve avere almeno 6 caratteri.");
        return;
    }
    showError("register-error", "");
    setBusy(form, true, "Creo l'account...");
    try {
        const taken = await getDoc(doc(usernamesCol, nameKey(name)));
        if (taken.exists()) {
            showError("register-error", "Questo username è già in uso: scegline un altro.");
            return;
        }
        setPendingName(name);
        await createUserWithEmailAndPassword(auth, email, password);
        $("register-password").value = "";
    } catch (err) {
        setPendingName("");
        showError("register-error", authErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
});

$("form-username").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(form, true, "Salvo...");
    showError("gate-error", "");
    try {
        await claimUsername($("username-input").value);
        state.gateMessage = "";
        setPendingName("");
    } catch (err) {
        showError("gate-error", claimErrorMessage(err));
    } finally {
        setBusy(form, false);
    }
});

$("form-week").addEventListener("submit", (e) => {
    e.preventDefault();
    saveWeek();
});

$("form-profile").addEventListener("submit", (e) => {
    e.preventDefault();
    saveProfile();
});

$("form-email").addEventListener("submit", (e) => {
    e.preventDefault();
    changeEmail();
});

$("form-rename").addEventListener("submit", (e) => {
    e.preventDefault();
    saveRename();
});

$("form-settings").addEventListener("submit", (e) => {
    e.preventDefault();
    saveSettings();
});

$("form-create-room").addEventListener("submit", (e) => {
    e.preventDefault();
    createRoom();
});

// Avvio
initTmdb({
    getToken: (forceRefresh) => auth.currentUser ? auth.currentUser.getIdToken(forceRefresh) : Promise.resolve(null),
    getWeek: (weekId) => state.weeks.find((w) => w.id === weekId) || null,
    getRoomId: () => state.roomId || "",
    // Il club ha già visto questo film in un'altra serata (già segnata come vista o già passata)?
    clubSeen: (tmdbId, exceptWeekId) => {
        const today = toYmd(new Date());
        const w = sortedWeeks().find((x) => x.tmdbId === tmdbId && x.id !== exceptWeekId
            && (x.status === "visto" || (x.eventDate && x.eventDate < today)));
        return w ? `sett. ${weekNumber(w.id)}${w.eventDate ? ` (${eventLabel(w).toLowerCase()})` : ""}` : "";
    },
    openModal,
    closeModal
});
initSerate({
    db,
    getState: () => (room() && state.user && state.loaded.weeks
        ? {
            roomId: state.roomId,
            uid: uid(),
            weeks: state.weeks,
            members: room().members || [],
            manager: canManage(),
            member: isMember(),
            currentMonday: currentMonday(),
            today: toYmd(new Date())
        }
        : null),
    memberName: (u) => memberName(u),
    eventLabel: (w) => eventLabel(w),
    selectRoom: (roomId) => selectRoom(roomId),
    isMemberOfRoom: (roomId) => isMemberOf(state.rooms[roomId]),
    openModal,
    closeModal,
    isAnyModalOpen: () => [...document.querySelectorAll(".modal")].some((m) => !m.hidden),
    showToast: (text) => showToast(text),
    render: () => renderAppSoon()
});
initNotifiche({
    app: firebaseApp,
    db,
    getUid: () => uid(),
    showToast: (text) => showToast(text)
});
initLista({
    db,
    getUid: () => uid(),
    getWeeks: () => (room() ? state.weeks : []),
    isActive: () => state.activeTab === "io",
    showToast: (text) => showToast(text),
    openModal,
    closeModal
});
initConsigliami({
    getState: () => (room() && state.user
        ? { roomId: state.roomId, uid: uid(), weeks: state.weeks, currentMonday: currentMonday(), saved: state.savedSuggestions }
        : null),
    saveSuggestions,
    removeSuggestion
});
captureInviteFromUrl();
switchTab("calendar");
