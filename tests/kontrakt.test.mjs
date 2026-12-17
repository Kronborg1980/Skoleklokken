// Alt det, appen læser på et job, skal serveren også sende
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanJob } from "../src/agent.mjs";
import { nytBred } from "../src/bred.mjs";
test("job fra 'Alle slags job' kan ses i appen", () => {
  const j = JSON.parse(JSON.stringify(cleanJob(nytBred({ id: "jn1", source: "jobnet", title: "Rengøringsmedarbejder", employer: "Firma", teaser: "", url: "https://x.dk", zip: "9800", deadline: "2027-01-15", readable: true }, "2026-12-17T12:00:00Z"))));
  assert.equal(j.bred, true); assert.ok(j.br.includes("Rengøring")); assert.ok(j.krav); assert.equal(j.town, "Hjørring");
  assert.match(readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), /bred\(\) \? !!j\.bred/);
});
