import test from "node:test";
import assert from "node:assert/strict";
import { cleanHj, hjBesked } from "../src/hjaelp.mjs";
test("møder, opfølgning, ugerapport og CV", () => {
  const h = cleanHj({ moder: [{ dato: "2026-12-29", tid: "10:30", hvem: "akasse" }, { dato: "x" }], folg: [{ id: "jn1", titel: "Lærer", dato: "2026-12-15" }], frister: ["2026-12-30"], cv: "" });
  assert.equal(h.moder.length, 1);
  const f = hjBesked(h, null, [], new Date("2026-12-28T18:00:00Z"), 18); assert.match(f.title, /I morgen kl\. 10\.30: Møde med a-kassen/);
  const d = hjBesked(h, null, [], new Date("2026-12-29T08:00:00Z"), 8); assert.match(d.title, /^I dag/);
  const o = hjBesked(h, null, [], new Date("2026-12-23T11:00:00Z"), 11); assert.match(o.title, /følge op/);
  assert.equal(hjBesked(h, null, [o.id], new Date("2026-12-23T11:00:00Z"), 11), null);
  const r = hjBesked({ ...h, folg: [{ id: "a", titel: "", dato: "2026-12-22" }] }, { n: 2, pr: "uge", datoer: ["2026-12-22"], ulog: 1 }, [], new Date("2026-12-27T18:00:00Z"), 18);
  assert.match(r.body, /Søgt 1 af 2/); assert.match(r.body, /1 gemt job har frist/);
  const cv = hjBesked({ ...h, folg: [] }, null, [], new Date("2026-12-21T11:00:00Z"), 11); assert.match(cv.title, /CV/);
  assert.equal(hjBesked({ ...h, folg: [], cv: "2026-12-10" }, null, [], new Date("2026-12-21T11:00:00Z"), 11), null);
});
