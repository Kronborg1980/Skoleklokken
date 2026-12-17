import test from "node:test";
import assert from "node:assert/strict";
import { cleanKrav, kravBesked, mandag } from "../src/krav.mjs";
test("huskebeskeder om krav", () => {
  const to = new Date("2026-12-17T10:30:00Z"), so = new Date("2026-12-20T10:30:00Z"), k = cleanKrav({ paa: true, n: 2, pr: "uge", datoer: ["2026-12-13", "2026-12-15", "x"], ulog: 1 });
  assert.equal(mandag("2026-12-20"), "2026-12-14"); assert.deepEqual(k.datoer, ["2026-12-13", "2026-12-15"]);
  const b = kravBesked(k, [], to, 11); assert.equal(b.title, "Du mangler 1 job i denne uge"); assert.match(b.body, /1 af 2/);
  assert.equal(kravBesked(k, [b.id], to, 11), null); assert.equal(kravBesked(k, [], to, 8), null); assert.equal(kravBesked(null, [], to, 11), null);
  assert.equal(kravBesked({ ...k, datoer: ["2026-12-14", "2026-12-17"] }, [], to, 11), null);
  assert.equal(kravBesked({ ...k, pr: "4uger", n: 6 }, [], to, 11).title, "Du mangler 4 job på 4 uger");
  assert.match(kravBesked(k, [], so, 11).title, /jobloggen/); assert.equal(kravBesked({ ...k, ulog: 0 }, [], so, 11), null);
  assert.equal(cleanKrav({ paa: false, n: 2 }), null); assert.equal(cleanKrav({ paa: true, n: 999 }).n, 40);
});
