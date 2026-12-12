// Test della logica di "La mia lista": node --test test/lista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, rowsFromCsv, fileKind, letterboxdCsv, mergeAction, parseImportText, cleanLine, searchQueries, bestMatch, normTitle, toMarkSeenByClub, splitList, proposable, IMPORT_MAX, freeKey, FREE_KEY_RE, itemKey, clubSawItem } from "../js/lista-logica.js";

const titles = (text) => parseImportText(text).map((r) => [r.title, r.year]);

test("importa: elenchi puntati, numerati, caselle delle Note", () => {
    assert.deepEqual(titles(`Film da vedere:
- Heat
• Parasite
1. Dune
2) Alien
☐ Blade Runner
[x] Il sorpasso
✅ Arrival
◦ Her
* La La Land ✓`), [
        ["Heat", null], ["Parasite", null], ["Dune", null], ["Alien", null], ["Blade Runner", null],
        ["Il sorpasso", null], ["Arrival", null], ["Her", null], ["La La Land", null]
    ]);
});

test("importa: anni tra parentesi o separati; '2049' nel titolo resta", () => {
    const rows = parseImportText(`Heat (1995)
Dune [2021]
Alien - 1979
Psycho, 1960
Blade Runner 2049
1917
2001: Odissea nello spazio
Heat 1995`);
    assert.deepEqual(rows.map((r) => [r.title, r.year]), [
        ["Heat", 1995], ["Dune", 2021], ["Alien", 1979], ["Psycho", 1960],
        ["Blade Runner 2049", null], ["1917", null], ["2001: Odissea nello spazio", null], ["Heat 1995", null]
    ]);
    assert.equal(rows[4].alt, undefined, "2049 non è un anno plausibile");
    assert.deepEqual(rows[7].alt, { title: "Heat", year: 1995 }, "secondo tentativo senza l'anno");
});

test("importa: righe vuote, doppioni, virgolette, una riga con più titoli", () => {
    assert.deepEqual(titles("\n\n  «Heat»  \nheat\n\"Heat\"\n\nx\n"), [["Heat", null]]);
    assert.deepEqual(titles("Heat; Dune; Alien"), [["Heat", null], ["Dune", null], ["Alien", null]]);
    assert.deepEqual(titles("Heat, Dune, Alien"), [["Heat", null], ["Dune", null], ["Alien", null]]);
    assert.deepEqual(titles("C'era una volta in America, 1984"), [["C'era una volta in America", 1984]]);
    assert.deepEqual(parseImportText(null), []);
});

test("importa: al massimo IMPORT_MAX titoli e 100 caratteri per titolo", () => {
    const many = Array.from({ length: IMPORT_MAX + 20 }, (_, i) => `Film numero ${i}`).join("\n");
    assert.equal(parseImportText(many).length, IMPORT_MAX);
    assert.equal(parseImportText("a".repeat(300))[0].title.length, 100);
});

test("normTitle: accenti, maiuscole, articoli, punteggiatura", () => {
    assert.equal(normTitle("Il Padrino"), normTitle("padrino"));
    assert.equal(normTitle("L'Été"), normTitle("ete"));
    assert.equal(normTitle("The Matrix"), normTitle("Matrix"));
    assert.equal(normTitle("Fast & Furious"), "fast and furious");
});

test("bestMatch: anno, titolo identico, primo risultato", () => {
    const results = [
        { title: "Dune", year: 2021 }, { title: "Dune", year: 1984 }, { title: "Dune: Parte due", year: 2024 }
    ];
    assert.equal(bestMatch(results, { title: "Dune", year: 1984 }), 1);
    assert.equal(bestMatch(results, { title: "Dune", year: 1985 }), 1, "anno vicino");
    assert.equal(bestMatch(results, { title: "Dune parte due", year: null }), 2, "titolo identico a meno della punteggiatura");
    assert.equal(bestMatch(results, { title: "Dune il ritorno", year: null }), 0, "niente identico: il primo");
    assert.equal(bestMatch([{ title: "Altro", originalTitle: "Other" }, { title: "Il padrino", originalTitle: "The Godfather" }], { title: "The Godfather" }), 1);
    assert.equal(bestMatch([], { title: "x" }), -1);
});

const ts = (n) => ({ toMillis: () => n });
const item = (id, extra = {}) => ({ tmdbId: id, title: `F${id}`, seen: false, manual: false, addedAt: ts(id), ...extra });

test("visti dal club: solo serate viste, non quelli sistemati a mano", () => {
    const weeks = [
        { status: "visto", tmdbId: 1 }, { status: "visto", tmdbId: 2 }, { status: "in_programma", tmdbId: 3 },
        { status: "visto", tmdbId: null }, { status: "visto" }
    ];
    const items = [item(1), item(2, { manual: true }), item(3), item(4), item(5, { seen: true })];
    assert.deepEqual(toMarkSeenByClub(items, weeks).map((i) => i.tmdbId), [1]);
});

test("splitList e proposable: ordine e film già in calendario esclusi", () => {
    const items = [item(1), item(3), item(2, { seen: true, seenAt: ts(5) }), item(4, { seen: true, seenAt: ts(9) })];
    const { toSee, seen } = splitList(items);
    assert.deepEqual(toSee.map((i) => i.tmdbId), [3, 1]);
    assert.deepEqual(seen.map((i) => i.tmdbId), [4, 2]);
    assert.deepEqual(proposable(items, [{ tmdbId: 3, status: "in_programma" }]).map((i) => i.tmdbId), [1]);
});

test("importa: checklist, spuntati e non spuntati", () => {
    const rows = parseImportText(`☑ Heat
☐ Dune
- [x] Alien
- [ ] Her
[X] Arrival (2016)
Parasite ✓
✅ Psycho
• Matrix
Il sorpasso`);
    assert.deepEqual(rows.map((r) => [r.title, r.year, r.checked]), [
        ["Heat", null, true], ["Dune", null, false], ["Alien", null, true], ["Her", null, false],
        ["Arrival", 2016, true], ["Parasite", null, true], ["Psycho", null, true], ["Matrix", null, null], ["Il sorpasso", null, null]
    ]);
});

test("titoli liberi: chiave stabile e valida per le regole", () => {
    assert.equal(freeKey("Il Sorpasso"), "t_sorpasso");
    assert.equal(freeKey("Il sorpasso", 1962), "t_sorpasso-1962");
    assert.equal(freeKey("L'Été meurtrier"), "t_ete-meurtrier");
    assert.equal(freeKey("Fast & Furious 7!"), "t_fast-and-furious-7");
    const jp = freeKey("千と千尋の神隠し");
    assert.match(jp, /^t_x[a-z0-9]+$/);
    assert.equal(jp, freeKey("千と千尋の神隠し"));
    for (const k of [freeKey("x".repeat(300), 2000), jp, freeKey("Il sorpasso", 1962)]) assert.match(k, FREE_KEY_RE);
    assert.equal(itemKey({ tmdbId: 603, title: "Matrix" }), "603");
    assert.equal(itemKey({ tmdbId: null, title: "Il sorpasso" }), "t_sorpasso");
});

test("titoli liberi: visti dal club e proponibili per titolo", () => {
    const weeks = [{ status: "visto", movieTitle: "Il Sorpasso" }, { status: "in_programma", movieTitle: "Amarcord" },
        { status: "visto", movieTitle: "Heat", tmdbId: 949 }];
    const items = [item(null, { title: "il sorpasso" }), item(null, { title: "Amarcord" }), item(null, { title: "Heat" }), item(null, { title: "Otto e mezzo" })];
    assert.deepEqual(toMarkSeenByClub(items, weeks).map((i) => i.title), ["il sorpasso"]);
    assert.equal(clubSawItem({ tmdbId: null, title: "Il sorpasso" }, weeks), true);
    assert.equal(clubSawItem({ tmdbId: null, title: "Heat" }, weeks), false, "serata con TMDB: non vale per i titoli liberi");
    assert.equal(clubSawItem({ tmdbId: 949, title: "x" }, weeks), true);
    assert.deepEqual(proposable(items, weeks).map((i) => i.title).sort(), ["Heat", "Otto e mezzo"], "già in calendario (anche a mano): esclusi");
});

const clean = (l) => { const c = cleanLine(l); return c && [c.title, c.year, c.checked]; };

test("pulizia: caselle di ogni tipo, anche attaccate al titolo", () => {
    assert.deepEqual(clean("[v]Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("[V] Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("[ ]Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("[]Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("[✓] Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("(x) Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("( ) Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("- [x] Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("* [ ] Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("☑️ Seven"), ["Seven", null, true], "con il selettore emoji invisibile");
    assert.deepEqual(clean("✔︎Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("☐Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("√ Seven"), ["Seven", null, true]);
});

test("pulizia: numeri, puntini, emoji davanti", () => {
    assert.deepEqual(clean("1.Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("12) Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("3 - Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("🎬 Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("👉🏻 Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("→ Seven"), ["Seven", null, null]);
    assert.deepEqual(clean("◦\tSeven"), ["Seven", null, null]);
});

test("pulizia: i titoli con numeri, parentesi e due punti restano interi", () => {
    assert.deepEqual(clean("300: L'alba di un impero"), ["300: L'alba di un impero", null, null]);
    assert.deepEqual(clean("2001: Odissea nello spazio"), ["2001: Odissea nello spazio", null, null]);
    assert.deepEqual(clean("(500) giorni insieme"), ["(500) giorni insieme", null, null]);
    assert.deepEqual(clean("[REC]"), ["[REC]", null, null]);
    assert.deepEqual(clean("8½"), ["8½", null, null]);
    assert.deepEqual(clean("Ocean's 8"), ["Ocean's 8", null, null]);
    assert.deepEqual(clean("1917"), ["1917", null, null]);
});

test("pulizia: in fondo spunte, parole, voti ed emoji", () => {
    assert.deepEqual(clean("Seven ✅"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven ✔️"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven [x]"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven (visto)"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven - visto"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven - già visto"), ["Seven", null, true]);
    assert.deepEqual(clean("Seven (da vedere)"), ["Seven", null, false]);
    assert.deepEqual(clean("Seven ★★★★"), ["Seven", null, null]);
    assert.deepEqual(clean("Seven 8/10"), ["Seven", null, null]);
    assert.deepEqual(clean("Seven (1995) ✅ 9/10"), ["Seven", 1995, true]);
    assert.deepEqual(clean("Seven 🔥"), ["Seven", null, null]);
});

test("pulizia: righe che non sono film", () => {
    assert.equal(cleanLine("Film da vedere:"), null);
    assert.equal(cleanLine("- [ ]"), null);
    assert.equal(cleanLine("✅"), null);
    assert.equal(cleanLine("------"), null);
    assert.equal(cleanLine("🎬🍿"), null);
});

test("ricerche di riserva: senza parentesi e prima del trattino", () => {
    assert.deepEqual(searchQueries("Seven"), ["Seven"]);
    assert.deepEqual(searchQueries("Seven (Fincher)"), ["Seven (Fincher)", "Seven"]);
    assert.deepEqual(searchQueries("Seven - consigliato da Marco"), ["Seven - consigliato da Marco", "Seven"]);
    assert.deepEqual(searchQueries("Seven [v]"), ["Seven [v]", "Seven"]);
    assert.ok(searchQueries("Amélie").includes("Amélie"));
});

test("importa: una checklist come la incolla il telefono", () => {
    const rows = parseImportText("Film\n[v]Seven\n[ ]Heat\n[v] Alien (1979)\n\u2028[ ] Dune\n\n✅ Her\n☐ Arrival");
    assert.deepEqual(rows.map((r) => [r.title, r.year, r.checked]), [
        ["Film", null, null], ["Seven", null, true], ["Heat", null, false], ["Alien", 1979, true],
        ["Dune", null, false], ["Her", null, true], ["Arrival", null, false]
    ]);
    assert.ok(rows.every((r) => Array.isArray(r.queries) && r.queries.length >= 1));
});

test("pulizia: croci e parentesi graffe o angolari", () => {
    assert.deepEqual(clean("✗ Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("✘Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("✖️ Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("{x} Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("<x> Seven"), ["Seven", null, true]);
    assert.deepEqual(clean("{ } Seven"), ["Seven", null, false]);
    assert.deepEqual(clean("Seven ✗"), ["Seven", null, true]);
    assert.deepEqual(clean("V per Vendetta"), ["V per Vendetta", null, null], "una lettera sola davanti non è una casella");
    assert.deepEqual(clean("❌ Seven"), ["Seven", null, null], "❌ è ambiguo: tolto ma non deciso");
});

// --- File di Letterboxd ---------------------------------------------------------------

test("CSV: virgolette, virgole, a capo, BOM e virgolette alla Letterboxd", () => {
    assert.deepEqual(parseCsv('\uFEFFa,b\n"x, y","z ""q"""\r\n"r\\"s",t\n\n'), [["a", "b"], ["x, y", 'z "q"'], ['r"s', "t"]]);
    assert.deepEqual(parseCsv('a\n"due\nrighe",b'), [["a"], ["due\nrighe", "b"]]);
});

test("file: tipo dal nome", () => {
    assert.equal(fileKind("watchlist.csv"), "tosee");
    assert.equal(fileKind("letterboxd-fabio-2026/watched.csv"), "seen");
    assert.equal(fileKind("diary.csv"), "seen");
    assert.equal(fileKind("ratings.csv"), "seen");
    assert.equal(fileKind("cineclub-da-vedere.csv"), "tosee");
    assert.equal(fileKind("lists/preferiti.csv"), "unknown");
});

test("file: export di Letterboxd (watchlist e watched)", () => {
    const wl = rowsFromCsv("watchlist.csv", 'Date,Name,Year,Letterboxd URI\n2024-01-02,Seven,1995,https://boxd.it/x\n2024-01-03,"Crouching Tiger, Hidden Dragon",2000,https://boxd.it/y\n2024-01-03,Seven,1995,https://boxd.it/x\n');
    assert.equal(wl.kind, "tosee");
    assert.deepEqual(wl.items.map((r) => [r.title, r.year, r.checked]), [["Seven", 1995, false], ["Crouching Tiger, Hidden Dragon", 2000, false]]);
    assert.deepEqual(wl.items[0].queries, ["Seven"]);
    const w = rowsFromCsv("watched.csv", "Date,Name,Year,Letterboxd URI\n2024-01-02,Heat,1995,u\n");
    assert.deepEqual(w.items.map((r) => [r.title, r.year, r.checked]), [["Heat", 1995, true]]);
});

test("file: lista di Letterboxd con righe prima dell'intestazione", () => {
    const text = 'Letterboxd list export v7\nDate,Name,Tags,URL,Description\n2024-01-01,Preferiti,,https://boxd.it/l,\n\nPosition,Name,Year,URL,Description\n1,Alien,1979,u,\n2,Her,2013,u,\n';
    const r = rowsFromCsv("lists/preferiti.csv", text);
    assert.equal(r.kind, "unknown");
    assert.ok(r.items.some((i) => i.title === "Alien" && i.year === 1979));
});

test("file: il nostro export (tmdbID) torna indietro esatto; file senza titoli", () => {
    const csv = letterboxdCsv([
        { tmdbId: 807, title: "Seven", year: 1995 },
        { tmdbId: null, title: 'Il "mio" film, bello', year: null }
    ]);
    assert.equal(csv, 'tmdbID,Title,Year\n807,Seven,1995\n,"Il \\"mio\\" film, bello",\n');
    const back = rowsFromCsv("cineclub-visti.csv", csv);
    assert.deepEqual(back.items.map((r) => [r.tmdbId, r.title, r.year, r.checked]), [[807, "Seven", 1995, true], [undefined, 'Il "mio" film, bello', null, true]]);
    assert.equal(rowsFromCsv("x.csv", "a,b\n1,2\n").error, "no_header");
});

test("aggiornare senza togliere", () => {
    assert.equal(mergeAction(null, true), "add");
    assert.equal(mergeAction({ seen: false }, true), "toSeen");
    assert.equal(mergeAction({ seen: true }, false), "keep", "un visto non torna da vedere");
    assert.equal(mergeAction({ seen: false }, false), "keep");
});
