import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { handleAi, buildPrompt } from "../src/ai.mjs";
import { runAgent } from "../src/agent.mjs";
class KV { m = new Map(); async get(k, t) { const v = this.m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; } async put(k, v) { this.m.set(k, v); } async list({ prefix }) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; } }
async function mock(reply) {
  const seen = []; const s = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { seen.push(JSON.parse(b)); r.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] })); }); });
  await new Promise((ok) => s.listen(0, ok));
  return { seen, close: () => s.close(), env: { KV: new KV(), GEMINI_API_KEY: "x", APP_KODE: "hemmelig", AI_BASE: `http://localhost:${s.address().port}` } };
}
test("AI kræver opsætning og rigtig kode, og gæt stoppes", async () => {
  assert.equal((await handleAi({ KV: new KV() }, {})).status, 503);
  const m = await mock("hej");
  for (let i = 0; i < 20; i++) assert.equal((await handleAi(m.env, { kode: "nej", task: "match" })).status, 401);
  assert.equal((await handleAi(m.env, { kode: "hemmelig", task: "ping" })).status, 429);
  assert.equal(m.seen.length, 0); m.close();
});
test("ansøgning bruger opslagets fulde tekst og profilen, som ikke gemmes", async () => {
  const m = await mock("**Kære skole**"); await m.env.KV.put("text:jb1", "Vi har 3 spor og mangler en tysklærer");
  const r = await handleAi(m.env, { kode: " hemmelig ", task: "ansogning", job: { id: "jb1", title: "Tysklærer", text: "SNYD" }, profile: { navn: "Testnavn", erfaring: "Ti år" } });
  assert.equal(r.data.text, "Kære skole");
  const p = m.seen[0].contents[0].parts[0].text; assert.match(p, /3 spor/); assert.match(p, /Ti år/); assert.doesNotMatch(p, /SNYD/);
  assert.ok(![...m.env.KV.m.values()].some((v) => v.includes("Testnavn"))); m.close();
});
test("dagligt loft", async () => {
  const m = await mock("{}"); await m.env.KV.put("ai:" + new Date().toISOString().slice(0, 10), "120");
  assert.equal((await handleAi(m.env, { kode: "hemmelig", task: "coach" })).status, 429); m.close();
});
test("coach skriver ikke for hende, og ukendt opgave afvises", () => { assert.match(buildPrompt("coach", {}, "").prompt, /Skriv den ikke for ansøgeren/); assert.equal(buildPrompt("x", {}, ""), null); });
test("påmindelse om frist på gemt job – én gang, ikke om natten", async () => {
  const kv = new KV(), sent = [], job = { id: "jb1", title: "Lærer", source: "kommune", zip: "9800", deadline: "2026-12-19", firstSeen: "2026-12-10T10:00:00Z", lastSeen: "2026-12-10T10:00:00Z", done: true, teacher: true, level: "top", mine: ["Tysk"], other: [] };
  await kv.put("state", JSON.stringify({ jobs: { jb1: job }, sources: {} }));
  await kv.put("sub:a", JSON.stringify({ sub: {}, prefs: { zips: ["9800"] }, notified: ["jb1"], follow: ["jb1"] }));
  const e = console.error; console.error = () => {};
  const env = { KV: kv, JOBBANK_BASE: "http://127.0.0.1:1", LAERERJOB_BASE: "http://127.0.0.1:1" };
  for (const t of ["17T03", "17T10", "17T11", "18T10"]) await runAgent(env, { now: new Date(`2026-12-${t}:00:00Z`), push: async (_s, p) => { sent.push(p); return { state: "accepted" }; } }, { jobnet: false });
  console.error = e;
  assert.deepEqual(sent.filter((x) => /Frist/.test(x.title)).map((x) => x.title), ["Fristen er om 2 dage ⏰"]);
});

test("opsætning i appen: kode vælges én gang, nøgler tjekkes og lækker ikke", async () => {
  const { setup, withConfig, kodeSat } = await import("../src/setup.mjs");
  const { aiReady } = await import("../src/ai.mjs"), { mailReady } = await import("../src/mail.mjs");
  let status = 200; const s = http.createServer((q, r) => { r.statusCode = status; r.end("{}"); }); await new Promise((ok) => s.listen(0, ok));
  const env = { KV: new KV(), AI_BASE: `http://localhost:${s.address().port}` }, g = { tryGmail: async () => {} }, key = "AIza" + "x".repeat(30);
  assert.equal((await setup(env, { kode: "kort" }, g)).status, 400); assert.equal(kodeSat(await withConfig(env)), false);
  status = 400; assert.equal((await setup(env, { kode: "familie1", gemini: key }, g)).status, 400); assert.equal(env.KV.m.has("cfg"), false); status = 200;
  const r = await setup(env, { kode: "familie1", gemini: key }, g); assert.deepEqual(r.data, { ok: true, kodeSat: true, ai: true, mail: false, login: false, adr: false });
  assert.ok(aiReady(await withConfig(env))); assert.ok(!env.KV.m.get("cfg").includes("familie1"));
  assert.equal((await setup(env, { kode: "fremmed1", gemini: key }, g)).status, 401, "andre kan ikke overtage");
  assert.equal((await setup(env, { kode: "familie1", gmail: "a@gmail.com", gmailKode: "min normale kode" }, g)).status, 400);
  assert.equal((await setup(env, { kode: "familie1", gmail: "a@gmail.com", gmailKode: "abcd efgh ijkl mnop" }, { tryGmail: async () => { throw Error("Gmail afviste koden"); } })).status, 400);
  assert.ok((await setup(env, { kode: "familie1", gmail: "a@gmail.com", gmailKode: "abcd efgh ijkl mnop" }, g)).data.mail); assert.ok(mailReady(await withConfig(env)));
  assert.equal((await handleAi(await withConfig(env), { kode: "familie1", task: "ping" })).status, 200); s.close();
});

test("Midtbyskolen: musik og naturfag søges, dansk er kun gerne", async () => {
  const { laesFag } = await import("../src/ai.mjs"), { FAG, hoved, mine } = await import("../src/match.mjs"), { message } = await import("../src/agent.mjs");
  const m = await mock(JSON.stringify({ hoved: ["Musik", "Biologi", "Opfundet"], gerne: ["Dansk", "Engelsk", "Musik"] })), r = await laesFag(m.env, "t", "x", FAG);
  assert.deepEqual(r, { hoved: ["Musik", "Biologi"], gerne: ["Dansk", "Engelsk"] });
  const p = { fag: ["Tysk", "Dansk"] }, j = { id: "1", title: "L", zip: "9700", ...r }; assert.deepEqual(hoved(p, j), []); assert.deepEqual(mine(p, j), ["Dansk"]);
  assert.equal(message([j], p)[0].title, "Nyt lærerjob, gerne dansk 🔔");
  assert.equal(message([j, { ...j, id: "2", hoved: ["Tysk"], gerne: [] }], p)[0].title, "Nyt job med tysk 🔔", "tysk først");
  assert.equal((await handleAi(m.env, { kode: "hemmelig", task: "match", job: { id: "jn1" } })).status, 409, "gætter ikke uden tekst"); m.close();
});
