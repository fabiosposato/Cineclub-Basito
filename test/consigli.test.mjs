// Test della logica dei consigli: node --test test/consigli.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    normalizeTitle, unlockingWeeks, sourceIds, exclusionsFor, isExcluded, pickRecommendations, becauseText
} from "../js/consigli-logica.js";

const MONDAY = "2026-12-07";
const ME = "io";

test("normalizeTitle: minuscolo, senza accenti, punteggiatura e spazi doppi", () => {
    assert.equal(normalizeTitle("L'Ultimo  Samurai!"), "l ultimo samurai");
    assert.equal(normalizeTitle("Amélie"), "amelie");
    assert.equal(normalizeTitle("  Così è (se vi pare)  "), "cosi e se vi pare");
    assert.equal(normalizeTitle("Spider-Man: No Way Home"), "spider man no way home");
    assert.equal(normalizeTitle("2001: Odissea nello spazio"), "2001 odissea nello spazio");
    assert.equal(normalizeTitle("Léon"), normalizeTitle("leon"));
    assert.equal(normalizeTitle(""), "");
    assert.equal(normalizeTitle(null), "");
});

function week(id, extra) {
    return { id, startDate: "2026-11-02", proposerUid: ME, status: "visto", movieTitle: `Film ${id}`, tmdbId: 100 + id, ...extra };
}

test("soglia: contano solo i miei film, visti, di settimane passate, con tmdbId", () => {
    const weeks = [
        week(1, { startDate: "2026-11-02" }),
        week(2, { startDate: "2026-11-09" }),
        week(3, { startDate: MONDAY }),                       // settimana corrente: no
        week(4, { status: "in_programma" }),                  // non visto: no
        week(5, { proposerUid: "altro" }),                    // di un altro: no
        week(6, { tmdbId: null }),                            // titolo libero: no
        week(7, { tmdbId: undefined }),                       // settimana vecchia: no
        week(8, { startDate: "2026-12-14" })                  // futura: no
    ];
    const unlocking = unlockingWeeks(weeks, ME, MONDAY);
    assert.deepEqual(unlocking.map((w) => w.id), [2, 1], "dal più recente");
});

test("sourceIds: gli ultimi 5, senza doppioni", () => {
    const weeks = Array.from({ length: 7 }, (_, i) => week(i, { startDate: `2026-10-${String(10 + i).padStart(2, "0")}` }));
    weeks.push(week(9, { startDate: "2026-11-30", tmdbId: 106 }));   // stesso film della settimana 6
    const ids = sourceIds(unlockingWeeks(weeks, ME, MONDAY));
    assert.deepEqual(ids, [106, 105, 104, 103, 102]);
});

test("esclusioni: ogni film della stanza, per id o per titolo normalizzato", () => {
    const weeks = [
        { movieTitle: "Dune", tmdbId: 438631, proposerUid: "altro", status: "in_programma" },
        { movieTitle: "Il padrino", proposerUid: "altro", status: "da_proporre" },     // vecchia, senza id
        { movieTitle: "", status: "da_proporre" }
    ];
    const ex = exclusionsFor(weeks);
    assert.ok(isExcluded({ tmdbId: 438631, title: "Qualcosa" }, ex), "stesso id");
    assert.ok(isExcluded({ tmdbId: 238, title: "Il Padrino!", originalTitle: "The Godfather" }, ex), "stesso titolo");
    assert.ok(isExcluded({ tmdbId: 9, title: "Altro", originalTitle: "il padrino" }, ex), "titolo originale");
    assert.ok(!isExcluded({ tmdbId: 1, title: "Arrival", originalTitle: "Arrival" }, ex));
    assert.ok(!ex.titles.has(""), "le settimane vuote non escludono niente");
});

test("pickRecommendations: un film scelto da un altro sparisce e sale il successivo", () => {
    const candidates = [1, 2, 3, 4, 5].map((n) => ({ tmdbId: n, title: `C${n}`, originalTitle: `C${n}` }));
    assert.deepEqual(pickRecommendations(candidates, []).map((c) => c.tmdbId), [1, 2, 3]);
    const weeks = [{ movieTitle: "C2", tmdbId: 2, proposerUid: "marco" }];
    assert.deepEqual(pickRecommendations(candidates, weeks).map((c) => c.tmdbId), [1, 3, 4]);
    assert.equal(pickRecommendations(candidates.slice(0, 2), weeks).length, 1, "meno di 3: il sito richiede di nuovo");
});

test("becauseText: i titoli dei film dell'utente che lo consigliano", () => {
    const unlocking = [week(1, { tmdbId: 10, movieTitle: "Dune" }), week(2, { tmdbId: 20, movieTitle: "Arrival" })];
    assert.equal(becauseText({ because: [10] }, unlocking), "Simile a «Dune»");
    assert.equal(becauseText({ because: [20, 10] }, unlocking), "Simile a «Arrival» e «Dune»");
    assert.equal(becauseText({ because: [99] }, unlocking), "");
});
