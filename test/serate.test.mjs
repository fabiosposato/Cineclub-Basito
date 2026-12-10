// Test della logica delle date da confermare: node --test test/serate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { dateState, tally, myAnswer, pendingProposals, nextDateStatus } from "../js/serate-logica.js";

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
