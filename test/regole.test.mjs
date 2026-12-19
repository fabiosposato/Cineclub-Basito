// Test delle regole Firestore sui campi TMDB delle settimane e sui consigli salvati, con l'emulatore di Firestore.
// Nessuna dipendenza npm: parla con l'emulatore via REST.
//
// Si lancia dalla cartella del progetto (servono firebase-tools e Java):
//   firebase emulators:exec --only firestore "node --test test/regole.test.mjs"
// Senza emulatore i test vengono saltati.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || "cineclub-basito";
const BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const skip = !HOST && "manca l'emulatore (FIRESTORE_EMULATOR_HOST)";

// --- Valori in formato REST di Firestore ---------------------------------------

const TS = { __timestamp: true };   // segnaposto per un timestamp

function toValue(v) {
    if (v === TS) return { timestampValue: new Date().toISOString() };
    if (v && v.__future) return { timestampValue: new Date(Date.now() + 7 * 86400000).toISOString() };
    if (v === null) return { nullValue: null };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
    if (typeof v === "string") return { stringValue: v };
    if (typeof v === "boolean") return { booleanValue: v };
    if (Number.isInteger(v)) return { integerValue: String(v) };
    if (typeof v === "number") return { doubleValue: v };
    throw new Error(`valore non gestito: ${v}`);
}
const toFields = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toValue(v)]));

// Token non firmato: l'emulatore lo accetta (in produzione no).
function tokenFor(uid) {
    const now = Math.floor(Date.now() / 1000);
    const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    return `${part({ alg: "none", typ: "JWT" })}.${part({
        iss: `https://securetoken.google.com/${PROJECT}`,
        aud: PROJECT,
        sub: uid,
        user_id: uid,
        iat: now,
        exp: now + 3600,
        auth_time: now,
        firebase: { sign_in_provider: "password", identities: {} }
    })}.`;
}

// "owner" scavalca le regole: serve solo a preparare i dati.
async function seed(path, data) {
    const res = await fetch(`${BASE}/${path}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
        body: JSON.stringify({ fields: toFields(data) })
    });
    assert.equal(res.status, 200, `seed ${path}: ${await res.text()}`);
}

// Aggiorna solo i campi passati, come updateDoc dell'app. Restituisce lo stato HTTP.
async function update(uid, path, data) {
    const mask = Object.keys(data).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
    const res = await fetch(`${BASE}/${path}?${mask}&currentDocument.exists=true`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(uid)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: toFields(data) })
    });
    await res.text();
    return res.status;
}

async function create(uid, collectionPath, id, data) {
    const res = await fetch(`${BASE}/${collectionPath}?documentId=${id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenFor(uid)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: toFields(data) })
    });
    await res.text();
    return res.status;
}

const OK = 200;
const DENIED = 403;
const MEMBER = "membro1";
const ADMIN = "subadmin1";
const OUTSIDER = "estraneo";

const VALID = {
    movieTitle: "Dune",
    tmdbId: 438631,
    posterPath: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
    releaseYear: 2021,
    genres: ["Fantascienza", "Avventura"]
};

before(async () => {
    if (skip) return;
    const res = await fetch(`http://${HOST}/`);
    assert.ok(res.ok, "emulatore non raggiungibile");
});

beforeEach(async () => {
    if (skip) return;
    await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
    await seed("rooms/r1", { clubName: "Amici", members: [MEMBER, ADMIN], admins: [ADMIN] });
    // Settimana vecchia: niente campi TMDB, come quelle già in calendario.
    await seed("rooms/r1/weeks/vecchia", {
        startDate: "2026-11-30", proposerUid: MEMBER, movieTitle: "Heat", eventDate: "", eventTime: "",
        notes: "", status: "visto"
    });
    await seed("rooms/r1/weeks/nuova", {
        startDate: "2026-12-14", proposerUid: MEMBER, movieTitle: "", eventDate: "", eventTime: "",
        notes: "", status: "da_proporre"
    });
});

const W = "rooms/r1/weeks/nuova";

test("un membro salva film e dati TMDB validi", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, status: "in_programma" }), OK);
});

test("un membro torna a un titolo libero (campi svuotati)", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID }), OK);
    assert.equal(await update(MEMBER, W, { movieTitle: "Film di Marco", tmdbId: null, posterPath: "", releaseYear: null, genres: [] }), OK);
});

test("posterPath con un indirizzo https: negato", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, posterPath: "https://evil.example/x.jpg" }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, posterPath: "/../../x.jpg" }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, posterPath: "/abc.gif" }), DENIED);
});

test("tmdbId testuale, zero o negativo: negato", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, tmdbId: "438631" }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, tmdbId: -5 }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, tmdbId: 0 }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, tmdbId: 1.5 }), DENIED);
});

test("releaseYear fuori intervallo o non intero: negato", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, releaseYear: 1700 }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, releaseYear: 2200 }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, releaseYear: "2021" }), DENIED);
});

test("generi: massimo 5, solo stringhe da 1 a 30 caratteri", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, genres: ["A", "B", "C", "D", "E"] }), OK);
    assert.equal(await update(MEMBER, W, { ...VALID, genres: ["A", "B", "C", "D", "E", "F"] }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, genres: ["Dramma", 7] }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, genres: ["x".repeat(31)] }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, genres: [""] }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, genres: "Dramma" }), DENIED);
});

test("un membro non aggiunge campi non previsti", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { ...VALID, posterUrl: "https://x.example/a.jpg" }), DENIED);
    assert.equal(await update(MEMBER, W, { ...VALID, proposerUid: MEMBER }), OK, "proposerUid uguale: non cambia");
    assert.equal(await update(MEMBER, W, { ...VALID, proposerUid: ADMIN }), DENIED, "il turno lo cambia chi gestisce");
});

test("le settimane vecchie senza campi TMDB restano modificabili", { skip }, async () => {
    const OLD = "rooms/r1/weeks/vecchia";
    assert.equal(await update(MEMBER, OLD, { notes: "Da Fabio" }), OK);
    assert.equal(await update(MEMBER, OLD, { movieTitle: "Heat - La sfida" }), OK);
    assert.equal(await update(ADMIN, OLD, { notes: "Da Marco" }), OK);
});

test("chi non è membro della stanza non scrive", { skip }, async () => {
    assert.equal(await update(OUTSIDER, W, { ...VALID }), DENIED);
});

test("chi gestisce: dati validi sì, indirizzo come copertina no", { skip }, async () => {
    assert.equal(await update(ADMIN, W, { ...VALID }), OK);
    assert.equal(await update(ADMIN, W, { ...VALID, posterPath: "https://evil.example/x.jpg" }), DENIED);
});

test("le settimane create come oggi (senza campi TMDB) passano ancora", { skip }, async () => {
    assert.equal(await create(ADMIN, "rooms/r1/weeks", "aggiunta", {
        startDate: "2026-12-21", proposerUid: MEMBER, movieTitle: "", eventDate: "", eventTime: "",
        notes: "", status: "da_proporre"
    }), OK);
});

// --- Consigli salvati: users/{uid}/savedSuggestions/{tmdbId} ------------------------

async function write(uid, path, data) {
    const res = await fetch(`${BASE}/${path}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(uid)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: toFields(data) })
    });
    await res.text();
    return res.status;
}

async function readDoc(uid, path) {
    const res = await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${tokenFor(uid)}` } });
    await res.text();
    return res.status;
}

async function removeDoc(uid, path) {
    const res = await fetch(`${BASE}/${path}`, { method: "DELETE", headers: { Authorization: `Bearer ${tokenFor(uid)}` } });
    await res.text();
    return res.status;
}

const SAVED = {
    tmdbId: 949, title: "Heat - La sfida", year: 1995, posterPath: "/heatposter1.jpg",
    genres: ["Crime", "Thriller"], why: "Crime, voto 7,9", query: "un thriller anni novanta", savedAt: TS
};
const SP = `users/${MEMBER}/savedSuggestions/949`;

test("consigli salvati: il proprietario salva, legge e toglie", { skip }, async () => {
    assert.equal(await write(MEMBER, SP, SAVED), OK);
    assert.equal(await readDoc(MEMBER, SP), OK);
    assert.equal(await removeDoc(MEMBER, SP), OK);
});

test("consigli salvati: nessun altro li legge, scrive o toglie", { skip }, async () => {
    assert.equal(await write(MEMBER, SP, SAVED), OK);
    assert.equal(await readDoc(ADMIN, SP), DENIED);
    assert.equal(await write(ADMIN, SP, SAVED), DENIED);
    assert.equal(await removeDoc(ADMIN, SP), DENIED);
});

test("consigli salvati: dati non validi negati", { skip }, async () => {
    assert.equal(await write(MEMBER, `users/${MEMBER}/savedSuggestions/123`, SAVED), DENIED, "id diverso da tmdbId");
    assert.equal(await write(MEMBER, SP, { ...SAVED, posterPath: "https://evil.example/x.jpg" }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, genres: ["A", "B", "C", "D", "E", "F"] }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, query: "x".repeat(401) }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, altro: "campo" }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, year: 1700 }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, savedAt: "ieri" }), DENIED);
    assert.equal(await write(MEMBER, SP, { ...SAVED, year: null, posterPath: "" }), OK, "anno e copertina possono mancare");
});

// --- Notifiche: users/{uid}/notifications/settings ------------------------------------

const NP = `users/${MEMBER}/notifications/settings`;
const NOTIFY_OK = { film: true, date: true, seen: false, tokens: ["t".repeat(150)], updatedAt: TS };

test("notifiche: il proprietario salva e legge le sue scelte", { skip }, async () => {
    assert.equal(await write(MEMBER, NP, NOTIFY_OK), OK);
    assert.equal(await readDoc(MEMBER, NP), OK);
    assert.equal(await write(MEMBER, NP, { ...NOTIFY_OK, tokens: [] }), OK);
});

test("notifiche: nessun altro le legge o le scrive", { skip }, async () => {
    assert.equal(await write(MEMBER, NP, NOTIFY_OK), OK);
    assert.equal(await readDoc(ADMIN, NP), DENIED);
    assert.equal(await write(ADMIN, NP, NOTIFY_OK), DENIED);
});

test("notifiche: dati non validi negati", { skip }, async () => {
    assert.equal(await write(MEMBER, `users/${MEMBER}/notifications/altro`, NOTIFY_OK), DENIED, "solo il documento settings");
    assert.equal(await write(MEMBER, NP, { ...NOTIFY_OK, film: "sì" }), DENIED);
    assert.equal(await write(MEMBER, NP, { ...NOTIFY_OK, tokens: Array.from({ length: 11 }, (_, i) => `token-numero-${i}-abcdefghij`) }), DENIED);
    assert.equal(await write(MEMBER, NP, { ...NOTIFY_OK, tokens: ["corto"] }), DENIED);
    assert.equal(await write(MEMBER, NP, { ...NOTIFY_OK, extra: true }), DENIED);
});

// --- Date da confermare e risposte -----------------------------------------------------

test("date: un membro propone, non conferma", { skip }, async () => {
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-17", eventTime: "21:00", dateStatus: "proposta", confirmedBy: "" }), OK);
    assert.equal(await update(MEMBER, W, { dateStatus: "confermata" }), DENIED);
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-18", dateStatus: "confermata" }), DENIED);
    assert.equal(await update(MEMBER, W, { confirmedBy: MEMBER }), DENIED);
    assert.equal(await update(MEMBER, W, { dateStatus: "chissà" }), DENIED);
});

test("date: chi gestisce conferma", { skip }, async () => {
    assert.equal(await update(ADMIN, W, { eventDate: "2026-12-17", dateStatus: "confermata", confirmedBy: ADMIN }), OK);
});

test("date: un membro sposta una data confermata e torna proposta", { skip }, async () => {
    assert.equal(await update(ADMIN, W, { eventDate: "2026-12-17", dateStatus: "confermata", confirmedBy: ADMIN }), OK);
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-18" }), DENIED, "non può tenerla confermata");
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-18", dateStatus: "proposta", confirmedBy: "" }), OK);
    assert.equal(await update(MEMBER, W, { notes: "porto io la pizza" }), OK, "le note si cambiano senza toccare la data");
});

const R = `${W}/rsvp/${MEMBER}`;
const RSVP_OK = { answer: "si", date: "2026-12-17", time: "21:00", updatedAt: TS };

test("risposte: ognuno risponde per sé, i membri le leggono", { skip }, async () => {
    assert.equal(await write(MEMBER, R, RSVP_OK), OK);
    assert.equal(await readDoc(ADMIN, R), OK);
    assert.equal(await write(ADMIN, R, RSVP_OK), DENIED, "nemmeno chi gestisce risponde per un altro");
    assert.equal(await write(OUTSIDER, `${W}/rsvp/${OUTSIDER}`, RSVP_OK), DENIED);
    assert.equal(await readDoc(OUTSIDER, R), DENIED);
});

test("risposte: dati non validi negati", { skip }, async () => {
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "boh" }), DENIED);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, date: "domani" }), DENIED);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, time: "9" }), DENIED);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, extra: 1 }), DENIED);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, time: "" }), OK, "ora facoltativa");
});

// --- Stanza chiusa e utenti bloccati -----------------------------------------------

const FUTURE = { __future: true };
const NEWCOMER = "nuovo1";

// Ingresso con invito come fa l'app: profilo con il codice e se stessi in fondo ai membri, insieme.
async function joinRoom(uid, code = "invito1") {
    const res = await fetch(`${BASE}:commit`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenFor(uid)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            writes: [
                { update: { name: `${BASE.split("/v1/")[1]}/rooms/r1/profiles/${uid}`, fields: toFields({ inviteCode: code, joinedAt: TS }) } },
                {
                    transform: {
                        document: `${BASE.split("/v1/")[1]}/rooms/r1`,
                        fieldTransforms: [{ fieldPath: "members", appendMissingElements: { values: [toValue(uid)] } }]
                    }
                }
            ]
        })
    });
    await res.text();
    return res.status;
}

async function seedInvite() {
    await seed("rooms/r1/invites/invito1", { createdBy: ADMIN, createdAt: TS, expiresAt: FUTURE, revoked: false, roomName: "Amici" });
}

test("ingresso: con un invito valido si entra (come prima)", { skip }, async () => {
    await seedInvite();
    assert.equal(await joinRoom(NEWCOMER), OK);
});

test("ingresso: stanza chiusa -> negato anche con un invito valido", { skip }, async () => {
    await seedInvite();
    await seed("rooms/r1", { clubName: "Amici", members: [MEMBER, ADMIN], admins: [ADMIN], joinsClosed: true });
    assert.equal(await joinRoom(NEWCOMER), DENIED);
});

test("ingresso: utente bloccato -> negato, gli altri entrano", { skip }, async () => {
    await seedInvite();
    await seed("rooms/r1", { clubName: "Amici", members: [MEMBER, ADMIN], admins: [ADMIN], blocked: [NEWCOMER] });
    assert.equal(await joinRoom(NEWCOMER), DENIED);
    assert.equal(await joinRoom("altro1"), OK);
});

test("chiusura e blocchi: il subadmin sì, il membro no", { skip }, async () => {
    assert.equal(await update(ADMIN, "rooms/r1", { joinsClosed: true, blocked: [NEWCOMER] }), OK);
    assert.equal(await update(MEMBER, "rooms/r1", { joinsClosed: false }), DENIED);
    assert.equal(await update(ADMIN, "rooms/r1", { joinsClosed: "si" }), DENIED);
});

test("stanza chiusa: niente nuovi inviti", { skip }, async () => {
    await seed("rooms/r1", { clubName: "Amici", members: [MEMBER, ADMIN], admins: [ADMIN], joinsClosed: true });
    assert.equal(await create(ADMIN, "rooms/r1/invites", "nuovo", { createdBy: ADMIN, createdAt: TS, expiresAt: FUTURE, revoked: false, roomName: "Amici" }), DENIED);
});

// --- La mia lista ------------------------------------------------------------------

const listItem = (extra = {}) => ({ tmdbId: 603, title: "Matrix", year: 1999, posterPath: "/matrixabcde.jpg", addedAt: TS, seen: false, seenAt: null, seenBy: "", manual: false, ...extra });

test("lista: il proprietario aggiunge film TMDB e titoli liberi", { skip }, async () => {
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "603", listItem()), OK);
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "t_il-sorpasso", listItem({ tmdbId: null, title: "Il sorpasso", posterPath: "", year: null })), OK);
});

test("lista: niente liste altrui, id coerente, titoli liberi senza copertina", { skip }, async () => {
    assert.equal(await create(ADMIN, `users/${MEMBER}/watchlist`, "603", listItem()), DENIED, "lista di un altro");
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "604", listItem()), DENIED, "id diverso dal film");
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "t_x", listItem({ tmdbId: null, posterPath: "/matrixabcde.jpg" })), DENIED, "titolo libero con copertina");
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "T_X", listItem({ tmdbId: null, posterPath: "" })), DENIED, "chiave non valida");
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "603", listItem({ seenBy: "altro" })), DENIED, "seenBy non valido");
    assert.equal(await create(MEMBER, `users/${MEMBER}/watchlist`, "603", listItem({ extra: 1 })), DENIED, "campi in più");
});

test("lista: segnare visto e leggere solo la propria", { skip }, async () => {
    await seed(`users/${MEMBER}/watchlist/603`, listItem());
    assert.equal(await update(MEMBER, `users/${MEMBER}/watchlist/603`, { seen: true, seenAt: TS, seenBy: "club" }), OK);
    assert.equal(await readDoc(ADMIN, `users/${MEMBER}/watchlist/603`), DENIED);
});

// --- Motivo del voto, data alternativa, "già visto" -----------------------------------

test("risposte: motivo 'visto' o 'data' ammesso, altri valori negati", { skip }, async () => {
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "no", reason: "visto" }), OK);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "forse", reason: "data" }), OK);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "no", reason: "" }), OK, "motivo tolto");
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "no", reason: "noia" }), DENIED);
    assert.equal(await write(MEMBER, R, { ...RSVP_OK, answer: "no", reason: 5 }), DENIED);
});

const AR = `${W}/altRsvp/${MEMBER}`;
const ALT_OK = { answer: "si", date: "2026-12-20", time: "20:30", updatedAt: TS };

test("altRsvp: ognuno risponde per sé, i membri leggono", { skip }, async () => {
    assert.equal(await write(MEMBER, AR, ALT_OK), OK);
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, answer: "no" }), OK, "cambia idea");
    assert.equal(await readDoc(ADMIN, AR), OK);
    assert.equal(await write(ADMIN, AR, ALT_OK), DENIED, "non per un altro");
    assert.equal(await write(OUTSIDER, `${W}/altRsvp/${OUTSIDER}`, ALT_OK), DENIED);
    assert.equal(await readDoc(OUTSIDER, AR), DENIED);
});

test("altRsvp: dati non validi negati", { skip }, async () => {
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, answer: "forse" }), DENIED, "solo si o no");
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, date: "domani" }), DENIED);
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, time: "9" }), DENIED);
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, updatedAt: "ora" }), DENIED);
    assert.equal(await write(MEMBER, AR, { ...ALT_OK, extra: 1 }), DENIED);
});

test("altRsvp: ognuno cancella la sua, chi gestisce anche", { skip }, async () => {
    await seed(AR, { answer: "si", date: "2026-12-20", time: "20:30", updatedAt: TS });
    const del = (uid) => fetch(`${BASE}/${AR}`, { method: "DELETE", headers: { Authorization: `Bearer ${tokenFor(uid)}` } }).then(async (r) => { await r.text(); return r.status; });
    assert.equal(await del(OUTSIDER), DENIED);
    assert.equal(await del(ADMIN), OK);
    await seed(AR, { answer: "si", date: "2026-12-20", time: "20:30", updatedAt: TS });
    assert.equal(await del(MEMBER), OK);
});

const ALT = { altDate: "2026-12-20", altTime: "20:30" };

test("data alternativa: un membro propone a proprio nome", { skip }, async () => {
    await seed(W, { startDate: "2026-12-14", proposerUid: ADMIN, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN });
    assert.equal(await update(MEMBER, W, { ...ALT, altBy: MEMBER }), OK);
});

test("data alternativa: niente proposte a nome di altri, né formati strani", { skip }, async () => {
    await seed(W, { startDate: "2026-12-14", proposerUid: ADMIN, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN });
    assert.equal(await update(MEMBER, W, { ...ALT, altBy: ADMIN }), DENIED, "a nome di un altro");
    assert.equal(await update(MEMBER, W, { altDate: "domani", altTime: "20:30", altBy: MEMBER }), DENIED);
    assert.equal(await update(MEMBER, W, { altDate: "2026-12-20", altTime: "8", altBy: MEMBER }), DENIED);
    assert.equal(await update(OUTSIDER, W, { ...ALT, altBy: OUTSIDER }), DENIED, "estraneo");
});

test("data alternativa: non si sovrascrive né si ritira quella di un altro", { skip }, async () => {
    await seed(W, { startDate: "2026-12-14", proposerUid: ADMIN, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN, ...ALT, altBy: ADMIN });
    assert.equal(await update(MEMBER, W, { altDate: "2026-12-22", altTime: "19:00", altBy: MEMBER }), DENIED, "dirottare");
    assert.equal(await update(MEMBER, W, { altDate: "", altTime: "", altBy: "" }), DENIED, "ritirare quella altrui");
    assert.equal(await update(ADMIN, W, { altDate: "", altTime: "", altBy: "" }), OK, "chi propone ritira");
});

test("data alternativa: cambiando la data della serata la proposta si azzera", { skip }, async () => {
    await seed(W, { startDate: "2026-12-14", proposerUid: MEMBER, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN, ...ALT, altBy: ADMIN });
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-19", dateStatus: "proposta", confirmedBy: "", altDate: "", altTime: "", altBy: "" }), OK);
});

test("data alternativa: chi gestisce decide e svuota", { skip }, async () => {
    await seed(W, { startDate: "2026-12-14", proposerUid: MEMBER, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN, ...ALT, altBy: MEMBER });
    assert.equal(await update(ADMIN, W, { eventDate: "2026-12-20", eventTime: "20:30", altDate: "", altTime: "", altBy: "" }), OK);
});

// "già visto": il consenso è nel profilo, solo booleano. L'username va scritto insieme (come fa l'app).
async function saveProfile(uid, name, extra, withName = true) {
    const doc = `${BASE.split("/v1/")[1]}`;
    const res = await fetch(`${BASE}:commit`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenFor(uid)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            writes: [
                ...(withName ? [{ update: { name: `${doc}/usernames/${name.toLowerCase()}`, fields: toFields({ uid }) } }] : []),
                { update: { name: `${doc}/users/${uid}`, fields: toFields({ name, nameKey: name.toLowerCase(), updatedAt: TS, ...extra }) } }
            ]
        })
    });
    await res.text();
    return res.status;
}

test("profilo: shareSeen solo booleano", { skip }, async () => {
    assert.equal(await saveProfile(MEMBER, "Marco", { shareSeen: true }), OK);
    assert.equal(await saveProfile(MEMBER, "Marco", { shareSeen: false }, false), OK);
    assert.equal(await saveProfile(MEMBER, "Marco", { shareSeen: "si" }, false), DENIED);
    assert.equal(await saveProfile(MEMBER, "Marco", { shareSeen: true, extra: 1 }, false), DENIED);
});

// --- Chi può modificare una serata -----------------------------------------------------

const ALTRO = "membro2";

async function seedAltroMembro() {
    await seed("rooms/r1", { clubName: "Amici", members: [MEMBER, ADMIN, ALTRO], admins: [ADMIN] });
    await seed(W, { startDate: "2026-12-14", proposerUid: MEMBER, movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", notes: "", status: "in_programma", dateStatus: "confermata", confirmedBy: ADMIN });
}

test("modifica serata: un altro membro non cambia film, data, ora o note", { skip }, async () => {
    await seedAltroMembro();
    assert.equal(await update(ALTRO, W, { eventDate: "2026-12-19", dateStatus: "proposta", confirmedBy: "" }), DENIED, "data");
    assert.equal(await update(ALTRO, W, { eventTime: "22:00", dateStatus: "proposta", confirmedBy: "" }), DENIED, "ora");
    assert.equal(await update(ALTRO, W, { ...VALID }), DENIED, "film");
    assert.equal(await update(ALTRO, W, { notes: "scherzo" }), DENIED, "note");
    assert.equal(await update(ALTRO, W, { altDate: "", altTime: "", altBy: "", eventDate: "2026-12-19", dateStatus: "proposta", confirmedBy: "" }), DENIED, "data mascherata da altro");
});

test("modifica serata: chi ha proposto il film, admin e super admin sì", { skip }, async () => {
    await seedAltroMembro();
    assert.equal(await update(MEMBER, W, { eventDate: "2026-12-19", dateStatus: "proposta", confirmedBy: "" }), OK, "chi ha proposto");
    assert.equal(await update(ADMIN, W, { eventDate: "2026-12-20", eventTime: "20:00", dateStatus: "confermata", confirmedBy: ADMIN }), OK, "admin");
});

test("modifica serata: un altro membro può aprire i voti e proporre una data alternativa", { skip }, async () => {
    await seedAltroMembro();
    assert.equal(await update(ALTRO, W, { altDate: "2026-12-22", altTime: "20:00", altBy: ALTRO, updatedAt: TS, updatedBy: ALTRO }), OK, "alternativa");
    assert.equal(await update(ALTRO, W, { status: "visto", updatedAt: TS, updatedBy: ALTRO }), OK, "apri i voti");
});

test("modifica serata: un altro membro non usa 'stato' per altro che 'visto'", { skip }, async () => {
    await seedAltroMembro();
    assert.equal(await update(ALTRO, W, { status: "da_proporre", updatedAt: TS, updatedBy: ALTRO }), DENIED);
    assert.equal(await update(ALTRO, W, { status: "visto", notes: "x", updatedAt: TS, updatedBy: ALTRO }), DENIED, "stato più altro");
});
