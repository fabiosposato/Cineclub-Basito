// Test della logica delle date da confermare: node --test test/serate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    dateState, tally, myAnswer, pendingProposals, nextDateStatus,
    reasonOf, asksReason, seenByVotes, hasAlt, altEligible, altTally, myAltAnswer, canDecideAlt, canProposeAlt
} from "../js/serate-logica.js";

const W = { id: "w1", startDate: "2026-12-14", eventDate: "2026-12-17", eventTime: "21:00", dateStatus: "proposta" };
const MEMBERS = ["a", "b", "c", "d"];

test("dateState: nessuna data, proposta, confermata; le vecchie con data valgono come confermate", () => {
    assert.equal(dateState({}), "none");
    assert.equal(dateState(W), "proposta");
    assert.equal(dateState({ ...W, dateStatus: "confermata" }), "confermata");
    assert.equal(dateState({ eventDate: "2026-12-17" }), "confermata");
});

test("tally: con 4 membri servono 2 sì; contano solo la data attuale e i membri", () => {
    const rsvps = [
        { uid: "a", answer: "si", date: "2026-12-17", time: "21:00" },
        { uid: "b", answer: "no", date: "2026-12-17", time: "21:00" },
        { uid: "c", answer: "si", date: "2026-12-16", time: "21:00" },   // data vecchia
        { uid: "x", answer: "si", date: "2026-12-17", time: "21:00" }    // non membro
    ];
    const t = tally(W, rsvps, MEMBERS);
    assert.deepEqual(t.si, ["a"]);
    assert.deepEqual(t.no, ["b"]);
    assert.equal(t.needed, 2);
    assert.equal(t.reached, false);
    rsvps.push({ uid: "d", answer: "si", date: "2026-12-17", time: "21:00" });
    assert.equal(tally(W, rsvps, MEMBERS).reached, true);
    assert.equal(tally(W, [], ["a", "b", "c"]).needed, 2, "con 3 membri ne servono 2 (almeno metà)");
});

test("myAnswer e pendingProposals", () => {
    const rsvps = { w1: [{ uid: "a", answer: "forse", date: "2026-12-17", time: "21:00" }] };
    assert.equal(myAnswer(W, rsvps.w1, "a"), "forse");
    assert.equal(myAnswer({ ...W, eventTime: "22:00" }, rsvps.w1, "a"), null, "la proposta è cambiata");
    const weeks = [W, { ...W, id: "w0", startDate: "2026-12-07", eventDate: "2026-12-09" }, { ...W, id: "w2", startDate: "2026-12-21", eventDate: "2026-12-23" }];
    assert.deepEqual(pendingProposals(weeks, rsvps, "a", "2026-12-14", "2026-12-15").map((w) => w.id), ["w2"]);
    assert.deepEqual(pendingProposals(weeks, rsvps, "b", "2026-12-14", "2026-12-15").map((w) => w.id), ["w1", "w2"]);
});

test("nextDateStatus: membro propone; admin conferma o no; data tolta", () => {
    const before = { eventDate: "", eventTime: "" };
    const after = { eventDate: "2026-12-17", eventTime: "21:00" };
    assert.deepEqual(nextDateStatus(before, after, { manager: false, uid: "a" }), { dateStatus: "proposta", confirmedBy: "" });
    assert.equal(nextDateStatus(W, after, { manager: false, uid: "a" }), null, "data non toccata: resta com'è");
    assert.deepEqual(nextDateStatus(before, after, { manager: true, confirmNow: true, uid: "adm" }), { dateStatus: "confermata", confirmedBy: "adm" });
    assert.deepEqual(nextDateStatus(before, after, { manager: true, confirmNow: false, uid: "adm" }), { dateStatus: "proposta", confirmedBy: "" });
    assert.deepEqual(nextDateStatus(W, after, { manager: true, confirmNow: true, uid: "adm" }), { dateStatus: "confermata", confirmedBy: "adm" });
    assert.equal(nextDateStatus(W, after, { manager: true, confirmNow: false, uid: "adm" }), null);
    assert.deepEqual(nextDateStatus(W, { eventDate: "" }, { manager: false }), { dateStatus: "", confirmedBy: "" });
    const legacy = { eventDate: "2026-12-17", eventTime: "21:00" };
    assert.deepEqual(nextDateStatus(legacy, after, { manager: true, confirmNow: true, uid: "adm" }), { dateStatus: "confermata", confirmedBy: "adm" }, "le vecchie si segnano confermate");
    assert.deepEqual(nextDateStatus(legacy, { ...after, eventTime: "22:00" }, { manager: false }), { dateStatus: "proposta", confirmedBy: "" });
});

// --- Motivo del "Forse" / "No" ---

test("reasonOf / asksReason: solo 'visto' e 'data', solo dopo Forse o No", () => {
    assert.equal(reasonOf({ reason: "visto" }), "visto");
    assert.equal(reasonOf({ reason: "data" }), "data");
    assert.equal(reasonOf({ reason: "boh" }), "");
    assert.equal(reasonOf({}), "");
    assert.equal(reasonOf(null), "");
    assert.deepEqual(["si", "no", "forse"].map(asksReason), [false, true, true]);
});

test("seenByVotes: conta chi ha già visto il film con un No o un Forse, una volta sola, senza chi chiede e senza non membri", () => {
    const r = [
        { uid: "a", answer: "no", reason: "visto" },
        { uid: "b", answer: "forse", reason: "visto" },
        { uid: "c", answer: "si", reason: "visto" },      // un sì non conta
        { uid: "d", answer: "no", reason: "data" },       // non riesce, ma il film non l'ha visto
        { uid: "x", answer: "no", reason: "visto" },      // non è nella stanza
        { uid: "a", answer: "no", reason: "visto" }       // doppione
    ];
    assert.deepEqual(seenByVotes(r, MEMBERS), ["a", "b"]);
    assert.deepEqual(seenByVotes(r, MEMBERS, "a"), ["b"], "chi chiede non si conta");
    assert.deepEqual(seenByVotes(undefined, MEMBERS), []);
});

// --- Data alternativa ---

const CONF = { id: "w1", startDate: "2026-12-14", eventDate: "2026-12-17", eventTime: "21:00", dateStatus: "confermata", proposerUid: "a" };
const ALT = { ...CONF, altDate: "2026-12-18", altTime: "21:30", altBy: "d" };
const R = (uid, answer, date = "2026-12-17", time = "21:00") => ({ uid, answer, date, time });
const AR = (uid, answer, date = "2026-12-18", time = "21:30") => ({ uid, answer, date, time });

test("altEligible: vota lo spostamento solo chi aveva detto 'Ci sono' alla data attuale", () => {
    const rsvps = [R("a", "si"), R("b", "forse"), R("c", "si", "2026-12-10"), R("x", "si")];
    assert.deepEqual(altEligible(CONF, rsvps, MEMBERS), ["a"], "niente forse, niente data vecchia, niente non membri");
});

test("altTally: tutti accettano, uno rifiuta, qualcuno aspetta, nessuno aveva detto sì", () => {
    const rsvps = [R("a", "si"), R("b", "si"), R("c", "si"), R("d", "no")];
    let t = altTally(ALT, rsvps, [AR("a", "si"), AR("b", "si")], MEMBERS);
    assert.deepEqual([t.yes, t.no, t.waiting], [["a", "b"], [], ["c"]]);
    assert.equal(t.allYes, false, "c non ha risposto");
    t = altTally(ALT, rsvps, [AR("a", "si"), AR("b", "si"), AR("c", "si")], MEMBERS);
    assert.equal(t.allYes, true);
    t = altTally(ALT, rsvps, [AR("a", "si"), AR("b", "no"), AR("c", "si")], MEMBERS);
    assert.deepEqual([t.allYes, t.disputed, t.no], [false, true, ["b"]]);
    t = altTally(ALT, [R("d", "no")], [], MEMBERS);
    assert.deepEqual([t.nobody, t.allYes], [true, false], "se nessuno c'era decide chi ha proposto il film");
    assert.equal(altTally(CONF, rsvps, [], MEMBERS), null, "senza proposta niente conteggio");
});

test("altTally: chi propone la nuova data accetta di suo; una risposta a un'altra data non vale", () => {
    const t = altTally(ALT, [R("a", "si"), R("d", "si")], [AR("a", "si")], MEMBERS);
    assert.deepEqual(t.yes, ["a", "d"]);
    assert.equal(t.allYes, true);
    const old = altTally(ALT, [R("a", "si")], [AR("a", "si", "2026-12-19")], MEMBERS);
    assert.deepEqual(old.waiting, ["a"], "risposta a un'altra proposta: non vale");
    assert.equal(myAltAnswer(ALT, [AR("a", "no")], "a"), "no");
    assert.equal(myAltAnswer(ALT, [AR("a", "no", "2026-12-19")], "a"), null);
    assert.equal(myAltAnswer(CONF, [AR("a", "no")], "a"), null);
});

test("canDecideAlt / canProposeAlt / hasAlt", () => {
    assert.equal(canDecideAlt(ALT, "a", false), true, "chi ha proposto il film");
    assert.equal(canDecideAlt(ALT, "b", false), false);
    assert.equal(canDecideAlt(ALT, "b", true), true, "admin");
    assert.equal(canDecideAlt(ALT, "", false), false);
    assert.equal(hasAlt(ALT), true);
    assert.equal(hasAlt(CONF), false);
    assert.equal(canProposeAlt(CONF, "2026-12-16"), true);
    assert.equal(canProposeAlt(CONF, "2026-12-18"), false, "serata già passata");
    assert.equal(canProposeAlt(ALT, "2026-12-16"), false, "già una proposta aperta");
    assert.equal(canProposeAlt({ ...CONF, dateStatus: "proposta" }, "2026-12-16"), false, "solo una data confermata");
    assert.equal(canProposeAlt({ ...CONF, dateStatus: undefined }, "2026-12-16"), false, "le vecchie senza stato non si toccano");
});
