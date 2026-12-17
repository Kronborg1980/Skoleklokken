import test from "node:test";
import assert from "node:assert/strict";
import { mine as dine, classify as raw, isCandidate, isTeacherTitle, parseDate, wants, cleanPrefs, zipFromTown } from "../src/match.mjs";

const F = ["Tysk", "Dansk", "Engelsk"], classify = (j, t) => { const c = raw(j, t), mine = dine({ fag: F }, c); return { ...c, mine, level: mine.length ? "top" : c.fag.length ? "andre" : "god" }; };
// Rigtige titler fra Hjørring-området
const YES = ["Tysklærer til Snedsted Skole - fuld tid", "Kompetent tysklærer til Hjørring Sydøstskole", "Lærer til Strandby Skole", "Hjørringskolen søger lærer \"Stilling 1\"", "HJØRRING PRIVATE REALSKOLE SØGER EN LÆRER TIL TYSK OG MATEMATIK PR. 01.08.26", "HJØRRING PRIVATE REALSKOLE SØGER 2 LÆRERE TIL BARSELSVIKARIATER", "Lærervikariat til varetagelse af undervisning i matematik", "Hjørring Ungdomsskole søger timelønnet lærer til danskundervisning for unge udlændinge", "Hjørring Kommune søger engageret lærer til ny onlineundervisningsenhed", "Underviser i engelsk til VUC"];
const NO = ["Kørelærer søges i Hjørring", "Hos os lærer du håndværket", "Salgselev - her lærer du det hele", "Udekørende servicemontør søger til Super Dæk Service i Hjørring", "Hjørringskolen søger pædagog \"stilling 2\"", "Sygeplejerske søges til Sygehjemmeplejen Hirtshals", "Beskæftigelsesmedarbejdere søges til to barselsvikariater i Jobcenter Hjørrings Integrationsteam", "Studiejob for sygeplejestuderende til ældrecentre", "Uddannelsesleder", "Skoleleder til Tårs Skole", "Pedel til Vrå Skole"];
test("lærerjob genkendes", () => { for (const t of YES) assert.ok(classify({ title: t }).teacher, t); });
test("andre job sorteres fra", () => { for (const t of NO) assert.ok(!classify({ title: t }, "Vi søger en dygtig medarbejder").teacher, t); });
test("titel uden ordet lærer afgøres af teksten", () => {
  const j = { title: "Ny kollega til udskolingen på Hjørring Sydøstskole", employer: "Hjørring Kommune" };
  assert.ok(isCandidate(j)); assert.ok(!isTeacherTitle(j.title));
  const c = classify(j, "Vi søger en kollega med linjefag i engelsk og tysk.");
  assert.deepEqual([c.teacher, c.mine, c.level], [true, ["Tysk", "Engelsk"], "top"]);
});
test("fag findes", () => {
  assert.deepEqual(classify({ title: "Lærer" }, "dansk, tysk, madkundskab, historie").mine, ["Tysk", "Dansk"]);
  assert.equal(classify({ title: "Lærer" }, "fysik/kemi, naturfag og matematik").level, "andre");
  assert.equal(classify({ title: "Lærer til mellemtrin" }, "Du møder eleverne med nærvær").level, "god");
  assert.deepEqual(classify({ title: "Lærer" }, "medlem af Dansk Friskoleforening, dansk kørekort og Tyskland").mine, []);
  assert.deepEqual(classify({ title: "Danskundervisning, lærer" }).mine, ["Dansk"]);
});
test("datoer", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  assert.equal(parseDate("11. feb.", now), "2027-02-11");
  assert.equal(parseDate("20. dec.", now), "2026-12-20");
  assert.equal(parseDate("17. januar 2027", now), "2027-01-17");
  assert.equal(parseDate("31-12-2026", now), "2026-12-31");
  assert.equal(parseDate("16. dec.", now, "past"), "2026-12-16");
  assert.equal(parseDate("30. dec.", new Date("2027-01-04T10:00:00Z"), "past"), "2026-12-30");
  assert.equal(parseDate("Ikke oplyst", now), null);
});
test("postnumre og valg", () => {
  assert.equal(zipFromTown("Hjørring"), "9800"); assert.equal(zipFromTown("Snedsted"), null);
  const p = cleanPrefs({ zips: ["9800", "1234"] });
  assert.deepEqual(p, { zips: ["9800"], fag: F });
  assert.ok(wants(p, { zip: "9800", level: "top" })); assert.ok(wants(p, { zip: null, level: "god" }));
  assert.ok(!wants(p, { zip: "9850", level: "top" })); assert.ok(wants(p, { zip: "9800", level: "andre" }), "alle fag er med"); assert.ok(!wants(p, { zip: "andet", level: "top" }));
});

test("hver bruger har sine egne fag, det første er vigtigst", () => {
  const j = { mine: ["Dansk"], other: ["Musik"] }; assert.deepEqual(dine({ fag: ["Musik", "Dansk"] }, j), ["Musik", "Dansk"]); assert.deepEqual(dine({ fag: [] }, j), []);
  assert.deepEqual(cleanPrefs({ fag: ["Musik", "Hacking", "Musik"] }).fag, ["Musik"]);
});
