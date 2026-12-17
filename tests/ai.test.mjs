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
  assert.equal((await handleAi(m.env, { kode: "hemmelig", task: "match" })).status, 429); m.close();
});
test("coach skriver ikke for hende, og ukendt opgave afvises", () => { assert.match(buildPrompt("coach", {}, "").prompt, /Skriv den ikke for hende/); assert.equal(buildPrompt("x", {}, ""), null); });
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
