// Servizio intermedio del Cineclub su Cloudflare Workers.
//
// Il sito non parla mai direttamente con TMDB: chiama questo Worker, che aggiunge il token TMDB
// (tenuto solo come segreto su Cloudflare) e restituisce pochi dati già puliti.
//
// Si incolla così com'è nell'editor web di Cloudflare: un solo file, modulo ES, nessuna dipendenza.
//
// Configurazione (pannello Cloudflare, Settings > Variables and Secrets):
//   TMDB_READ_TOKEN      segreto: il "Read Access Token" di TMDB (mai nel repo, mai in chat)
//   FIREBASE_PROJECT_ID  variabile: cineclub-basito
//   ALLOWED_ORIGINS      variabile: https://fabiosposato.github.io (più, per le prove, http://localhost:8000),
//                        separati da virgola
//
// Endpoint di questa fase:
//   GET /                pubblico: dice solo che il servizio risponde (per la prova dal browser)
//   GET /search?q=       cerca film su TMDB (massimo 8)
//   GET /movie/:id       dettagli di un film
//   GET /recommendations?ids=1,2,3   film consigliati da TMDB per quei film (massimo 5 id), uniti,
//                                    senza i film della stessa saga
//
// Ogni richiesta (tranne GET /) porta "Authorization: Bearer <ID token Firebase>".
// Errori: JSON { "error": codice } con lo stato HTTP giusto.

const TMDB_API = "https://api.themoviedb.org/3";
const GOOGLE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const SEARCH_TTL = 600;          // 10 minuti
const DETAILS_TTL = 86400;       // 24 ore
const MAX_SEARCH_RESULTS = 8;
const MAX_CAST = 5;
const MAX_REC_SOURCES = 5;
const MAX_REC_RESULTS = 20;
const CLOCK_SKEW = 60;           // secondi di tolleranza sugli orologi

// Stessa regola di firestore.rules: solo percorsi TMDB, mai un indirizzo qualsiasi.
const POSTER_PATH_RE = /^\/[A-Za-z0-9_-]{5,60}\.(jpg|png)$/;

// Unico export: Cloudflare tratta ogni altro export come un punto d'ingresso.
export default {
    async fetch(request, env, ctx) {
        return handleRequest(request, env, ctx);
    }
};

async function handleRequest(request, env, ctx) {
    const origin = request.headers.get("Origin");
    const allowed = allowedOrigins(env);

    // Una pagina di un altro sito non riceve risposte. Le richieste senza Origin (per esempio
    // l'indirizzo aperto a mano nel browser) passano, ma servono comunque il token.
    if (origin && !allowed.includes(origin)) {
        return json({ error: "forbidden_origin" }, 403);
    }
    const cors = origin ? corsHeaders(origin) : {};

    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "86400" } });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
        if (path === "/") {
            if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, cors);
            return json({ ok: true, service: "cineclub" }, 200, cors);
        }

        const isSearch = path === "/search";
        const isRecs = path === "/recommendations";
        const movieMatch = path.match(/^\/movie\/([^/]+)$/);
        if (!isSearch && !isRecs && !movieMatch) return json({ error: "not_found" }, 404, cors);
        if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, cors);

        const user = await verifyFirebaseToken(request.headers.get("Authorization"), env);
        if (!user) return json({ error: "unauthorized" }, 401, cors);

        if (isSearch) return await searchMovies(url, request, env, ctx, cors);
        if (isRecs) return await recommendations(url, request, env, ctx, cors);
        return await movieDetails(movieMatch[1], request, env, ctx, cors);
    } catch (err) {
        if (err instanceof HttpError) return json({ error: err.code }, err.status, cors);
        console.error("Errore imprevisto:", err && err.message);
        return json({ error: "upstream" }, 502, cors);
    }
}

// ---------------------------------------------------------------------------
// Risposte e CORS
// ---------------------------------------------------------------------------

class HttpError extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
        this.code = code;
    }
}

function json(body, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            // Le risposte passano dal token: niente cache nel browser o nei proxy.
            "Cache-Control": "no-store",
            ...extraHeaders
        }
    });
}

function allowedOrigins(env) {
    return String(env.ALLOWED_ORIGINS || "")
        .split(",")
        .map((o) => o.trim().replace(/\/+$/, ""))
        .filter(Boolean);
}

function corsHeaders(origin) {
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Vary": "Origin"
    };
}

// ---------------------------------------------------------------------------
// Verifica dell'ID token Firebase (RS256, WebCrypto, nessuna libreria)
// ---------------------------------------------------------------------------

// Chiavi pubbliche Google, tenute in memoria finché il loro Cache-Control lo consente.
const keyCache = { keys: null, expiresAt: 0, fetchedAt: 0 };

async function googleKeys(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && keyCache.keys && now < keyCache.expiresAt) return keyCache.keys;

    const response = await fetch(GOOGLE_JWKS_URL);
    if (!response.ok) throw new HttpError(502, "upstream");
    const body = await response.json();
    const keys = new Map();
    for (const jwk of body.keys || []) {
        if (!jwk.kid || jwk.kty !== "RSA") continue;
        const key = await crypto.subtle.importKey(
            "jwk",
            { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"]
        );
        keys.set(jwk.kid, key);
    }
    const maxAge = Number((response.headers.get("Cache-Control") || "").match(/max-age=(\d+)/)?.[1] || 3600);
    keyCache.keys = keys;
    keyCache.fetchedAt = now;
    keyCache.expiresAt = now + Math.min(maxAge, 6 * 3600) * 1000;
    return keys;
}

function base64UrlToBytes(text) {
    const base64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function decodeJsonPart(part) {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part)));
}

// Restituisce { uid } se il token è valido, altrimenti null. Non registra mai il token.
async function verifyFirebaseToken(authorization, env) {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization || "");
    if (!match) return null;
    const projectId = env.FIREBASE_PROJECT_ID;
    if (!projectId) {
        console.error("Manca la variabile FIREBASE_PROJECT_ID");
        return null;
    }

    const [headerPart, payloadPart, signaturePart] = match[1].split(".");
    let header, payload;
    try {
        header = decodeJsonPart(headerPart);
        payload = decodeJsonPart(payloadPart);
    } catch {
        return null;
    }
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

    let keys = await googleKeys();
    let key = keys.get(header.kid);
    // Google ruota le chiavi: se il kid è nuovo, riscarico (al massimo una volta al minuto).
    if (!key && Date.now() - keyCache.fetchedAt > 60000) {
        keys = await googleKeys(true);
        key = keys.get(header.kid);
    }
    if (!key) return null;

    let valid = false;
    try {
        valid = await crypto.subtle.verify(
            "RSASSA-PKCS1-v1_5",
            key,
            base64UrlToBytes(signaturePart),
            new TextEncoder().encode(`${headerPart}.${payloadPart}`)
        );
    } catch {
        return null;
    }
    if (!valid) return null;

    const now = Math.floor(Date.now() / 1000);
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (payload.aud !== projectId) return null;
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    if (typeof payload.iat !== "number" || payload.iat > now + CLOCK_SKEW) return null;
    if (typeof payload.auth_time === "number" && payload.auth_time > now + CLOCK_SKEW) return null;
    if (typeof payload.sub !== "string" || payload.sub.length === 0 || payload.sub.length > 128) return null;

    return { uid: payload.sub };
}

// ---------------------------------------------------------------------------
// TMDB
// ---------------------------------------------------------------------------

async function tmdb(env, pathAndQuery) {
    if (!env.TMDB_READ_TOKEN) {
        console.error("Manca il segreto TMDB_READ_TOKEN");
        throw new HttpError(502, "upstream");
    }
    let response;
    try {
        response = await fetch(`${TMDB_API}${pathAndQuery}`, {
            headers: { Authorization: `Bearer ${env.TMDB_READ_TOKEN}`, Accept: "application/json" }
        });
    } catch {
        throw new HttpError(502, "upstream");
    }
    if (response.status === 404) throw new HttpError(404, "not_found");
    if (!response.ok) {
        // Solo lo stato: niente intestazioni né corpo, che potrebbero contenere dettagli della richiesta.
        console.error(`TMDB ha risposto ${response.status} a ${pathAndQuery.split("?")[0]}`);
        throw new HttpError(502, "upstream");
    }
    return response.json();
}

function yearOf(date) {
    const year = /^(\d{4})/.exec(date || "")?.[1];
    return year ? Number(year) : null;
}

function cleanPosterPath(path) {
    return typeof path === "string" && POSTER_PATH_RE.test(path) ? path : "";
}

function cleanText(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// Cache di Cloudflare: si salva solo il risultato già pulito, con una chiave che non contiene
// il token. Nell'editor web e nelle anteprime di Cloudflare la cache non fa nulla: va bene così.
async function cached(request, ctx, cacheKeyPath, ttl, produce) {
    const cache = globalThis.caches?.default;
    const key = new Request(new URL(cacheKeyPath, request.url).toString(), { method: "GET" });
    if (cache) {
        try {
            const hit = await cache.match(key);
            if (hit) return await hit.json();
        } catch { /* cache non disponibile: si va su TMDB */ }
    }
    const data = await produce();
    if (cache) {
        const stored = new Response(JSON.stringify(data), {
            headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttl}` }
        });
        const put = cache.put(key, stored).catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put);
        else await put;
    }
    return data;
}

async function searchMovies(url, request, env, ctx, cors) {
    const q = (url.searchParams.get("q") || "").trim().replace(/\s+/g, " ");
    // eslint-disable-next-line no-control-regex
    if (q.length < 2 || q.length > 100 || /[\u0000-\u001f\u007f]/.test(q)) {
        throw new HttpError(400, "bad_request");
    }
    const keyPath = `/__cache/search?q=${encodeURIComponent(q.toLowerCase())}`;
    const results = await cached(request, ctx, keyPath, SEARCH_TTL, async () => {
        const params = new URLSearchParams({ query: q, language: "it-IT", include_adult: "false", page: "1" });
        const data = await tmdb(env, `/search/movie?${params}`);
        return (data.results || [])
            .filter((m) => Number.isInteger(m.id) && m.id > 0 && !m.adult)
            .slice(0, MAX_SEARCH_RESULTS)
            .map((m) => ({
                id: m.id,
                title: cleanText(m.title, 200) || cleanText(m.original_title, 200),
                originalTitle: cleanText(m.original_title, 200),
                year: yearOf(m.release_date),
                posterPath: cleanPosterPath(m.poster_path)
            }));
    });
    return json({ results }, 200, cors);
}

async function movieDetails(rawId, request, env, ctx, cors) {
    if (!/^\d{1,10}$/.test(rawId) || Number(rawId) < 1 || Number(rawId) > 2147483647) {
        throw new HttpError(400, "bad_request");
    }
    const id = Number(rawId);
    const movie = await cached(request, ctx, `/__cache/movie/${id}`, DETAILS_TTL, async () => {
        const it = await tmdb(env, `/movie/${id}?language=it-IT&append_to_response=credits`);
        let overview = cleanText(it.overview, 3000);
        let overviewLang = overview ? "it" : null;
        if (!overview) {
            try {
                const en = await tmdb(env, `/movie/${id}?language=en-US`);
                overview = cleanText(en.overview, 3000);
                overviewLang = overview ? "en" : null;
            } catch { /* senza trama */ }
        }
        const crew = it.credits?.crew || [];
        const cast = (it.credits?.cast || [])
            .slice()
            .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
            .slice(0, MAX_CAST)
            .map((p) => cleanText(p.name, 100))
            .filter(Boolean);
        return {
            id,
            title: cleanText(it.title, 200) || cleanText(it.original_title, 200),
            originalTitle: cleanText(it.original_title, 200),
            year: yearOf(it.release_date),
            runtime: Number.isInteger(it.runtime) && it.runtime > 0 ? it.runtime : null,
            genres: (it.genres || []).map((g) => cleanText(g.name, 30)).filter(Boolean),
            director: crew.filter((p) => p.job === "Director").map((p) => cleanText(p.name, 100)).filter(Boolean).join(", "),
            cast,
            tagline: cleanText(it.tagline, 300),
            overview,
            overviewLang,
            posterPath: cleanPosterPath(it.poster_path)
        };
    });
    return json({ movie }, 200, cors);
}

// Generi di TMDB in italiano (id -> nome), tenuti in cache 24 ore. Se TMDB non risponde, niente generi.
async function genreNames(request, env, ctx) {
    try {
        const list = await cached(request, ctx, "/__cache/genres-it", DETAILS_TTL, async () => {
            const data = await tmdb(env, "/genre/movie/list?language=it-IT");
            return (data.genres || [])
                .filter((g) => Number.isInteger(g.id))
                .map((g) => ({ id: g.id, name: cleanText(g.name, 30) }))
                .filter((g) => g.name);
        });
        return new Map(list.map((g) => [g.id, g.name]));
    } catch {
        return new Map();
    }
}

// Raccomandazioni di TMDB per un film, già pulite, in cache 24 ore.
function recommendationsFor(id, request, env, ctx) {
    return cached(request, ctx, `/__cache/rec/${id}`, DETAILS_TTL, async () => {
        let data;
        try {
            data = await tmdb(env, `/movie/${id}/recommendations?language=it-IT&page=1`);
        } catch (err) {
            if (err instanceof HttpError && err.code === "not_found") return [];
            throw err;
        }
        return (data.results || [])
            .filter((m) => Number.isInteger(m.id) && m.id > 0 && !m.adult)
            .map((m) => ({
                id: m.id,
                title: cleanText(m.title, 200) || cleanText(m.original_title, 200),
                originalTitle: cleanText(m.original_title, 200),
                year: yearOf(m.release_date),
                posterPath: cleanPosterPath(m.poster_path),
                genreIds: (m.genre_ids || []).filter(Number.isInteger).slice(0, 5),
                voteAverage: typeof m.vote_average === "number" ? Math.round(m.vote_average * 10) / 10 : 0,
                voteCount: Number.isInteger(m.vote_count) ? m.vote_count : 0
            }));
    });
}

// Gli altri film della stessa saga (collezione TMDB) di un film, in cache 24 ore. Se il film non fa
// parte di una saga, o TMDB non risponde, nessuno.
async function sagaOf(id, request, env, ctx) {
    try {
        return await cached(request, ctx, `/__cache/saga/${id}`, DETAILS_TTL, async () => {
            const movie = await tmdb(env, `/movie/${id}`);
            const collectionId = movie.belongs_to_collection?.id;
            if (!Number.isInteger(collectionId)) return [];
            const collection = await tmdb(env, `/collection/${collectionId}`);
            return (collection.parts || []).map((p) => p.id).filter(Number.isInteger);
        });
    } catch {
        return [];
    }
}

// Unisce i consigliati di TMDB per i film dell'utente. Toglie i film di partenza, quelli della stessa
// saga (i sequel non sono consigli utili) e quelli senza copertina. Ordine: prima i film consigliati da
// più film dell'utente; poi, a turno, i migliori di ciascun film nell'ordine di TMDB, così un film con
// tanti consigli molto votati non si prende tutti i posti. Massimo 20; le esclusioni della stanza le
// fa il sito.
async function recommendations(url, request, env, ctx, cors) {
    const raw = (url.searchParams.get("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (raw.length === 0 || raw.length > MAX_REC_SOURCES || raw.some((s) => !/^\d{1,10}$/.test(s))) {
        throw new HttpError(400, "bad_request");
    }
    const ids = [...new Set(raw.map(Number))];
    if (ids.some((id) => id < 1 || id > 2147483647)) throw new HttpError(400, "bad_request");

    const [genres, sagas, ...results] = await Promise.all([
        genreNames(request, env, ctx),
        Promise.all(ids.map((id) => sagaOf(id, request, env, ctx))),
        ...ids.map((id) => recommendationsFor(id, request, env, ctx).then(
            (list) => ({ ok: true, list }),
            (err) => ({ ok: false, err })
        ))
    ]);
    // Se TMDB fallisce per tutti i film, errore; se fallisce per qualcuno, si usa il resto.
    if (results.every((r) => !r.ok)) {
        const err = results[0].err;
        throw err instanceof HttpError ? err : new HttpError(502, "upstream");
    }

    const skip = new Set([...ids, ...sagas.flat()]);
    const merged = new Map();
    const perSource = results.map((r, i) => {
        if (!r.ok) return [];
        const list = [];
        r.list.forEach((m, rank) => {
            if (skip.has(m.id) || !m.posterPath) return;
            const entry = merged.get(m.id) || { ...m, because: [], bestRank: rank };
            if (!entry.because.includes(ids[i])) entry.because.push(ids[i]);
            entry.bestRank = Math.min(entry.bestRank, rank);
            merged.set(m.id, entry);
            list.push(entry);
        });
        return list;
    });

    // Prima i consigliati da più film, poi a turno da ciascun film.
    const ordered = [...merged.values()]
        .filter((m) => m.because.length > 1)
        .sort((a, b) => (b.because.length - a.because.length) || (a.bestRank - b.bestRank) || (b.voteAverage - a.voteAverage));
    const used = new Set(ordered.map((m) => m.id));
    const cursors = perSource.map(() => 0);
    let added = true;
    while (added && ordered.length < MAX_REC_RESULTS) {
        added = false;
        perSource.forEach((list, i) => {
            while (cursors[i] < list.length && used.has(list[cursors[i]].id)) cursors[i]++;
            if (cursors[i] < list.length && ordered.length < MAX_REC_RESULTS) {
                ordered.push(list[cursors[i]]);
                used.add(list[cursors[i]].id);
                added = true;
            }
        });
    }

    const items = ordered
        .slice(0, MAX_REC_RESULTS)
        .map((m) => ({
            tmdbId: m.id,
            title: m.title,
            originalTitle: m.originalTitle,
            year: m.year,
            posterPath: m.posterPath,
            genres: m.genreIds.map((g) => genres.get(g)).filter(Boolean).slice(0, 5),
            because: m.because,
            voteAverage: m.voteAverage,
            voteCount: m.voteCount
        }));
    return json({ items }, 200, cors);
}
