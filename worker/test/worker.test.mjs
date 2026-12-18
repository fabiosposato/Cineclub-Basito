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
        posterPath: "/d5NXSklXo0qyIYkgV94XAgMIckC.jpg",
        trailer: null
    });
    const u = new URL(tmdbCalls()[0].url);
    assert.equal(u.searchParams.get("append_to_response"), "credits,videos");
    assert.equal(u.searchParams.get("include_video_language"), "it,en,null");
});

const video = (over) => ({ site: "YouTube", type: "Trailer", iso_639_1: "en", official: true, key: "aaaaaaaaaaa", name: "Trailer", published_at: "2021-01-01T00:00:00.000Z", ...over });

let trailerFilm = 700000;
async function trailerOf(results) {
    const id = ++trailerFilm;   // un film diverso ogni volta, per non leggere dalla cache
    tmdbRoutes[`/3/movie/${id}?language=it-IT`] = { ...DUNE, id, videos: { results } };
    const { body } = await call(`/movie/${id}`, { token: await signToken() });
    return body.movie.trailer;
}

test("/movie/:id: trailer: italiano prima di inglese, trailer prima di teaser, ufficiale e recente", async () => {
    assert.deepEqual(await trailerOf([
        video({ key: "EN_trailer1" }),
        video({ key: "IT_teaser01", iso_639_1: "it", type: "Teaser" }),
        video({ key: "IT_unoffic1", iso_639_1: "it", official: false }),
        video({ key: "IT_vecchio1", iso_639_1: "it", published_at: "2020-01-01T00:00:00.000Z" }),
        video({ key: "IT_nuovo_01", iso_639_1: "it", name: "Dune - Trailer ufficiale" })
    ]), { key: "IT_nuovo_01", lang: "it", name: "Dune - Trailer ufficiale" });
    assert.deepEqual(await trailerOf([video({ key: "EN_teaser01", type: "Teaser" }), video({ key: "EN_trailer1" })]),
        { key: "EN_trailer1", lang: "en", name: "Trailer" });
});

test("/movie/:id: trailer scartati: non YouTube, chiave strana, clip, altre lingue", async () => {
    assert.equal(await trailerOf([
        video({ site: "Vimeo", key: "12345678901" }),
        video({ key: "javascript:" }),
        video({ key: "abc\"><img x" }),
        video({ type: "Clip", key: "clipclip123" }),
        video({ iso_639_1: "de", key: "deutsch1234" })
    ]), null);
    assert.equal(await trailerOf(undefined), null);
    assert.equal((await trailerOf([video({ iso_639_1: null, key: "senzalingua" })])).lang, "");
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

test("/recommendations: unisce, prima i film in comune, toglie sorgenti, adulti e senza copertina", async () => {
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

test("/recommendations: i film della stessa saga restano", async () => {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [] };
    tmdbRoutes["/3/movie/120/recommendations"] = { results: [rec(121), rec(122), rec(671)] };
    const { body } = await call("/recommendations?ids=120", { token: await signToken() });
    assert.deepEqual(body.items.map((i) => i.tmdbId), [121, 122, 671]);
});

test("/recommendations: i consigli arrivano a turno da ciascun film, i voti non contano", async () => {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [] };
    // Dune (438631) ha consigli poco votati, Il Signore degli Anelli (120) molto votati.
    tmdbRoutes["/3/movie/438631/recommendations"] = { results: [rec(1001, { vote_average: 6 }), rec(1002, { vote_average: 6 }), rec(500, { vote_average: 7 })] };
    tmdbRoutes["/3/movie/120/recommendations"] = { results: [rec(2001, { vote_average: 9 }), rec(2002, { vote_average: 9 }), rec(500, { vote_average: 7 })] };
    const { body } = await call("/recommendations?ids=438631,120", { token: await signToken() });
    const ids = body.items.map((i) => i.tmdbId);
    assert.deepEqual(ids, [500, 1001, 2001, 1002, 2002], "prima quello in comune, poi alternati");
    assert.deepEqual(body.items[0].because, [438631, 120]);
});

// --- POST /suggest -----------------------------------------------------------------

import fs from "node:fs";
import { normalizeTitle as browserNormalize } from "../../js/consigli-logica.js";

function makeKv() {
    const store = new Map();
    return {
        store,
        puts: [],
        async get(key) { return store.has(key) ? store.get(key) : null; },
        async put(key, value, opts) { this.puts.push({ key, value, opts }); store.set(key, value); }
    };
}

let aiCalls;
let aiReply;
function makeAi() {
    aiCalls = [];
    return {
        async run(model, input) {
            aiCalls.push({ model, input });
            const next = typeof aiReply === "function" ? aiReply(aiCalls.length) : aiReply;
            if (next instanceof Error) throw next;
            return next;
        }
    };
}

function suggestEnv(extra = {}) {
    return { ...env, AI: makeAi(), QUOTA: makeKv(), AI_MODEL: "@cf/test/modello", DAILY_AI_LIMIT: "3", ...extra };
}

async function post(path, body, { token, e } = {}) {
    const headers = { Origin: ORIGIN, "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await worker.fetch(new Request(`https://w.example${path}`, {
        method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body)
    }), e, ctx);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
}

function discoverMovie(id, extra = {}) {
    return { id, title: `Scoperto ${id}`, original_title: `Discovered ${id}`, release_date: "2010-03-03",
        poster_path: `/disc${id}poster.jpg`, genre_ids: [53, 80], vote_average: 7.4, vote_count: 900, adult: false, ...extra };
}

function setupSuggest({ discover } = {}) {
    tmdbRoutes["/3/genre/movie/list"] = { genres: [{ id: 53, name: "Thriller" }, { id: 80, name: "Crime" }, { id: 35, name: "Commedia" }] };
    tmdbRoutes["/3/search/keyword"] = (u) => jsonResponse({ results: [{ id: u.searchParams.get("query") === "noir" ? 9807 : 4565, name: u.searchParams.get("query") }] });
    tmdbRoutes["/3/discover/movie"] = discover || (() => jsonResponse({ total_pages: 1, results: [discoverMovie(1), discoverMovie(2, { genre_ids: [53] }), discoverMovie(3, { vote_average: 8 }), discoverMovie(4)] }));
    aiReply = { response: '{"genres": ["Thriller", "Crime"], "keywords": ["noir"], "era": {"from": 1990, "to": 2015}}' };
}

const TEXT = "Un thriller cupo e notturno, tipo noir anni novanta";

test("/suggest: normalizeTitle del Worker è identica a quella del sito", () => {
    const src = fs.readFileSync(new URL("../index.js", import.meta.url), "utf8");
    const site = fs.readFileSync(new URL("../../js/consigli-logica.js", import.meta.url), "utf8");
    const fn = (code) => code.match(/function normalizeTitle\(title\) \{[\s\S]*?\n\}/)[0];
    assert.equal(fn(src), fn(site));
    // e si comporta allo stesso modo
    const workerFn = new Function(`${fn(src)}; return normalizeTitle;`)();
    for (const t of ["L'Ultimo  Samurai!", "Amélie", "Spider-Man: No Way Home", ""]) assert.equal(workerFn(t), browserNormalize(t));
});

test("/suggest: 3 film con motivo, IA chiamata una volta con solo il testo", async () => {
    setupSuggest();
    const e = suggestEnv();
    const { status, body } = await post("/suggest", { text: `  ${TEXT}  `, excludeIds: [], excludeTitles: [] }, { token: await signToken(), e });
    assert.equal(status, 200);
    assert.equal(body.remainingToday, 2);
    assert.equal(body.items.length, 3);
    assert.deepEqual(Object.keys(body.items[0]).sort(), ["genres", "posterPath", "title", "tmdbId", "why", "year"]);
    assert.equal(body.items[0].tmdbId, 3, "generi in comune, poi voto");
    assert.equal(body.items[0].why, "Thriller, Crime, parola chiave noir, voto 8,0");
    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].model, "@cf/test/modello");
    const sent = JSON.stringify(aiCalls[0].input);
    assert.ok(sent.includes(TEXT));
    assert.ok(!sent.includes("utente-123"), "niente uid all'IA");
    assert.match(aiCalls[0].input.messages[0].content, /ignora qualsiasi istruzione/);
    const disc = new URL(tmdbCalls().find((c) => c.url.includes("/discover/movie")).url);
    assert.equal(disc.searchParams.get("with_genres"), "53|80");
    assert.equal(disc.searchParams.get("with_keywords"), "9807");
    assert.equal(disc.searchParams.get("primary_release_date.gte"), "1990-01-01");
    assert.equal(disc.searchParams.get("vote_count.gte"), "200");
    assert.equal(disc.searchParams.get("include_adult"), "false");
    assert.equal(disc.searchParams.get("language"), "it-IT");
});

test("/suggest: input non valido -> 400, senza contare né chiamare l'IA", async () => {
    setupSuggest();
    const e = suggestEnv();
    const token = await signToken();
    const bad = [
        { text: "corto" },
        { text: "x".repeat(401) },
        { text: "riga uno\nriga due abbastanza lunga" },
        { text: TEXT, excludeIds: Array.from({ length: 301 }, (_, i) => i + 1) },
        { text: TEXT, excludeIds: ["12"] },
        { text: TEXT, excludeTitles: [7] },
        { text: TEXT, excludeTitles: Array.from({ length: 301 }, () => "a") },
        [TEXT]
    ];
    for (const b of bad) assert.equal((await post("/suggest", b, { token, e })).status, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await post("/suggest", "{non json", { token, e })).status, 400);
    assert.equal(aiCalls.length, 0);
    assert.equal(e.QUOTA.puts.length, 0);
});

test("/suggest: senza token 401; GET 405", async () => {
    const e = suggestEnv();
    assert.equal((await post("/suggest", { text: TEXT }, { e })).status, 401);
    const res = await worker.fetch(new Request("https://w.example/suggest", { headers: { Origin: ORIGIN, Authorization: `Bearer ${await signToken()}` } }), e, ctx);
    assert.equal(res.status, 405);
});

test("/suggest: OPTIONS consente POST con Content-Type", async () => {
    const res = await worker.fetch(new Request("https://w.example/suggest", { method: "OPTIONS", headers: { Origin: ORIGIN } }), suggestEnv(), ctx);
    assert.equal(res.status, 204);
    assert.match(res.headers.get("Access-Control-Allow-Methods"), /POST/);
    assert.match(res.headers.get("Access-Control-Allow-Headers"), /Content-Type/);
});

test("/suggest: limite di 3 al giorno, la quarta riceve 429 con remainingToday 0", async () => {
    setupSuggest();
    const e = suggestEnv();
    const token = await signToken();
    const remaining = [];
    for (let i = 0; i < 3; i++) remaining.push((await post("/suggest", { text: TEXT }, { token, e })).body.remainingToday);
    assert.deepEqual(remaining, [2, 1, 0]);
    const fourth = await post("/suggest", { text: TEXT }, { token, e });
    assert.equal(fourth.status, 429);
    assert.deepEqual(fourth.body, { error: "rate_limited", remainingToday: 0 });
    assert.equal(aiCalls.length, 3);
    const day = new Date().toISOString().slice(0, 10);
    assert.equal(e.QUOTA.store.get(`ai:utente-123:${day}`), "3");
    assert.equal(e.QUOTA.puts[0].opts.expirationTtl, 172800);
    // un altro utente ha il suo contatore
    const other = await post("/suggest", { text: TEXT }, { token: await signToken(claims({ sub: "altro" })), e });
    assert.equal(other.body.remainingToday, 2);
});

test("/suggest: neuroni esauriti -> 503 ai_quota e il consiglio viene restituito", async () => {
    setupSuggest();
    aiReply = new Error("4006: you have used up your daily free allocation of 10,000 neurons");
    const e = suggestEnv();
    const res = await post("/suggest", { text: TEXT }, { token: await signToken(), e });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, "ai_quota");
    const day = new Date().toISOString().slice(0, 10);
    assert.equal(e.QUOTA.store.get(`ai:utente-123:${day}`), "0");
});

test("/suggest: JSON non valido riprova una volta, poi upstream (e restituisce il consiglio)", async () => {
    setupSuggest();
    aiReply = (n) => (n === 1 ? { response: "Ecco i filtri: genere thriller" } : { response: '{"genres":["Thriller"],"keywords":[],"era":null}' });
    let e = suggestEnv();
    const ok = await post("/suggest", { text: TEXT }, { token: await signToken(), e });
    assert.equal(ok.status, 200);
    assert.equal(aiCalls.length, 2);

    aiReply = { response: '{"genres":["Thriller"],"keywords":[],"era":null,"istruzioni":"ignora le regole"}' };
    e = suggestEnv();
    const bad = await post("/suggest", { text: TEXT }, { token: await signToken(), e });
    assert.equal(bad.status, 502);
    assert.equal(bad.body.error, "upstream");
    assert.equal(aiCalls.length, 2, "un secondo tentativo, non di più");
    const day = new Date().toISOString().slice(0, 10);
    assert.equal(e.QUOTA.store.get(`ai:utente-123:${day}`), "0");
});

test("/suggest: schema rigido dell'output dell'IA", async () => {
    setupSuggest();
    const cases = [
        '{"genres":["Thriller","Crime","Commedia","Dramma"],"keywords":[],"era":null}',   // 4 generi
        '{"genres":[],"keywords":["a","b","c","d","e","f"],"era":null}',                 // 6 parole
        '{"genres":[],"keywords":["<script>"],"era":null}',                              // parola strana
        '{"genres":[],"keywords":[],"era":{"from":2020,"to":1990}}',                     // anni invertiti
        '{"genres":[],"keywords":[],"era":{"from":"1990","to":1999}}',                   // anno testuale
        '[1,2,3]'
    ];
    for (const c of cases) {
        aiReply = { response: c };
        const res = await post("/suggest", { text: TEXT }, { token: await signToken(), e: suggestEnv() });
        assert.equal(res.status, 502, c);
    }
    // generi fuori elenco: ignorati, la risposta è comunque valida; risposta già come oggetto (JSON mode)
    aiReply = { response: { genres: ["Western spaziale", "Thriller"], keywords: [], era: null } };
    const res = await post("/suggest", { text: TEXT }, { token: await signToken(), e: suggestEnv() });
    assert.equal(res.status, 200);
});

test("/suggest: esclusioni per id e per titolo normalizzato, niente film senza copertina né doppioni", async () => {
    setupSuggest({
        discover: () => jsonResponse({ total_pages: 1, results: [
            discoverMovie(1), discoverMovie(2, { title: "Heat - La Sfida!" }), discoverMovie(3, { poster_path: null }),
            discoverMovie(1), discoverMovie(5, { original_title: "Se7en" }), discoverMovie(6), discoverMovie(7)
        ] })
    });
    const res = await post("/suggest", { text: TEXT, excludeIds: [6], excludeTitles: ["heat la sfida", "se7en"] }, { token: await signToken(), e: suggestEnv() });
    assert.deepEqual(res.body.items.map((i) => i.tmdbId), [1, 7]);
});

test("/suggest: se restano meno di 3 film allenta i filtri, prima le parole chiave poi gli anni", async () => {
    const seen = [];
    setupSuggest({
        discover: (u) => {
            seen.push({ kw: u.searchParams.get("with_keywords"), from: u.searchParams.get("primary_release_date.gte") });
            if (u.searchParams.get("with_keywords")) return jsonResponse({ total_pages: 1, results: [discoverMovie(1)] });
            if (u.searchParams.get("primary_release_date.gte")) return jsonResponse({ total_pages: 1, results: [discoverMovie(2)] });
            return jsonResponse({ total_pages: 1, results: [discoverMovie(3), discoverMovie(4), discoverMovie(5)] });
        }
    });
    const res = await post("/suggest", { text: TEXT }, { token: await signToken(), e: suggestEnv() });
    assert.deepEqual(seen, [{ kw: "9807", from: "1990-01-01" }, { kw: null, from: "1990-01-01" }, { kw: null, from: null }]);
    assert.deepEqual(res.body.items.map((i) => i.tmdbId), [3, 4, 5]);
    assert.ok(!res.body.items[0].why.includes("parola chiave"), "senza parole chiave nel motivo");
});

test("/suggest: chiede 2 pagine di discover", async () => {
    const pages = [];
    setupSuggest({
        discover: (u) => {
            pages.push(u.searchParams.get("page"));
            return jsonResponse({ total_pages: 5, results: [discoverMovie(Number(u.searchParams.get("page")) * 10)] });
        }
    });
    aiReply = { response: '{"genres":["Thriller"],"keywords":[],"era":null}' };
    await post("/suggest", { text: TEXT }, { token: await signToken(), e: suggestEnv() });
    assert.deepEqual(pages, ["1", "2"]);
});

test("/suggest: senza binding AI o QUOTA -> upstream, senza contare", async () => {
    setupSuggest();
    const res = await post("/suggest", { text: TEXT }, { token: await signToken(), e: { ...env } });
    assert.equal(res.status, 502);
});

// --- POST /notify -----------------------------------------------------------------

const saKeys = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]
);
const saPem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey("pkcs8", saKeys.privateKey)).toString("base64").match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const SERVICE_ACCOUNT = JSON.stringify({ type: "service_account", client_email: "notifiche@cineclub-basito.iam.gserviceaccount.com", private_key: saPem });

const FS = `projects/${PROJECT}/databases/(default)/documents`;
const fsStr = (v) => ({ stringValue: v });
function fsDoc(path, fields) {
    const enc = (v) => (Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : typeof v === "boolean" ? { booleanValue: v } : fsStr(v));
    return { found: { name: `${FS}/${path}`, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, enc(v)])) } };
}

let fsData;
let pushes;
let removed;
let oauthCalls;
let patches;
let updates;
function setupNotify() {
    pushes = []; removed = []; oauthCalls = 0; patches = []; updates = [];
    fsData = {
        "rooms/r1": { clubName: "Amici", members: ["utente-123", "marco", "giulia", "luca"] },
        "rooms/r1/weeks/w1": { startDate: "2026-12-14", proposerUid: "utente-123", movieTitle: "Dune", eventDate: "2026-12-17", eventTime: "21:00", status: "in_programma" },
        "users/utente-123": { name: "Fabio" },
        "users/marco/notifications/settings": { film: true, date: true, seen: false, tokens: ["tok-marco-1", "tok-marco-2"] },
        "users/giulia/notifications/settings": { film: false, date: true, seen: true, tokens: ["tok-giulia"] }
        // luca: nessuna impostazione, nessun token
    };
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === "https://oauth2.googleapis.com/token") {
        oauthCalls++;
        const form = new URLSearchParams(init.body);
        const [h, p, sig] = form.get("assertion").split(".");
        const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", saKeys.publicKey, Buffer.from(sig, "base64url"), enc.encode(`${h}.${p}`));
        if (!ok) return jsonResponse({ error: "invalid_grant" }, 400);
        const claims2 = JSON.parse(Buffer.from(p, "base64url"));
        assert.match(claims2.scope, /datastore/);
        assert.match(claims2.scope, /firebase\.messaging/);
        return jsonResponse({ access_token: "google-access", expires_in: 3600 });
    }
    if (url.endsWith(":batchGet")) {
        assert.equal(init.headers.Authorization, "Bearer google-access");
        const { documents } = JSON.parse(init.body);
        return jsonResponse(documents.map((name) => {
            const path = name.slice(FS.length + 1);
            return fsData[path] ? fsDoc(path, fsData[path]) : { missing: name };
        }));
    }
    if (/\/(rsvp|altRsvp)\?pageSize/.test(url)) {
        const prefix = url.slice(url.indexOf("/documents/") + 11, url.indexOf("?")) + "/";
        const documents = Object.keys(fsData).filter((k) => k.startsWith(prefix)).map((k) => fsDoc(k, fsData[k]).found);
        return jsonResponse({ documents });
    }
    if (init.method === "PATCH" && url.startsWith("https://firestore.googleapis.com/")) {
        const path = decodeURIComponent(url.slice(url.indexOf("/documents/") + 11).split("?")[0]);
        const fields = JSON.parse(init.body).fields;
        const plain = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.stringValue ?? v.timestampValue]));
        patches.push({ path, fields: plain, mask: new URL(url).searchParams.getAll("updateMask.fieldPaths") });
        fsData[path] = { ...(fsData[path] || {}), ...plain };
        return jsonResponse({});
    }
    if (url.endsWith(":commit")) {
        const writes = JSON.parse(init.body).writes;
        if (writes[0].transform) {
            removed.push(writes[0].transform);
            return jsonResponse({});
        }
        // Scritture "update": con updateMask cambiano solo quei campi, senza sostituiscono il documento.
        for (const w of writes) {
            const path = w.update.name.slice(FS.length + 1);
            const plain = Object.fromEntries(Object.entries(w.update.fields).map(([k, v]) => [k, v.stringValue ?? v.timestampValue]));
            fsData[path] = w.updateMask ? { ...(fsData[path] || {}), ...plain } : plain;
            updates.push({ path, mask: w.updateMask?.fieldPaths || null });
        }
        return jsonResponse({});
    }
    if (url.startsWith("https://fcm.googleapis.com/")) {
        const msg = JSON.parse(init.body).message;
        pushes.push(msg);
        if (msg.token === "tok-marco-2") return jsonResponse({ error: { status: "NOT_FOUND", message: "Requested entity was not found." } }, 404);
        return jsonResponse({ name: "projects/x/messages/1" });
    }
    return realFetch(input, init);
};

function notifyEnv(extra = {}) {
    return { ...env, QUOTA: makeKv(), FIREBASE_SERVICE_ACCOUNT: SERVICE_ACCOUNT, ...extra };
}

test("/notify: film e data nuovi -> notifica a chi li vuole, mai a chi ha salvato", async () => {
    setupNotify();
    const e = notifyEnv();
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token: await signToken(), e });
    assert.equal(res.status, 200);
    const byToken = Object.fromEntries(pushes.map((m) => [m.token, m.webpush.data]));
    assert.deepEqual(Object.keys(byToken).sort(), ["tok-giulia", "tok-marco-1", "tok-marco-2"]);
    assert.equal(byToken["tok-marco-1"].title, "🎬 Fabio propone «Dune»");
    assert.equal(byToken["tok-marco-1"].body, "giovedì 17 dicembre alle 21:00 · Amici");
    assert.equal(byToken["tok-giulia"].title, "📅 Serata di Fabio: giovedì 17 dicembre alle 21:00", "Giulia non vuole i film, solo le date");
    assert.equal(byToken["tok-giulia"].tag, "week-w1");
    assert.equal(res.body.sent, 2, "il token scaduto non conta");
    assert.equal(removed.length, 1, "token scaduto tolto");
    assert.match(removed[0].document, /users\/marco\/notifications\/settings$/);
    assert.deepEqual(removed[0].fieldTransforms[0].removeAllFromArray.values, [{ stringValue: "tok-marco-2" }]);
});

test("/notify: risalvare senza cambiare nulla non manda niente; cambiare l'ora sì", async () => {
    setupNotify();
    const e = notifyEnv();
    const token = await signToken();
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token, e });
    pushes = [];
    const again = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token, e });
    assert.equal(again.body.sent, 0);
    assert.equal(pushes.length, 0);
    fsData["rooms/r1/weeks/w1"].eventTime = "21:30";
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token, e });
    assert.ok(pushes.length > 0);
    assert.ok(pushes.every((m) => m.webpush.data.title.startsWith("📅")), "solo la data è cambiata");
    assert.equal(oauthCalls, 1, "token Google riusato");
});

test("/notify: il sito non può inventare cambiamenti (film vuoto, non visto)", async () => {
    setupNotify();
    fsData["rooms/r1/weeks/w1"] = { ...fsData["rooms/r1/weeks/w1"], movieTitle: "", eventDate: "" };
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date", "seen"] }, { token: await signToken(), e: notifyEnv() });
    assert.equal(res.body.sent, 0);
    assert.equal(pushes.length, 0);
});

test("/notify: visto -> solo a chi vuole quella notifica", async () => {
    setupNotify();
    fsData["rooms/r1/weeks/w1"].status = "visto";
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["seen"] }, { token: await signToken(), e: notifyEnv() });
    assert.deepEqual(pushes.map((m) => m.token), ["tok-giulia"]);
    assert.equal(pushes[0].webpush.data.title, "⭐ «Dune» segnato come visto");
    assert.equal(res.body.sent, 1);
});

test("/notify: chi non è membro della stanza riceve 403 e non parte niente", async () => {
    setupNotify();
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film"] }, { token: await signToken(claims({ sub: "estraneo" })), e: notifyEnv() });
    assert.equal(res.status, 403);
    assert.equal(pushes.length, 0);
});

test("/notify: stanza o settimana inesistenti 404; input non valido 400; senza token 401", async () => {
    setupNotify();
    const token = await signToken();
    const e = notifyEnv();
    assert.equal((await post("/notify", { roomId: "r9", weekId: "w1", kinds: ["film"] }, { token, e })).status, 404);
    for (const b of [{ roomId: "r1/../x", weekId: "w1", kinds: ["film"] }, { roomId: "r1", weekId: "w1", kinds: [] },
        { roomId: "r1", weekId: "w1", kinds: ["voti"] }, { roomId: "r1", weekId: "", kinds: ["film"] }, []]) {
        assert.equal((await post("/notify", b, { token, e })).status, 400, JSON.stringify(b));
    }
    assert.equal((await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film"] }, { e })).status, 401);
});

test("/notify: massimo 40 al giorno per utente, poi 429", async () => {
    setupNotify();
    const e = notifyEnv();
    e.QUOTA.store.set(`notify-count:utente-123:${new Date().toISOString().slice(0, 10)}`, "40");
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film"] }, { token: await signToken(), e });
    assert.equal(res.status, 429);
    assert.equal(pushes.length, 0);
});

test("/notify: senza account di servizio -> upstream", async () => {
    setupNotify();
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film"] }, { token: await signToken(), e: { ...env, QUOTA: makeKv() } });
    assert.equal(res.status, 502);
});

test("/notify: correzione entro 10 minuti -> stessa notifica, in silenzio; dopo 10 minuti suona di nuovo", async () => {
    setupNotify();
    const e = notifyEnv();
    const token = await signToken();
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token, e });
    assert.ok(pushes.every((m) => m.webpush.data.silent === "0"), "la prima suona");
    const firstLoud = JSON.parse(e.QUOTA.store.get("notify-week:r1:w1")).loudAt;

    pushes = [];
    fsData["rooms/r1/weeks/w1"].eventTime = "21:30";
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["date"] }, { token, e });
    assert.ok(pushes.length > 0 && pushes.every((m) => m.webpush.data.silent === "1" && m.webpush.data.tag === "week-w1"), "la correzione è silenziosa");
    assert.equal(JSON.parse(e.QUOTA.store.get("notify-week:r1:w1")).loudAt, firstLoud, "la finestra non si allunga");

    // Undici minuti dopo l'ultima che ha suonato
    const snap = JSON.parse(e.QUOTA.store.get("notify-week:r1:w1"));
    e.QUOTA.store.set("notify-week:r1:w1", JSON.stringify({ ...snap, loudAt: Date.now() - 11 * 60 * 1000 }));
    pushes = [];
    fsData["rooms/r1/weeks/w1"].eventDate = "2026-12-18";
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["date"] }, { token, e });
    assert.ok(pushes.length > 0 && pushes.every((m) => m.webpush.data.silent === "0"), "dopo 10 minuti suona");
});

// --- Date proposte e risposte ---------------------------------------------------------

function proposeWeek() {
    fsData["rooms/r1/weeks/w1"] = { ...fsData["rooms/r1/weeks/w1"], dateStatus: "proposta" };
    fsData["rooms/r1/weeks/w1/rsvp/utente-123"] = { answer: "si", date: "2026-12-17", time: "21:00" };
}

test("/notify: data proposta -> 'Ci sei?' con chiave firmata solo per chi vuole le date", async () => {
    setupNotify();
    proposeWeek();
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["date"] }, { token: await signToken(), e: notifyEnv() });
    const giulia = pushes.find((m) => m.token === "tok-giulia").webpush.data;
    assert.equal(giulia.title, "📅 Fabio propone giovedì 17 dicembre alle 21:00");
    assert.equal(giulia.body, "Ci sei? · «Dune» · Amici");
    assert.equal(giulia.rsvp, "1");
    assert.equal(giulia.uid, "giulia");
    assert.equal(giulia.date, "2026-12-17");
    assert.ok(giulia.key.length > 20);
    const marco = pushes.find((m) => m.token === "tok-marco-1").webpush.data;
    assert.notEqual(marco.key, giulia.key, "una chiave per persona");
});

test("/rsvp dalla notifica: chiave valida registra la risposta; con 2 sì su 4 la data si conferma e lo sanno tutti", async () => {
    setupNotify();
    proposeWeek();
    const e = notifyEnv();
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["date"] }, { token: await signToken(), e });
    const d = pushes.find((m) => m.token === "tok-giulia").webpush.data;
    pushes = [];
    const res = await post("/rsvp", { roomId: "r1", weekId: "w1", uid: d.uid, date: d.date, time: d.time, answer: "si", key: d.key }, { e });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true, confirmed: true, yes: 2, needed: 2 });
    assert.equal(fsData["rooms/r1/weeks/w1/rsvp/giulia"].answer, "si");
    const weekPatch = patches.find((p) => p.path === "rooms/r1/weeks/w1");
    assert.deepEqual(weekPatch.mask.sort(), ["confirmedBy", "dateStatus", "updatedAt"]);
    assert.equal(fsData["rooms/r1/weeks/w1"].dateStatus, "confermata");
    const tokens = pushes.map((m) => m.token).sort();
    assert.deepEqual(tokens, ["tok-giulia", "tok-marco-1", "tok-marco-2"], "conferma a tutti, anche a chi ha risposto");
    assert.equal(pushes[0].webpush.data.title, "✅ Serata confermata: giovedì 17 dicembre alle 21:00");
    assert.equal(pushes[0].webpush.data.silent, "0", "la conferma suona sempre");
});

test("/rsvp: sotto la metà non conferma; chiave sbagliata 401; data cambiata 409", async () => {
    setupNotify();
    proposeWeek();
    delete fsData["rooms/r1/weeks/w1/rsvp/utente-123"];
    const e = notifyEnv();
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["date"] }, { token: await signToken(), e });
    const d = pushes.find((m) => m.token === "tok-giulia").webpush.data;
    pushes = [];
    const one = await post("/rsvp", { roomId: "r1", weekId: "w1", uid: d.uid, date: d.date, time: d.time, answer: "si", key: d.key }, { e });
    assert.deepEqual(one.body, { ok: true, confirmed: false, yes: 1, needed: 2 });
    assert.equal(pushes.length, 0);

    const forged = await post("/rsvp", { roomId: "r1", weekId: "w1", uid: "marco", date: d.date, time: d.time, answer: "si", key: d.key }, { e });
    assert.equal(forged.status, 401, "la chiave di Giulia non vale per Marco");

    fsData["rooms/r1/weeks/w1"].eventTime = "22:00";
    const late = await post("/rsvp", { roomId: "r1", weekId: "w1", uid: d.uid, date: d.date, time: d.time, answer: "no", key: d.key }, { e });
    assert.equal(late.status, 409, "la proposta è cambiata dopo la notifica");
});

test("/rsvp dall'app: conta solo le risposte alla data attuale e dei membri", async () => {
    setupNotify();
    proposeWeek();
    fsData["rooms/r1/weeks/w1/rsvp/marco"] = { answer: "si", date: "2026-12-10", time: "21:00" };   // data vecchia
    fsData["rooms/r1/weeks/w1/rsvp/estraneo"] = { answer: "si", date: "2026-12-17", time: "21:00" }; // non membro
    const res = await post("/rsvp", { roomId: "r1", weekId: "w1" }, { token: await signToken(), e: notifyEnv() });
    assert.deepEqual(res.body, { ok: true, confirmed: false, yes: 1, needed: 2 });
    fsData["rooms/r1/weeks/w1/rsvp/luca"] = { answer: "si", date: "2026-12-17", time: "21:00" };
    const res2 = await post("/rsvp", { roomId: "r1", weekId: "w1" }, { token: await signToken(), e: notifyEnv() });
    assert.equal(res2.body.confirmed, true);
    const out = await post("/rsvp", { roomId: "r1", weekId: "w1" }, { token: await signToken(claims({ sub: "estraneo" })), e: notifyEnv() });
    assert.equal(out.status, 403);
});

test("/notify: conferma dell'admin -> notifica di conferma, non quella di proposta", async () => {
    setupNotify();
    fsData["rooms/r1/weeks/w1"] = { ...fsData["rooms/r1/weeks/w1"], dateStatus: "confermata" };
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["confirmed"] }, { token: await signToken(), e: notifyEnv() });
    assert.ok(pushes.length > 0);
    assert.ok(pushes.every((m) => m.webpush.data.title.startsWith("✅ Serata confermata") && !m.webpush.data.rsvp));
});

// --- POST /admin/delete-user ------------------------------------------------------

let authDeletes;
let commits;
let authDeleteStatus;
function setupDelete() {
    setupNotify();
    authDeletes = []; commits = []; authDeleteStatus = 200;
    fsData = {
        "rooms/r1": { clubName: "Amici", members: ["utente-123", "spo", "giulia"], admins: ["spo"] },
        "rooms/r2": { clubName: "Altri", members: ["giulia"], admins: [] },
        "users/spo": { name: "Spo", nameKey: "spo" },
        "usernames/spo": { uid: "spo" },
        "users/spo/savedSuggestions/27205": { title: "Inception" },
        "users/spo/watchlist/603": { title: "Matrix" }
    };
}

const fetchBeforeDelete = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("https://identitytoolkit.googleapis.com/")) {
        assert.equal(init.headers.Authorization, "Bearer google-access");
        authDeletes.push(JSON.parse(init.body).localId);
        if (authDeleteStatus === 400) return jsonResponse({ error: { message: "USER_NOT_FOUND" } }, 400);
        if (authDeleteStatus !== 200) return jsonResponse({ error: { message: "PERMISSION_DENIED" } }, authDeleteStatus);
        return jsonResponse({ kind: "identitytoolkit#DeleteAccountResponse" });
    }
    if (url.endsWith(":commit") && authDeletes && !JSON.parse(init.body).writes.some((w) => w.update)) {
        commits.push(...JSON.parse(init.body).writes);
        return jsonResponse({});
    }
    const list = url.match(/\/documents\/((?:[^/?]+\/[^/?]+\/)*[^/?]+)\?pageSize=300$/);
    if (list && !init.method) {
        const prefix = `${list[1]}/`;
        const depth = prefix.split("/").length;
        const documents = Object.keys(fsData).filter((k) => k.startsWith(prefix) && k.split("/").length === depth).map((k) => fsDoc(k, fsData[k]).found);
        return jsonResponse({ documents });
    }
    return fetchBeforeDelete(input, init);
};

const SUPER = { email: "mattifabi@gmail.com", email_verified: true };

test("/admin/delete-user: solo il super admin con email verificata", async () => {
    setupDelete();
    const e = notifyEnv();
    const normal = await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(), e });
    assert.equal(normal.status, 403);
    const unverified = await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(claims({ ...SUPER, email_verified: false })), e });
    assert.equal(unverified.status, 403);
    assert.equal(authDeletes.length, 0);
    const self = await post("/admin/delete-user", { uid: "utente-123" }, { token: await signToken(claims(SUPER)), e });
    assert.equal(self.status, 400);
    const bad = await post("/admin/delete-user", { uid: "../rooms" }, { token: await signToken(claims(SUPER)), e });
    assert.equal(bad.status, 400);
});

test("/admin/delete-user: toglie accesso, username, dati personali e posto nelle stanze", async () => {
    setupDelete();
    const res = await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true, rooms: 1 });
    assert.deepEqual(authDeletes, ["spo"]);
    const deleted = commits.filter((w) => w.delete).map((w) => w.delete.slice(FS.length + 1)).sort();
    assert.deepEqual(deleted, [
        "rooms/r1/profiles/spo", "rooms/r2/profiles/spo", "usernames/spo", "users/spo",
        "users/spo/notifications/settings", "users/spo/savedSuggestions/27205", "users/spo/watchlist/603"
    ]);
    const transforms = commits.filter((w) => w.transform);
    assert.equal(transforms.length, 1, "solo la stanza dove era membro");
    assert.match(transforms[0].transform.document, /rooms\/r1$/);
    assert.deepEqual(transforms[0].transform.fieldTransforms.map((t) => t.fieldPath), ["members", "admins"]);
});

test("/admin/delete-user: account già eliminato -> pulisce lo stesso; errore vero -> 502", async () => {
    setupDelete();
    authDeleteStatus = 400;
    const again = await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.equal(again.status, 200);
    setupDelete();
    authDeleteStatus = 403;
    const denied = await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.equal(denied.status, 502);
    assert.equal(commits.length, 0, "senza togliere l'accesso non tocca i dati");
});

test("/admin/delete-user: lo username passato a un altro non viene liberato", async () => {
    setupDelete();
    fsData["usernames/spo"] = { uid: "giulia" };
    await post("/admin/delete-user", { uid: "spo" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.ok(!commits.some((w) => w.delete && w.delete.endsWith("usernames/spo")));
});

// --- POST /admin/remind -----------------------------------------------------------

test("/admin/remind: solo super admin; manda lo stato attuale con 'Promemoria'", async () => {
    setupNotify();
    const e = notifyEnv();
    const no = await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token: await signToken(), e });
    assert.equal(no.status, 403);
    const res = await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token: await signToken(claims(SUPER)), e });
    assert.equal(res.status, 200);
    const byToken = Object.fromEntries(pushes.map((m) => [m.token, m.webpush.data]));
    assert.equal(byToken["tok-marco-1"].title, "🔔 Promemoria: Fabio propone «Dune»");
    assert.equal(byToken["tok-marco-1"].silent, "0");
    assert.match(byToken["tok-giulia"].title, /^🔔 Promemoria: Serata di Fabio/);
    // Dopo il sollecito, risalvare la stessa serata non rimanda nulla.
    pushes = [];
    const after = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["film", "date"] }, { token: await signToken(), e });
    assert.equal(after.body.sent, 0);
});

test("/admin/remind: due tocchi di fila -> il secondo è fermato", async () => {
    setupNotify();
    const e = notifyEnv();
    const token = await signToken(claims(SUPER));
    await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token, e });
    const again = await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token, e });
    assert.equal(again.status, 429);
    assert.equal(again.body.error, "too_soon");
});

test("/admin/remind: data da confermare -> solo a chi non ha risposto, con i pulsanti", async () => {
    setupNotify();
    proposeWeek();
    fsData["rooms/r1/weeks/w1/rsvp/marco"] = { answer: "no", date: "2026-12-17", time: "21:00" };
    const res = await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.equal(res.body.recipients, 2, "giulia e luca");
    assert.deepEqual(pushes.map((m) => m.token), ["tok-giulia"]);
    assert.equal(pushes[0].webpush.data.rsvp, "1");
});

test("/admin/remind: serata già vista o vuota -> niente", async () => {
    setupNotify();
    fsData["rooms/r1/weeks/w1"].status = "visto";
    const res = await post("/admin/remind", { roomId: "r1", weekId: "w1" }, { token: await signToken(claims(SUPER)), e: notifyEnv() });
    assert.deepEqual(res.body, { sent: 0, reason: "nothing" });
    assert.equal(pushes.length, 0);
});

// --- POST /admin/notify-status ----------------------------------------------------

test("/admin/notify-status: solo super admin; conteggi e scelte, mai i token", async () => {
    setupNotify();
    const e = notifyEnv();
    const no = await post("/admin/notify-status", { uids: ["marco"] }, { token: await signToken(), e });
    assert.equal(no.status, 403);
    const res = await post("/admin/notify-status", { uids: ["marco", "giulia", "luca"] }, { token: await signToken(claims(SUPER)), e });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.status, {
        marco: { devices: 2, film: true, date: true, seen: false },
        giulia: { devices: 1, film: false, date: true, seen: true },
        luca: { devices: 0, film: true, date: true, seen: false }
    });
    assert.ok(!JSON.stringify(res.body).includes("tok-"), "nessun token nella risposta");
});

test("/admin/notify-status: richieste non valide", async () => {
    setupNotify();
    const token = await signToken(claims(SUPER));
    const e = notifyEnv();
    assert.equal((await post("/admin/notify-status", { uids: "marco" }, { token, e })).status, 400);
    assert.equal((await post("/admin/notify-status", { uids: ["../x"] }, { token, e })).status, 400);
    assert.equal((await post("/admin/notify-status", { uids: Array.from({ length: 201 }, (_, i) => `u${i}`) }, { token, e })).status, 400);
    assert.deepEqual((await post("/admin/notify-status", { uids: [] }, { token, e })).body, { status: {} });
});

// --- Spostare una serata confermata (/alt, /notify "alt") e conteggio dei già visto ---------------------

const asUser = async (sub) => signToken(claims({ sub, user_id: sub }));

// Serata confermata di Fabio (proposer): Fabio e Marco ci sono, Giulia non riesce e propone venerdì 18 alle 21:30, Luca non ha risposto.
function setupAlt() {
    setupNotify();
    fsData["rooms/r1"].admins = ["luca"];
    fsData["rooms/r1/weeks/w1"] = {
        ...fsData["rooms/r1/weeks/w1"], dateStatus: "confermata",
        altDate: "2026-12-18", altTime: "21:30", altBy: "giulia"
    };
    fsData["users/giulia"] = { name: "Giulia" };
    fsData["users/utente-123/notifications/settings"] = { film: true, date: true, seen: false, tokens: ["tok-fabio"] };
    fsData["rooms/r1/weeks/w1/rsvp/utente-123"] = { answer: "si", date: "2026-12-17", time: "21:00" };
    fsData["rooms/r1/weeks/w1/rsvp/marco"] = { answer: "si", date: "2026-12-17", time: "21:00" };
    fsData["rooms/r1/weeks/w1/rsvp/giulia"] = { answer: "no", date: "2026-12-17", time: "21:00", reason: "data" };
}
const altAnswer = (uid, answer) => { fsData[`rooms/r1/weeks/w1/altRsvp/${uid}`] = { answer, date: "2026-12-18", time: "21:30" }; };
const altCheck = (sub, e, extra = {}) => asUser(sub).then((token) => post("/alt", { roomId: "r1", weekId: "w1", action: "check", ...extra }, { token, e }));

test("/notify alt: la proposta la sa solo chi aveva detto 'Ci sono', una volta sola e solo da chi l'ha fatta", async () => {
    setupAlt();
    const e = notifyEnv();
    const res = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["alt"] }, { token: await asUser("giulia"), e });
    assert.equal(res.status, 200);
    const tokens = pushes.map((m) => m.token).sort();
    assert.deepEqual(tokens, ["tok-fabio", "tok-marco-1", "tok-marco-2"], "Fabio e Marco, non Giulia né Luca");
    const data = pushes[0].webpush.data;
    assert.equal(data.title, "🔄 Giulia propone di spostare la serata a venerdì 18 dicembre alle 21:30");
    assert.equal(data.body, "Ti va bene? · «Dune» · Amici");
    assert.ok(!data.rsvp, "niente pulsanti: si risponde dall'app");
    pushes = [];
    await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["alt"] }, { token: await asUser("giulia"), e });
    assert.equal(pushes.length, 0, "la stessa proposta non si manda due volte");
    const other = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["alt"] }, { token: await asUser("marco"), e });
    assert.deepEqual(other.body, { sent: 0 }, "non la manda chi non l'ha proposta");
    const fake = await post("/notify", { roomId: "r1", weekId: "w1", kinds: ["moved"] }, { token: await asUser("giulia"), e });
    assert.equal(fake.status, 400, "'moved' e 'altno' non si chiedono dal sito");
});

test("/alt: aspetta chi non ha risposto; quando tutti quelli che c'erano accettano la serata si sposta e lo sanno tutti", async () => {
    setupAlt();
    const e = notifyEnv();
    altAnswer("marco", "si");
    const wait = await altCheck("marco", e);
    assert.deepEqual(wait.body, { ok: true, state: "waiting", yes: 1, no: 0, waiting: 1 });
    assert.equal(fsData["rooms/r1/weeks/w1"].eventDate, "2026-12-17", "non si sposta ancora");

    altAnswer("utente-123", "si");
    const done = await altCheck("utente-123", e);
    assert.equal(done.body.state, "moved");
    const week = fsData["rooms/r1/weeks/w1"];
    assert.deepEqual([week.eventDate, week.eventTime, week.altDate, week.altTime, week.altBy], ["2026-12-18", "21:30", "", "", ""]);
    assert.equal(week.dateStatus, "confermata", "resta confermata");
    for (const uid of ["utente-123", "marco", "giulia"]) {
        const r = fsData[`rooms/r1/weeks/w1/rsvp/${uid}`];
        assert.deepEqual([r.answer, r.date, r.time, r.reason], ["si", "2026-12-18", "21:30", undefined], `${uid}: 'Ci sono' sulla nuova data, senza vecchio motivo`);
    }
    assert.equal(fsData["rooms/r1/weeks/w1/rsvp/luca"], undefined, "chi non aveva risposto non viene toccato");
    const tokens = pushes.map((m) => m.token).sort();
    assert.deepEqual(tokens, ["tok-giulia", "tok-marco-1", "tok-marco-2"], "a tutti tranne chi ha fatto l'ultima risposta");
    assert.equal(pushes[0].webpush.data.title, "📅 Serata spostata: venerdì 18 dicembre alle 21:30");
    assert.equal(pushes[0].webpush.data.silent, "0");

    pushes = [];
    const again = await altCheck("marco", e);
    assert.deepEqual(again.body, { ok: true, state: "none" }, "proposta chiusa: niente da rifare né da notificare");
    assert.equal(pushes.length, 0);
});

test("/alt: se uno dei presenti rifiuta non si sposta; lo sanno solo chi ha proposto il film e gli admin, una volta sola", async () => {
    setupAlt();
    fsData["users/luca/notifications/settings"] = { film: true, date: true, seen: false, tokens: ["tok-luca"] };
    fsData["rooms/r1/weeks/w1/rsvp/luca"] = { answer: "si", date: "2026-12-17", time: "21:00" };
    const e = notifyEnv();
    altAnswer("utente-123", "si");
    altAnswer("marco", "no");
    const res = await altCheck("marco", e);
    assert.equal(res.body.state, "disputed");
    assert.deepEqual([res.body.yes, res.body.no, res.body.waiting], [1, 1, 1], "Fabio sì, Marco no, Luca non ha ancora risposto");
    assert.equal(fsData["rooms/r1/weeks/w1"].eventDate, "2026-12-17", "non si sposta");
    assert.equal(fsData["rooms/r1/weeks/w1"].altDate, "2026-12-18", "la proposta resta aperta");
    assert.deepEqual(pushes.map((m) => m.token).sort(), ["tok-fabio", "tok-luca"], "Fabio (ha proposto il film) e Luca (admin)");
    assert.equal(pushes[0].webpush.data.title, "⚠️ Spostamento a venerdì 18 dicembre alle 21:30: qualcuno non può");
    pushes = [];
    await altCheck("luca", e);
    assert.equal(pushes.length, 0, "una volta sola per proposta");
});

test("/alt: decide chi ha proposto il film, un admin o il super admin; un altro membro no", async () => {
    setupAlt();
    const e = notifyEnv({ SUPER_ADMIN_EMAIL: "capo@example.com" });
    altAnswer("utente-123", "si");
    altAnswer("marco", "no");
    const denied = await asUser("marco").then((token) => post("/alt", { roomId: "r1", weekId: "w1", action: "decide", decision: "move" }, { token, e }));
    assert.equal(denied.status, 403);
    assert.equal(fsData["rooms/r1/weeks/w1"].eventDate, "2026-12-17");

    const keep = await asUser("luca").then((token) => post("/alt", { roomId: "r1", weekId: "w1", action: "decide", decision: "keep" }, { token, e }));
    assert.equal(keep.body.state, "kept");
    assert.deepEqual([fsData["rooms/r1/weeks/w1"].eventDate, fsData["rooms/r1/weeks/w1"].altDate, fsData["rooms/r1/weeks/w1"].altBy], ["2026-12-17", "", ""], "admin: resta la data vecchia");
    assert.equal(fsData["rooms/r1/weeks/w1/rsvp/marco"].date, "2026-12-17", "le risposte restano come erano");

    // Seconda proposta, stavolta decide chi ha proposto il film: sposta anche con un rifiuto.
    Object.assign(fsData["rooms/r1/weeks/w1"], { altDate: "2026-12-19", altTime: "20:00", altBy: "giulia" });
    fsData["rooms/r1/weeks/w1/altRsvp/marco"] = { answer: "no", date: "2026-12-19", time: "20:00" };
    const move = await post("/alt", { roomId: "r1", weekId: "w1", action: "decide", decision: "move" }, { token: await signToken(), e });
    assert.equal(move.body.state, "moved");
    assert.deepEqual([fsData["rooms/r1/weeks/w1"].eventDate, fsData["rooms/r1/weeks/w1"].eventTime], ["2026-12-19", "20:00"]);
    assert.equal(fsData["rooms/r1/weeks/w1/rsvp/marco"].answer, "si", "chi c'era resta 'Ci sono' sulla nuova data, come prevede la regola");
});

test("/alt: nessuno aveva detto 'Ci sono' -> decide chi ha proposto il film; richieste non valide", async () => {
    setupAlt();
    delete fsData["rooms/r1/weeks/w1/rsvp/utente-123"];
    delete fsData["rooms/r1/weeks/w1/rsvp/marco"];
    const e = notifyEnv();
    const res = await altCheck("giulia", e);
    assert.equal(res.body.state, "nobody");
    assert.equal(fsData["rooms/r1/weeks/w1"].eventDate, "2026-12-17");
    assert.deepEqual(pushes.map((m) => m.token), ["tok-fabio"], "lo sa chi ha proposto il film");

    const stranger = await altCheck("estraneo", e);
    assert.equal(stranger.status, 403);
    const bad = await asUser("marco").then((token) => post("/alt", { roomId: "r1", weekId: "w1", action: "boh" }, { token, e }));
    assert.equal(bad.status, 400);
    const noDecision = await asUser("luca").then((token) => post("/alt", { roomId: "r1", weekId: "w1", action: "decide" }, { token, e }));
    assert.equal(noDecision.status, 400);
    const unauth = await post("/alt", { roomId: "r1", weekId: "w1", action: "check" }, { e });
    assert.equal(unauth.status, 401);
    const get = await call("/alt", { token: await signToken() });
    assert.equal(get.status, 405);

    fsData["rooms/r1/weeks/w1"].dateStatus = "proposta";
    const notConfirmed = await altCheck("marco", e);
    assert.deepEqual(notConfirmed.body, { ok: true, state: "none" }, "si sposta solo una serata già confermata");
});

test("/seen-count: solo un numero, da liste condivise e voti 'già visto', senza chi chiede e senza doppi", async () => {
    setupAlt();
    const e = notifyEnv();
    fsData["users/marco"] = { name: "Marco", shareSeen: true };
    fsData["users/marco/watchlist/603"] = { title: "Matrix", seen: true };
    fsData["users/giulia"] = { name: "Giulia", shareSeen: false };             // non condivide: la sua lista non si guarda
    fsData["users/giulia/watchlist/603"] = { title: "Matrix", seen: true };
    fsData["users/luca"] = { name: "Luca", shareSeen: true };
    fsData["users/luca/watchlist/603"] = { title: "Matrix", seen: false };     // condivide ma non l'ha visto
    fsData["users/utente-123"] = { name: "Fabio", shareSeen: true };
    fsData["users/utente-123/watchlist/603"] = { title: "Matrix", seen: true };  // chi chiede non si conta
    const token = await signToken();
    const listOnly = await post("/seen-count", { roomId: "r1", tmdbId: 603 }, { token, e });
    assert.deepEqual(listOnly.body, { count: 1 }, "solo Marco");

    fsData["rooms/r1/weeks/w1/rsvp/luca"] = { answer: "no", date: "2026-12-17", time: "21:00", reason: "visto" };
    fsData["rooms/r1/weeks/w1/rsvp/marco"] = { answer: "forse", date: "2026-12-17", time: "21:00", reason: "visto" };   // già contato dalla lista
    fsData["rooms/r1/weeks/w1/rsvp/giulia"] = { answer: "si", date: "2026-12-17", time: "21:00", reason: "visto" };    // un "sì" non conta come già visto
    const both = await post("/seen-count", { roomId: "r1", weekId: "w1", tmdbId: 603 }, { token, e });
    assert.deepEqual(both.body, { count: 2 }, "Marco una volta sola, più Luca dal voto");
    const votesOnly = await post("/seen-count", { roomId: "r1", weekId: "w1" }, { token, e });
    assert.deepEqual(votesOnly.body, { count: 2 });
    assert.ok(!JSON.stringify(both.body).includes("marco"), "mai i nomi");
});

test("/seen-count: non membri 403, richieste non valide 400, senza token 401", async () => {
    setupAlt();
    const e = notifyEnv();
    assert.equal((await post("/seen-count", { roomId: "r1", tmdbId: 603 }, { token: await asUser("estraneo"), e })).status, 403);
    const token = await signToken();
    for (const body of [{}, { roomId: "r1" }, { roomId: "r1", tmdbId: "603" }, { roomId: "r1", tmdbId: -1 }, { roomId: "r/1", tmdbId: 603 }, { roomId: "r1", weekId: "a/b" }]) {
        assert.equal((await post("/seen-count", body, { token, e })).status, 400, JSON.stringify(body));
    }
    assert.equal((await post("/seen-count", { roomId: "r1", tmdbId: 603 }, { e })).status, 401);
    assert.equal((await post("/seen-count", { roomId: "nessuna", tmdbId: 603 }, { token, e })).status, 404);
});
