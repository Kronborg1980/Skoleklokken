import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../src/agent.mjs";
import { world, serve, teacherK, teacherJN, nurse, noise } from "./mock.mjs";

export class KV { m = new Map(); async get(k, t) { const v = this.m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; } async put(k, v) { this.m.set(k, v); } async delete(k) { this.m.delete(k); } async list({ prefix }) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; } }
const sub = (zips = ["9800"], other = false) => JSON.stringify({ sub: { endpoint: "x" }, prefs: { zips, other }, notified: [] });
const quiet = (f) => async (...a) => { const e = console.error; console.error = () => {}; try { return await f(...a); } finally { console.error = e; } };
let launch = null;
try { const p = (await import("puppeteer-core")).default; launch = () => p.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] }); } catch {}

async function setup() {
  const s = await serve(); Object.assign(world, { kommune: [nurse], laererjob: [], jobnet: [], hits: [] }); world.down.clear();
  const env = { KV: new KV(), JOBBANK_BASE: s.base, LAERERJOB_BASE: s.base, JOBNET_BASE: s.base };
  const sent = []; let answer = "accepted";
  const run = quiet((t, o = { jobnet: false }) => runAgent(env, { now: new Date(t), openBrowser: launch, push: async (_s, p) => { sent.push(p); return { state: answer }; } }, o));
  return { env, sent, run, s, set: (a) => (answer = a) };
}
test("nyt lærerjob ringer én gang", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub());
  await x.run("2026-12-17T10:00:00Z"); assert.equal(x.sent.length, 0);
  world.kommune.push(teacherK(5)); await x.run("2026-12-17T10:30:00Z"); await x.run("2026-12-17T11:00:00Z");
  assert.equal(x.sent.length, 1); assert.match(x.sent[0].title, /dansk/); assert.match(x.sent[0].body, /Frist 10\/1/);
  x.s.close();
});
test("mislykket besked prøves igen", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub()); world.kommune.push(teacherK(5));
  x.set("failed"); await x.run("2026-12-17T10:00:00Z"); x.set("accepted"); await x.run("2026-12-17T10:30:00Z"); await x.run("2026-12-17T11:00:00Z");
  assert.equal(x.sent.length, 2); x.s.close();
});
test("udløbet telefon fjernes", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub()); world.kommune.push(teacherK(5)); x.set("expired");
  await x.run("2026-12-17T10:00:00Z"); assert.equal(x.env.KV.m.has("sub:a"), false); x.s.close();
});
test("alle fag er med, andre byer kun når de er valgt", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub()); await x.env.KV.put("sub:b", sub(["9850"], true));
  world.kommune.push(teacherK(6, { title: "Lærer til naturfag", text: "Du har linjefag i fysik/kemi. Arbejdssted: Skolen, 9850 Hirtshals" }));
  await x.run("2026-12-17T10:00:00Z"); assert.equal(x.sent.length, 1); x.s.close();
});
test("lærerjob.dk: kun området, ingen falske fag fra menuen, og samme job ringer ikke to gange", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub());
  world.kommune.push(teacherK(5));
  world.laererjob = [{ id: 1, title: "Tysklærer", employer: "Skole", town: "Snedsted", frist: "31-12-2026", text: "" }, ...Array.from({ length: 10 }, (_, i) => ({ id: 20 + i, title: "Lærer " + i, employer: "Skole", town: "Aalborg", frist: "31-12-2026", text: "" })), { id: 2, title: "Lærer til indskolingen", employer: "Byskolen", town: "Hjørring", frist: "05-01-2027", text: "Glæde og nærvær" }, { id: 3, title: teacherK(5).title, employer: "Bakkeskolen", town: "Hjørring", frist: "10-01-2027", text: "" }];
  const st = await x.run("2026-12-17T10:00:00Z");
  assert.deepEqual(Object.keys(st.jobs).sort(), ["jb5", "lj2"]);
  assert.equal(st.jobs.lj2.fag.length, 0); assert.equal(st.jobs.lj2.deadline, "2027-01-05"); assert.equal(x.sent.length, 2); x.s.close();
});
test("udløbne job forsvinder", async () => {
  const x = await setup(); world.kommune.push(teacherK(5)); await x.run("2026-12-17T10:00:00Z"); world.kommune.pop();
  assert.ok((await x.run("2027-01-10T10:00:00Z")).jobs.jb5); assert.ok(!(await x.run("2027-01-11T10:00:00Z")).jobs.jb5); x.s.close();
});
test("død kilde giver besked efter et døgn – én gang", async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub()); world.down.add("kommune");
  for (const t of ["17T10", "18T09", "18T11", "18T12"]) await x.run(`2026-12-${t}:00:00Z`);
  assert.equal(x.sent.length, 1); assert.match(x.sent[0].body, /Hjørring Kommune/); x.s.close();
});
test("Jobnet i rigtig browser: bladrer, finder jobbet, læser opslaget", { skip: !launch }, async () => {
  const x = await setup(); await x.env.KV.put("sub:a", sub());
  world.jobnet = [...noise(34), teacherJN(7), teacherJN(8, { title: "Lærer søges", place: "9900 Frederikshavn" })];
  let st = await x.run("2026-12-17T10:00:00Z", {});
  assert.equal(st.sources.jobnet.error, null); assert.equal(st.sources.jobnet.count, 36);
  const j = Object.values(st.jobs).filter((x) => x.zip === "9800"); assert.equal(j.length, 1); assert.equal(x.sent.length, 1);
  assert.deepEqual([j[0].fag, j[0].deadline, j[0].zip, j[0].employer], [["Tysk", "Engelsk"], "2027-01-15", "9800", "Vestbyens Friskole"]);
  assert.equal(x.sent[0].title, "Nyt job med tysk og engelsk 🔔");
  const n = world.hits.length; await x.run("2026-12-17T10:30:00Z", {}); assert.ok(!world.hits.slice(n).some((h) => h.startsWith("/find-job")), "venter 2 timer");
  world.down.add("jobnet"); st = await x.run("2026-12-17T12:30:00Z", {}); assert.ok(st.sources.jobnet.failSince); x.s.close();
});
test("Jobnet: henter hele listen, og et ulæseligt lærerjob vises alligevel", { skip: !launch }, async () => {
  const x = await setup();
  for (let i = 0; i < 45; i++) world.jobnet.push(teacherJN(500 + i, { title: i === 44 ? "Lærer til Eksempelskolen" : `Medarbejder nummer ${i}`, employer: "Firma", teaser: "", text: "kort" }));
  world.jobnet.at(-1).text = ""; // kan ikke læses
  const s = await x.run("2026-12-17T10:00:00Z", {}), b = await x.env.KV.get("bred", "json");
  assert.deepEqual(s.sources.jobnet.info[0], { q: "", total: 45, fik: 45, helt: true });
  assert.equal(Object.keys(b.jobs).length, 45);
  assert.ok(Object.values(s.jobs).some((j) => j.title === "Lærer til Eksempelskolen" && j.done && j.teacher));
  x.s.close();
});
