import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { Readable, Writable } from "node:stream";
import { parseList, publicUrl, verify, titleOnPage } from "../src/deep.mjs";
import { smtpSend, validMail, saveMail, mailRound, stopByToken, buildMime } from "../src/mail.mjs";
const now = new Date("2026-12-17T10:00:00Z");
const page = (b, status = 200) => async (u) => Object.assign(new Response(b, { status, headers: { "content-type": "text/html" } }));
const item = { title: "Lærer til Byens Friskole", employer: "Byens Friskole", town: "Hjørring", zip: "9800", deadline: "", url: "https://byensfriskole.dk/job/1" };
test("dybdesøgning: kun opslag, der findes og er åbne", async () => {
  const ok = await verify(item, new Set(), now, page("<h1>Lærer til Byens Friskole</h1><p>Ansøgningsfrist: 10. januar 2027</p><p>tysk</p>"));
  assert.deepEqual([ok.sure, ok.deadline, ok.zip], [true, "2027-01-10", "9800"]);
  assert.equal(await verify(item, new Set(), now, page("<h1>Velkommen til skolen</h1>")), null, "opdigtet");
  assert.equal(await verify(item, new Set(), now, page("<h1>Lærer til Byens Friskole</h1>Ansøgningsfrist: 1. december 2026")), null, "udløbet");
  assert.equal(await verify(item, new Set(), now, page("", 404)), null);
  assert.equal(await verify(item, new Set(), now, page("", 403)), null, "blokeret og ikke set af Google");
  assert.equal((await verify(item, new Set(["byensfriskole.dk"]), now, page("", 403))).sure, false);
  assert.equal(await verify({ ...item, zip: "2100", town: "København" }, new Set(), now, page("x")), null);
});
test("links og svar fra AI'en stoles der ikke blindt på", () => {
  for (const u of ["http://127.0.0.1/x", "http://localhost/x", "file:///etc", "https://a.internal/", "https://u:p@x.dk/", "javascript:1"]) assert.equal(publicUrl(u), null, u);
  assert.equal(parseList("Jeg fandt intet"), null); assert.deepEqual(parseList("```json\n[]\n```"), []); assert.equal(parseList('[{"title":"a","url":"b"},{"x":1}]').length, 1);
  assert.ok(!titleOnPage("Tysklærer søges til udskolingen", "skolen har en udskoling"));
});
test("mail sendes korrekt over SMTP", async () => {
  let got = "", auth = "";
  const srv = net.createServer((s) => { let data = false; s.write("220 hej\r\n"); s.on("data", (d) => { const t = d.toString(); if (data) { got += t; if (got.endsWith("\r\n.\r\n")) { data = false; s.write("250 ok\r\n"); } return; } if (/^EHLO/.test(t)) s.write("250-a\r\n250-b\r\n250 AUTH PLAIN\r\n"); else if (/^AUTH/.test(t)) { auth = atob(t.trim().split(" ")[2]); s.write("235 ok\r\n"); } else if (/^DATA/.test(t)) { data = true; s.write("354 go\r\n"); } else if (/^QUIT/.test(t)) s.end("221 farvel\r\n"); else s.write("250 ok\r\n"); }); });
  await new Promise((ok) => srv.listen(0, ok));
  const c = net.connect(srv.address().port); const sock = { readable: Readable.toWeb(c), writable: Writable.toWeb(c), close: () => c.destroy() };
  await smtpSend(sock, { user: "a@gmail.com", pass: "kode", to: "b@x.dk", subject: "Nyt lærerjob: æøå ".repeat(6), html: "<b>hej</b>", text: "hej" }); srv.close();
  assert.equal(auth, "\0a@gmail.com\0kode"); assert.match(got, /^Subject: =\?UTF-8\?B\?/m); assert.ok(got.split("\r\n").every((l) => l.length < 200));
});
test("mailadresser kan ikke smugle linjer ind", () => { assert.ok(validMail("a.b@skole.dk")); for (const x of ["a@b", "a@b.dk\r\nBcc: c@d.dk", "a b@c.dk", "<a@b.dk>", ""]) assert.ok(!validMail(x)); assert.ok(!/\r\nBcc/.test(buildMime({ from: "a@b.dk", to: "c@d.dk", subject: "x\r\nBcc: y@z.dk", html: "", text: "" }))); });
test("mail: oversigt først, så kun nye, daglig én gang, og stop virker", async () => {
  const m = new Map(), KV = { get: async (k) => JSON.parse(m.get(k) ?? "null"), put: async (k, v) => m.set(k, v), delete: async (k) => m.delete(k), list: async () => ({ keys: [...m.keys()].map((name) => ({ name })) }) };
  const env = { KV }, sent = [], send = async (x) => sent.push(x), j = (id) => ({ id, title: "Lærer <" + id + ">", zip: "9800", level: "top", mine: ["Tysk"], url: "https://x.dk" });
  await saveMail(env, { to: "b@x.dk", prefs: { zips: ["9800"] }, mode: "daglig" }, [j("1")], send, "https://app");
  assert.equal(sent.length, 1); assert.match(sent[0].html, /Lærer &lt;1&gt;/);
  await mailRound(env, [j("1")], send, now, 10); assert.equal(sent.length, 1);
  await mailRound(env, [j("1"), j("2")], send, now, 5); assert.equal(sent.length, 1, "ikke om natten");
  await mailRound(env, [j("1"), j("2")], send, now, 10); await mailRound(env, [j("1"), j("2"), j("3")], send, now, 11); assert.equal(sent.length, 2);
  assert.ok(await stopByToken(env, [...m.values()].map((v) => JSON.parse(v).token)[0])); assert.equal(m.size, 0);
});
