// Test della finestra dei voti: node --test test/voti.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { startKey, closesAt, sortWeeks, votingStatus, openVotingWeek, votableList, defaultVoteWeek, canVoteOn } from "../js/voti-logica.js";

// Quattro serate di giovedì alle 21:00.
const W = (id, startDate, eventDate, extra = {}) => ({ id, startDate, eventDate, eventTime: "21:00", movieTitle: `Film ${id}`, ...extra });
const weeks = [
    W("w1", "2026-12-07", "2026-12-10"),
    W("w2", "2026-12-14", "2026-12-17"),
    W("w3", "2026-12-21", "2026-12-24"),
    W("w4", "2026-12-28", "")
];

test("startKey: data e ora; senza ora mezzanotte; senza data il lunedì della settimana", () => {
    assert.equal(startKey(weeks[0]), "2026-12-10T21:00");
    assert.equal(startKey({ startDate: "2026-12-14", eventDate: "2026-12-17" }), "2026-12-17T00:00");
    assert.equal(startKey({ startDate: "2026-12-14" }), "2026-12-14T00:00");
    assert.equal(startKey({}), "");
});

test("il voto si apre all'ora della serata e si chiude all'ora della serata successiva", () => {
    const at = (now) => weeks.slice(0, 3).map((w) => votingStatus(w, weeks, now));
    assert.deepEqual(at("2026-12-09T12:00"), ["future", "future", "future"]);
    assert.deepEqual(at("2026-12-10T20:59"), ["future", "future", "future"], "un minuto prima");
    assert.deepEqual(at("2026-12-10T21:00"), ["open", "future", "future"], "all'ora esatta");
    assert.deepEqual(at("2026-12-14T10:00"), ["open", "future", "future"], "w1 resta aperto fino alla serata dopo");
    assert.deepEqual(at("2026-12-17T20:59"), ["open", "future", "future"]);
    assert.deepEqual(at("2026-12-17T21:00"), ["closed", "open", "future"], "w1 si chiude proprio quando w2 si apre");
    assert.deepEqual(at("2026-12-25T10:00"), ["closed", "closed", "open"]);
});

test("è aperto un solo film per volta", () => {
    for (const now of ["2026-12-10T21:00", "2026-12-12T09:00", "2026-12-17T21:00", "2026-12-20T09:00", "2026-12-24T21:00", "2027-01-30T09:00"]) {
        const open = sortWeeks(weeks).filter((w) => votingStatus(w, weeks, now) === "open");
        assert.ok(open.length <= 1, `${now}: ${open.map((w) => w.id)}`);
    }
});

test("se la serata dopo non ha ancora una data il voto resta aperto, e si chiude quando la data arriva e passa", () => {
    assert.equal(closesAt(weeks[2], sortWeeks(weeks)), null, "w4 senza data: w3 non si chiude");
    assert.equal(votingStatus(weeks[2], weeks, "2027-02-01T10:00"), "open");
    const moved = weeks.map((w) => (w.id === "w4" ? { ...w, eventDate: "2026-12-31" } : w));
    assert.equal(votingStatus(moved[2], moved, "2026-12-30T10:00"), "open");
    assert.equal(votingStatus(moved[2], moved, "2026-12-31T21:00"), "closed");
});

test("se la serata viene spostata (data alternativa) si sposta anche la chiusura del film precedente", () => {
    const shifted = weeks.map((w) => (w.id === "w2" ? { ...w, eventDate: "2026-12-18" } : w));
    assert.equal(votingStatus(shifted[0], shifted, "2026-12-17T22:00"), "open");
    assert.equal(votingStatus(shifted[0], shifted, "2026-12-18T21:00"), "closed");
});

test("le settimane vecchie senza data si chiudono quando comincia la settimana dopo", () => {
    const old = [
        { id: "o1", startDate: "2026-01-05", movieTitle: "Vecchio 1", status: "visto" },
        { id: "o2", startDate: "2026-01-12", movieTitle: "Vecchio 2", status: "visto" }
    ];
    assert.equal(votingStatus(old[0], old, "2026-01-11T23:59"), "open");
    assert.equal(votingStatus(old[0], old, "2026-01-12T00:00"), "closed");
    assert.equal(votingStatus(old[1], old, "2026-01-15T10:00"), "open", "l'ultima: chiude dopo una settimana");
    assert.equal(votingStatus(old[1], old, "2026-01-19T00:00"), "closed");
    assert.equal(votingStatus(old[1], old, "2026-01-11T10:00"), "future");
});

test("openVotingWeek / defaultVoteWeek: il film di default è quello aperto, poi l'ultimo dell'archivio", () => {
    assert.equal(openVotingWeek(weeks, "2026-12-12T10:00").id, "w1");
    assert.equal(defaultVoteWeek(weeks, "2026-12-18T10:00").id, "w2");
    assert.equal(openVotingWeek(weeks, "2026-12-01T10:00"), null);
    assert.equal(defaultVoteWeek(weeks, "2026-12-01T10:00"), null, "ancora nessuna serata: niente da votare");
    const closedOnly = [W("w1", "2026-12-07", "2026-12-10"), { id: "w2", startDate: "2026-12-14", eventDate: "2026-12-17", eventTime: "21:00", movieTitle: "" }];
    assert.equal(votingStatus(closedOnly[0], closedOnly, "2026-12-18T10:00"), "closed", "la serata dopo, anche senza film, chiude il precedente");
    assert.equal(openVotingWeek(closedOnly, "2026-12-18T10:00"), null);
    assert.equal(defaultVoteWeek(closedOnly, "2026-12-18T10:00").id, "w1", "tutto chiuso: si propone l'ultimo dell'archivio");
});

test("votableList: dal più recente, aperto per primo, senza le serate non ancora iniziate né i film mancanti", () => {
    const list = votableList(weeks, "2026-12-18T10:00");
    assert.deepEqual(list.map((x) => [x.week.id, x.status]), [["w2", "open"], ["w1", "closed"]]);
    const noMovie = weeks.map((w) => (w.id === "w1" ? { ...w, movieTitle: "  " } : w));
    assert.deepEqual(votableList(noMovie, "2026-12-18T10:00").map((x) => x.week.id), ["w2"]);
});

test("canVoteOn: i membri solo finché è aperto, chi gestisce sempre", () => {
    assert.equal(canVoteOn(weeks[1], weeks, "2026-12-18T10:00", { manager: false }), true);
    assert.equal(canVoteOn(weeks[0], weeks, "2026-12-18T10:00", { manager: false }), false, "archivio");
    assert.equal(canVoteOn(weeks[0], weeks, "2026-12-18T10:00", { manager: true }), true);
    assert.equal(canVoteOn(weeks[2], weeks, "2026-12-18T10:00", { manager: false }), false, "non ancora iniziato");
});
