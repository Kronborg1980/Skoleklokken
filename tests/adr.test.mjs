import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { adresseI, findAdresse, stedPos, koer } from "../src/adr.mjs";
test("finder arbejdsstedets adresse i Jobnets tekst", () => {
  assert.equal(adresseI("Hej\nAnsøgningsmetode\nVia hjemmeside:\nAdresse\n\nJens Thisevej, 26\n9700 Brønderslev\nDanmark\nKontaktperson"), "Jens Thisevej 26, 9700 Brønderslev");
  assert.equal(adresseI("Adresse\n9700 Brønderslev\nDanmark"), ""); assert.equal(adresseI("Skriv til vores adresse i Hjørring"), ""); assert.equal(adresseI(null), "");
});
test("adressesøgning og køreafstand", async () => {
  const seen = [], s = http.createServer(async (q, r) => {
    let b = ""; for await (const x of q) b += x; seen.push([q.url, q.headers.authorization, b && JSON.parse(b)]);
    r.setHeader("Content-Type", "application/json");
    r.end(JSON.stringify(q.url.startsWith("/pelias") ? { features: [{ geometry: { coordinates: [9.99123456, 57.30123456] }, properties: { street: "Jens Thisevej", housenumber: "26", postalcode: "9700", locality: "Brønderslev" } }] } : { distances: [[21840.2, null]], durations: [[1430, null]] }));
  });
  await new Promise((ok) => s.listen(0, ok)); const env = { ORS_KEY: "n", ORS_BASE: `http://localhost:${s.address().port}` };
  assert.deepEqual(await findAdresse(env, "Jens Thisevej 26"), [{ navn: "Jens Thisevej 26, 9700 Brønderslev", pos: [57.3012, 9.9912], hus: true }]);
  assert.deepEqual(await stedPos(env, "Jens Thisevej 26, 9700 Brønderslev"), [57.3012, 9.9912]);
  assert.equal(await stedPos(env, "Jens Thisevej 2, 9700 Brønderslev"), null); // forkert hus
  assert.equal(await stedPos(env, "Andenvej 26, 9700 Brønderslev"), null);
  assert.deepEqual(await koer(env, [57.46, 9.98], [[57.3, 9.99], [57.2, 9.9]]), [[21.8, 24], null]);
  assert.deepEqual(seen.at(-1)[2].locations[0], [9.98, 57.46]); // længde før bredde
  assert.equal(seen.at(-1)[1], "n"); assert.equal(await koer(env, ["x", 1], [[57, 10]]), null); s.close();
});
