import test from "node:test";
import assert from "node:assert/strict";
import { krav, brancher, nytBred } from "../src/bred.mjs";
import { cleanPrefs, wants } from "../src/match.mjs";
import { message, opdaterBred } from "../src/agent.mjs";
import { tilpas, buildPrompt } from "../src/ai.mjs";
const J = (title, o = {}) => nytBred({ id: title, title, zip: "9800", ...o }, "2026-12-17T10:00:00Z");
test("rigtige titler fra Jobnet sorteres efter uddannelse", () => {
  for (const t of ["Bliv ufaglært afløser i Helhedsplejen Øst i Dronninglund!", "Rengøringsmedarbejder søges", "Pædagogmedhjælper til vuggestue"]) assert.equal(krav({ title: t }), "nej", t);
  for (const t of ["Sygeplejerske til Borgerens Faste Team", "Lærer til Thise skole", "Børnehuset Brolæggervej søger pædagog til vuggestueafdeling", "Statsautoriseret revisor til BDO i Sæby", "Økonomikonsulent med flair for regnskab", "Faglig leder til Børnehuset Kingo"]) assert.equal(krav({ title: t }), "ja", t);
  for (const t of ["Jord- og betonarbejder til nybyg", "Kalder alle supersælgere! Circle K Hjørring søger en sælger"]) assert.equal(krav({ title: t }), "måske", t);
  assert.ok(brancher({ title: "Circle K Hjørring søger en nattesælger" }).includes("Butik"));
});
test("hver person ser kun det, de søger", () => {
  const p = cleanPrefs({ mode: "bred", zips: ["9800"], br: ["Butik", "Hacking"], ord: ["Hund<", " "] }); assert.deepEqual(p.br, ["Butik"]); assert.deepEqual(p.ord, ["hund"]); assert.equal(p.ufag, true);
  assert.ok(wants(p, J("Sælger til butik"))); assert.ok(wants(p, J("Hjælp til hundepension"))); assert.ok(!wants(p, J("Rengøringsmedarbejder"))); assert.ok(!wants(p, J("Sælger til butik", { zip: "9900" })));
  assert.ok(!wants({ ...p, br: [], ord: [] }, J("Sygeplejerske"))); assert.ok(wants({ ...p, br: [], ord: [], ufag: false }, J("Sygeplejerske")));
  assert.ok(!wants(cleanPrefs({ zips: ["9800"] }), J("Lærer til Thise skole")), "lærere får ikke den brede liste"); assert.ok(!wants(p, { id: "x", title: "Sælger", zip: "9800" }));
  assert.equal(message([J("Sælger til butik")], p)[0].title, "Nyt job 🔔");
});
test("samme job gemmes én gang, og udløbne ryddes", async () => {
  const b = { jobs: {} }, env = { KV: { put: async () => {} } }, f = { id: "a", title: "Sælger", zip: "9800", deadline: "2026-12-20" };
  await opdaterBred(env, b, [f, { ...f, id: "b" }, { ...f, id: "c", zip: "2100" }], "2026-12-17T10:00:00Z"); assert.deepEqual(Object.keys(b.jobs), ["a"]);
  await opdaterBred(env, b, [], "2026-12-21T10:00:00Z"); assert.equal(Object.keys(b.jobs).length, 0);
});
test("AI'en taler ikke om skoler til andre end lærere", () => {
  for (const t of ["cv", "ansogning", "feedback", "coach"]) { const p = tilpas(buildPrompt(t, { draft: "x", tone: "faglig" }, "tekst").prompt, true); assert.doesNotMatch(p, /lærer|skole|didaktik|linjefag/i, t); }
  for (const mode of ["samtale", "hjaelp"]) assert.doesNotMatch(tilpas(buildPrompt("chat", { mode }, "").system, true), /lærer|skole/i, mode);
});
