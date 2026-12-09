// Test del Worker: node --test worker/test/
// Nessuna dipendenza: fetch, cache e chiavi Google sono simulati, la crittografia è WebCrypto vera.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const PROJECT = "cineclub-basito";
const ORIGIN = "https://fabiosposato.github.io";
const TMDB_TOKEN = "tmdb-token-segreto-di-prova";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const env = {
    TMDB_READ_TOKEN: TMDB_TOKEN,
    FIREBASE_PROJECT_ID: PROJECT,
    ALLOWED_ORIGINS: `${ORIGIN}, http://localhost:8000`
};

// --- Chiavi e token -----------------------------------------------------------

const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const b64urlJson = (obj) => b64url(enc.encode(JSON.stringify(obj)));

async function makeKey(kid) {
    const pair = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign", "verify"]
    );
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    return { kid, privateKey: pair.privateKey, jwk: { kty: "RSA", n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" } };
}

const goodKey = await makeKey("kid-buona");
const otherKey = await makeKey("kid-sconosciuta");

function claims(overrides = {}) {
    const now = Math.floor(Date.now() / 1000);
    return {
        iss: `https://securetoken.google.com/${PROJECT}`,
        aud: PROJECT,
        auth_time: now - 100,
        iat: now - 10,
        exp: now + 3600,
        sub: "utente-123",
        user_id: "utente-123",
        ...overrides
    };
}

async function signToken(payload = claims(), key = goodKey, header = {}) {
    const h = b64urlJson({ alg: "RS256", kid: key.kid, typ: "JWT", ...header });
    const p = b64urlJson(payload);
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, enc.encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
}

// --- fetch e cache simulati -----------------------------------------------------

let calls = [];
let tmdbRoutes = {};
let jwksFetches = 0;

function jsonResponse(body, status = 200, headers = {}) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, headers: init.headers || {} });
    if (url === GOOGLE_JWKS_URL) {
        jwksFetches++;
        return jsonResponse({ keys: [goodKey.jwk] }, 200, { "Cache-Control": "public, max-age=19000" });
    }
    const u = new URL(url);
    if (u.hostname === "api.themoviedb.org") {
        const route = tmdbRoutes[`${u.pathname}?language=${u.searchParams.get("language")}`] || tmdbRoutes[u.pathname];
        if (typeof route === "function") return route(u);
        if (route) return jsonResponse(route);
        return jsonResponse({ status_message: "not found" }, 404);
    }
    throw new Error(`Richiesta di rete inattesa: ${url}`);
};

const cacheStore = new Map();
globalThis.caches = {
    default: {
        async match(req) {
            const hit = cacheStore.get(typeof req === "string" ? req : req.url);
            return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
            cacheStore.set(typeof req === "string" ? req : req.url, res.clone());
        }
    }
};

// Modulo nuovo a ogni test: la cache delle chiavi Google riparte da zero.
let worker;
let importCount = 0;
beforeEach(async () => {
    calls = [];
    jwksFetches = 0;
    cacheStore.clear();
    tmdbRoutes = {};
    worker = (await import(`../index.js?test=${++importCount}`)).default;
});

const ctx = { waitUntil: () => {} };

async function call(path, { token, origin = ORIGIN, method = "GET" } = {}) {
    const headers = {};
    if (origin) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await worker.fetch(new Request(`https://cineclub.esempio.workers.dev${path}`, { method, headers }), env, ctx);
    const text = await res.text();
    return { res, status: res.status, body: text ? JSON.parse(text) : null, text };
}

const tmdbCalls = () => calls.filter((c) => c.url.startsWith("https://api.themoviedb.org/"));

// --- CORS ---------------------------------------------------------------------

test("OPTIONS da un'origine ammessa: 204 con le intestazioni CORS", async () => {
    const { status, res } = await call("/search", { method: "OPTIONS" });
    assert.equal(status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), ORIGIN);
    assert.match(res.headers.get("Access-Control-Allow-Headers"), /Authorization/);
    assert.equal(res.headers.get("Vary"), "Origin");
});

test("localhost:8000 è ammesso, una barra finale nella configurazione non conta", async () => {
    const { res } = await call("/", { origin: "http://localhost:8000" });
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:8000");
});

test("un'altra origine riceve 403 senza intestazioni CORS", async () => {
    const { status, body, res } = await call("/search?q=dune", { origin: "https://sito-cattivo.example", token: await signToken() });
    assert.equal(status, 403);
    assert.equal(body.error, "forbidden_origin");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
    assert.equal(tmdbCalls().length, 0);
});

test("GET / risponde senza token (prova dal browser)", async () => {
    const { status, body } = await call("/", { origin: null });
    assert.equal(status, 200);
    assert.deepEqual(body, { ok: true, service: "cineclub" });
});

test("percorso sconosciuto: 404, metodo sbagliato: 405", async () => {
    assert.equal((await call("/boh", { token: await signToken() })).status, 404);
    assert.equal((await call("/search?q=dune", { method: "POST", token: await signToken() })).status, 405);
});

// --- Token ------------------------------------------------------------------------

test("senza token: 401 unauthorized", async () => {
    const { status, body } = await call("/search?q=dune");
    assert.equal(status, 401);
    assert.equal(body.error, "unauthorized");
});

test("token valido: passa", async () => {
    tmdbRoutes["/3/search/movie"] = { results: [] };
    const { status } = await call("/search?q=dune", { token: await signToken() });
    assert.equal(status, 200);
});

const badTokens = {
    "firma di un'altra chiave con kid buono": async () => {
        const forged = await signToken(claims(), { ...otherKey, kid: goodKey.kid });
        return forged;
    },
    "kid sconosciuto": () => signToken(claims(), otherKey),
    "scaduto": () => signToken(claims({ exp: Math.floor(Date.now() / 1000) - 5 })),
    "aud sbagliato": () => signToken(claims({ aud: "altro-progetto" })),
    "iss sbagliato": () => signToken(claims({ iss: "https://securetoken.google.com/altro-progetto" })),
    "sub vuoto": () => signToken(claims({ sub: "" })),
    "iat nel futuro": () => signToken(claims({ iat: Math.floor(Date.now() / 1000) + 3600 })),
    "alg none (token dell'emulatore)": async () => `${b64urlJson({ alg: "none", typ: "JWT" })}.${b64urlJson(claims())}.`,
    "alg HS256": () => signToken(claims(), goodKey, { alg: "HS256" }),
    "payload modificato dopo la firma": async () => {
        const [h, , s] = (await signToken()).split(".");
        return `${h}.${b64urlJson(claims({ sub: "qualcun-altro" }))}.${s}`;
    },
    "spazzatura": async () => "abc.def.ghi"
};

for (const [name, make] of Object.entries(badTokens)) {
    test(`token non valido (${name}): 401`, async () => {
        tmdbRoutes["/3/search/movie"] = { results: [] };
        const token = await make();
        const headers = { Origin: ORIGIN, Authorization: `Bearer ${token}` };
        const res = await worker.fetch(new Request("https://w.example/search?q=dune", { headers }), env, ctx);
        assert.equal(res.status, 401);
        assert.equal((await res.json()).error, "unauthorized");
        assert.equal(tmdbCalls().length, 0);
    });
}

test("le chiavi Google si scaricano una volta e restano in memoria", async () => {
    tmdbRoutes["/3/search/movie"] = { results: [] };
    await call("/search?q=dune", { token: await signToken() });
    await call("/search?q=alien", { token: await signToken() });
    await call("/search?q=heat", { token: await signToken() });
    assert.equal(jwksFetches, 1);
});

test("costo della verifica del token (CPU)", async () => {
    const token = await signToken();
    tmdbRoutes["/3/search/movie"] = { results: [] };
    await call("/search?q=prima", { token }); // scarica e importa le chiavi
    const rounds = 200;
    const start = process.cpuUsage();
    for (let i = 0; i < rounds; i++) {
        await worker.fetch(new Request("https://w.example/", { headers: { Origin: ORIGIN } }), env, ctx);
        await worker.fetch(new Request(`https://w.example/search?q=prova${i % 3}`, {
            headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` }
        }), env, ctx);
    }
    const used = process.cpuUsage(start);
    const msPerRequest = (used.user + used.system) / 1000 / rounds;
    console.log(`  CPU per richiesta con verifica del token (Node, chiavi già in memoria): ${msPerRequest.toFixed(2)} ms`);
    assert.ok(msPerRequest < 10, `troppo lento: ${msPerRequest} ms`);
});

// --- /search -------------------------------------------------------------------

function fakeResults(n) {
    return Array.from({ length: n }, (_, i) => ({
        id: 100 + i,
        title: `Film ${i}`,
        original_title: `Movie ${i}`,
        release_date: `20${String(10 + i).padStart(2, "0")}-05-01`,
        poster_path: `/poster${i}abc.jpg`,
        adult: false
    }));
}

test("/search: italiano, senza adulti, massimo 8 risultati, campi puliti", async () => {
    const results = fakeResults(12);
    results[1].poster_path = "https://evil.example/x.jpg";
    results[2].poster_path = null;
    results[3].release_date = "";
    results[4].adult = true;
    tmdbRoutes["/3/search/movie"] = { results };
    const { status, body, text } = await call("/search?q=%20Dune%20%20parte%20", { token: await signToken() });
    assert.equal(status, 200);
    assert.equal(body.results.length, 8);
    assert.ok(body.results.every((r) => r.id !== 104), "niente film per adulti");
    assert.deepEqual(body.results[0], { id: 100, title: "Film 0", originalTitle: "Movie 0", year: 2010, posterPath: "/poster0abc.jpg" });
    assert.equal(body.results[1].posterPath, "");
    assert.equal(body.results[2].posterPath, "");
    assert.equal(body.results[3].year, null);

    const [tmdbCall] = tmdbCalls();
    const u = new URL(tmdbCall.url);
    assert.equal(u.searchParams.get("query"), "Dune parte");
    assert.equal(u.searchParams.get("language"), "it-IT");
    assert.equal(u.searchParams.get("include_adult"), "false");
    assert.equal(tmdbCall.headers.Authorization, `Bearer ${TMDB_TOKEN}`);
    assert.ok(!text.includes(TMDB_TOKEN), "il token TMDB non torna mai al browser");
});

test("/search: query troppo corta, troppo lunga o con caratteri di controllo: 400", async () => {
    const token = await signToken();
    assert.equal((await call("/search?q=a", { token })).body.error, "bad_request");
    assert.equal((await call(`/search?q=${"x".repeat(101)}`, { token })).status, 400);
    assert.equal((await call("/search?q=ab%00cd", { token })).status, 400);
    assert.equal(tmdbCalls().length, 0);
});

test("/search: la seconda ricerca uguale arriva dalla cache", async () => {
    tmdbRoutes["/3/search/movie"] = { results: fakeResults(2) };
    const token = await signToken();
    const first = await call("/search?q=Dune", { token });
    const second = await call("/search?q=dune", { token });
    assert.deepEqual(first.body, second.body);
    assert.equal(tmdbCalls().length, 1);
    const [key] = [...cacheStore.keys()];
    assert.ok(!key.includes(token) && !key.includes(TMDB_TOKEN), "la chiave di cache non contiene token");
});

test("/search: TMDB in errore o irraggiungibile: 502 upstream", async () => {
    tmdbRoutes["/3/search/movie"] = () => jsonResponse({}, 500);
    assert.equal((await call("/search?q=dune", { token: await signToken() })).body.error, "upstream");
    tmdbRoutes["/3/search/movie"] = () => { throw new TypeError("rete giù"); };
    const { status, body } = await call("/search?q=alien", { token: await signToken() });
    assert.equal(status, 502);
    assert.equal(body.error, "upstream");
});

test("senza TMDB_READ_TOKEN: 502 upstream, nessuna chiamata a TMDB", async () => {
    const res = await worker.fetch(new Request("https://w.example/search?q=dune", {
        headers: { Origin: ORIGIN, Authorization: `Bearer ${await signToken()}` }
    }), { ...env, TMDB_READ_TOKEN: "" }, ctx);
    assert.equal(res.status, 502);
    assert.equal(tmdbCalls().length, 0);
});

// --- /movie/:id ----------------------------------------------------------------

const DUNE = {
    id: 438631,
    title: "Dune",
    original_title: "Dune",
    release_date: "2021-09-15",
    runtime: 155,
    genres: [{ id: 878, name: "Fantascienza" }, { id: 12, name: "Avventura" }],
    tagline: "Il destino ti chiama",
    overview: "Paul Atreides...",
    poster_path: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
    credits: {
        crew: [{ job: "Producer", name: "Mary" }, { job: "Director", name: "Denis Villeneuve" }],
        cast: ["A", "B", "C", "D", "E", "F", "G"].map((name, i) => ({ name: `Attore ${name}`, order: 6 - i }))
    }
};

test("/movie/:id: dettagli in italiano con regista e primi 5 attori", async () => {
    tmdbRoutes["/3/movie/438631?language=it-IT"] = DUNE;
    const { status, body } = await call("/movie/438631", { token: await signToken() });
    assert.equal(status, 200);
    assert.deepEqual(body.movie, {
        id: 438631,
        title: "Dune",
        originalTitle: "Dune",
        year: 2021,
        runtime: 155,
        genres: ["Fantascienza", "Avventura"],
        director: "Denis Villeneuve",
        cast: ["Attore G", "Attore F", "Attore E", "Attore D", "Attore C"],
        tagline: "Il destino ti chiama",
        overview: "Paul Atreides...",
        overviewLang: "it",
        posterPath: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg"
    });
    const u = new URL(tmdbCalls()[0].url);
    assert.equal(u.searchParams.get("append_to_response"), "credits");
});

test("/movie/:id: senza trama italiana usa quella inglese", async () => {
    tmdbRoutes["/3/movie/438631?language=it-IT"] = { ...DUNE, overview: "" };
    tmdbRoutes["/3/movie/438631?language=en-US"] = { overview: "Paul Atreides, in English" };
    const { body } = await call("/movie/438631", { token: await signToken() });
    assert.equal(body.movie.overview, "Paul Atreides, in English");
    assert.equal(body.movie.overviewLang, "en");
});

test("/movie/:id: id non valido 400, film inesistente 404, seconda volta dalla cache", async () => {
    const token = await signToken();
    assert.equal((await call("/movie/abc", { token })).status, 400);
    assert.equal((await call("/movie/0", { token })).status, 400);
    assert.equal((await call("/movie/99999999999", { token })).status, 400);
    const missing = await call("/movie/12345", { token });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, "not_found");

    tmdbRoutes["/3/movie/438631?language=it-IT"] = DUNE;
    calls = [];
    await call("/movie/438631", { token });
    await call("/movie/438631", { token });
    assert.equal(tmdbCalls().length, 1);
});

test("le risposte non si mettono in cache nel browser", async () => {
    tmdbRoutes["/3/search/movie"] = { results: [] };
    const { res } = await call("/search?q=dune", { token: await signToken() });
    assert.equal(res.headers.get("Cache-Control"), "no-store");
});

// --- /recommendations ------------------------------------------------------------

function rec(id, extra = {}) {
    return {
        id, title: `Consigliato ${id}`, original_title: `Rec ${id}`, release_date: "2015-01-01",
        poster_path: `/rec${id}poster.jpg`, genre_ids: [18, 53], vote_average: 7, vote_count: 500, adult: false, ...extra
    };
}

function setupRecs() {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [{ id: 18, name: "Dramma" }, { id: 53, name: "Thriller" }] };
    tmdbRoutes["/3/movie/1/recommendations"] = { results: [rec(10), rec(11, { vote_average: 8 }), rec(2), rec(12, { poster_path: null }), rec(13, { adult: true })] };
    tmdbRoutes["/3/movie/2/recommendations"] = { results: [rec(10), rec(14, { vote_average: 9 }), rec(1)] };
    tmdbRoutes["/3/movie/3/recommendations"] = { results: [rec(10), rec(11, { vote_average: 8 })] };
}

test("/recommendations: unisce, ordina per film in comune poi voto, toglie sorgenti, adulti e senza copertina", async () => {
    setupRecs();
    const { status, body } = await call("/recommendations?ids=1,2,3", { token: await signToken() });
    assert.equal(status, 200);
    const ids = body.items.map((i) => i.tmdbId);
    assert.deepEqual(ids, [10, 11, 14]);
    assert.deepEqual(body.items[0].because, [1, 2, 3]);
    assert.deepEqual(body.items[1].because, [1, 3]);
    assert.deepEqual(body.items[0].genres, ["Dramma", "Thriller"]);
    assert.deepEqual(Object.keys(body.items[0]).sort(),
        ["because", "genres", "originalTitle", "posterPath", "title", "tmdbId", "voteAverage", "voteCount", "year"]);
    const recCall = tmdbCalls().find((c) => c.url.includes("/movie/1/recommendations"));
    assert.equal(new URL(recCall.url).searchParams.get("language"), "it-IT");
});

test("/recommendations: massimo 20 candidati", async () => {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [] };
    tmdbRoutes["/3/movie/1/recommendations"] = { results: Array.from({ length: 20 }, (_, i) => rec(100 + i)) };
    tmdbRoutes["/3/movie/2/recommendations"] = { results: Array.from({ length: 20 }, (_, i) => rec(200 + i)) };
    const { body } = await call("/recommendations?ids=1,2", { token: await signToken() });
    assert.equal(body.items.length, 20);
});

test("/recommendations: ids non validi o più di 5: 400", async () => {
    const token = await signToken();
    for (const q of ["", "ids=", "ids=abc", "ids=1,2,3,4,5,6", "ids=0", "ids=1;2"]) {
        assert.equal((await call(`/recommendations?${q}`, { token })).status, 400, q);
    }
    assert.equal(tmdbCalls().length, 0);
});

test("/recommendations: un film in errore non blocca gli altri; tutti in errore: 502", async () => {
    setupRecs();
    tmdbRoutes["/3/movie/2/recommendations"] = () => jsonResponse({}, 500);
    const partial = await call("/recommendations?ids=1,2", { token: await signToken() });
    assert.equal(partial.status, 200);
    assert.deepEqual(partial.body.items.map((i) => i.tmdbId), [10, 11], "nell'ordine di TMDB");

    cacheStore.clear();
    tmdbRoutes["/3/movie/1/recommendations"] = () => jsonResponse({}, 500);
    const failed = await call("/recommendations?ids=1,2", { token: await signToken() });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.error, "upstream");
});

test("/recommendations: senza elenco dei generi funziona lo stesso; seconda volta dalla cache", async () => {
    setupRecs();
    tmdbRoutes["/3/genre/movie/list"] = () => jsonResponse({}, 500);
    const token = await signToken();
    const first = await call("/recommendations?ids=1", { token });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.items[0].genres, []);
    tmdbRoutes["/3/genre/movie/list"] = { genres: [{ id: 18, name: "Dramma" }] };
    calls = [];
    await call("/recommendations?ids=1", { token });
    assert.ok(!tmdbCalls().some((c) => c.url.includes("/recommendations")), "raccomandazioni dalla cache");
});

test("/recommendations senza token: 401", async () => {
    assert.equal((await call("/recommendations?ids=1")).status, 401);
});

test("/recommendations: niente film della stessa saga dei film di partenza", async () => {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [] };
    tmdbRoutes["/3/movie/120"] = { id: 120, belongs_to_collection: { id: 119 } };          // La Compagnia dell'Anello
    tmdbRoutes["/3/collection/119"] = { parts: [{ id: 120 }, { id: 121 }, { id: 122 }] };
    tmdbRoutes["/3/movie/120/recommendations"] = { results: [rec(121), rec(122), rec(671), rec(672)] };
    const { body } = await call("/recommendations?ids=120", { token: await signToken() });
    assert.deepEqual(body.items.map((i) => i.tmdbId), [671, 672]);
});

test("/recommendations: i consigli arrivano a turno da ciascun film, non solo dal più votato", async () => {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [] };
    // Dune (438631) ha consigli poco votati, Il Signore degli Anelli (120) molto votati.
    tmdbRoutes["/3/movie/438631/recommendations"] = { results: [rec(1001, { vote_average: 6 }), rec(1002, { vote_average: 6 }), rec(500, { vote_average: 7 })] };
    tmdbRoutes["/3/movie/120/recommendations"] = { results: [rec(2001, { vote_average: 9 }), rec(2002, { vote_average: 9 }), rec(500, { vote_average: 7 })] };
    const { body } = await call("/recommendations?ids=438631,120", { token: await signToken() });
    const ids = body.items.map((i) => i.tmdbId);
    assert.deepEqual(ids, [500, 1001, 2001, 1002, 2002], "prima quello in comune, poi alternati");
    assert.deepEqual(body.items[0].because, [438631, 120]);
});
