import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { handleLogin, startLogin, session } from "../src/login.mjs";
class KV { m = new Map(); async get(k, t) { const v = this.m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; } async put(k, v) { this.m.set(k, v); } async delete(k) { this.m.delete(k); } async list({ prefix }) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; } }
const b64 = (x) => Buffer.from(x).toString("base64url");
async function setup() {
  const alg = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, k = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]), ond = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", k.publicKey)), kid: "a" }, s = http.createServer((q, r) => r.end(JSON.stringify({ keys: [jwk] }))); await new Promise((ok) => s.listen(0, ok));
  const env = { KV: new KV(), APP_KODE: "invitation", GOOGLE_CLIENT_ID: "1-a.apps.googleusercontent.com", GOOGLE_CERTS: `http://localhost:${s.address().port}` };
  const token = async (c, key = k.privateKey, h = { alg: "RS256", kid: "a" }) => { const p = b64(JSON.stringify(h)) + "." + b64(JSON.stringify({ iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, exp: Date.now() / 1000 + 600, email_verified: true, ...c })); return p + "." + b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, Buffer.from(p)))); };
  const start = async () => { const r = await startLogin(env, new Request("https://x.dk/api/login")); return { cookie: r.headers.get("set-cookie").split(";")[0], nonce: new URL(r.headers.get("location")).searchParams.get("nonce") }; };
  const req = (cookie = "") => new Request("https://x.dk/api", { headers: { Cookie: cookie } });
  const login = async (sub, email, kode) => { const a = await start(); const r = await handleLogin(env, req(a.cookie), "/api/login/finish", { token: await token({ sub, email, name: email, nonce: a.nonce }), kode }); return { ...r, c: r.cookies?.[0].split(";")[0] }; };
  return { env, token, start, req, login, ond, close: () => s.close() };
}
const e = console.error; console.error = () => {};
test("falske og genbrugte logins afvises", async () => {
  const x = await setup(), a = await x.start(), c = { sub: "12345", email: "a@x.dk", nonce: a.nonce }, go = async (t, ck = a.cookie) => (await handleLogin(x.env, x.req(ck), "/api/login/finish", { token: t, kode: "invitation" })).status;
  assert.equal(await go(await x.token(c, x.ond.privateKey)), 401, "forkert underskrift");
  assert.equal(await go(await x.token({ ...c, aud: "anden-app" })), 401); assert.equal(await go(await x.token({ ...c, exp: 1 })), 401); assert.equal(await go(await x.token({ ...c, iss: "https://ond.dk" })), 401);
  assert.equal(await go(await x.token({ ...c, email_verified: false })), 401); assert.equal(await go(await x.token(c), ""), 401, "uden cookie"); assert.equal(await go(await x.token(c), (await x.start()).cookie), 401, "andens nonce");
  assert.equal(await go(await x.token(c, undefined, { alg: "none", kid: "a" })), 401); assert.equal(await go("x"), 401); assert.equal(x.env.KV.m.size, 0); assert.equal(await go(await x.token(c)), 200); x.close();
});
test("nye skal have invitationskode, og brugere ser kun egne data", async () => {
  const x = await setup();
  assert.equal((await x.login("11111", "a@x.dk")).data.nyBruger, true); assert.equal((await x.login("11111", "a@x.dk", "gæt")).status, 403);
  const a = await x.login("11111", "a@x.dk", "invitation"), b = await x.login("22222", "b@x.dk", "invitation"); assert.equal(a.data.admin, true); assert.equal(b.data.admin, false);
  assert.equal((await x.login("22222", "b@x.dk")).status, 200, "ingen kode anden gang");
  const t = Date.now(); await handleLogin(x.env, x.req(a.c), "/api/me/save", { data: { me: { v: { navn: "A" }, t }, admin: { v: true, t }, sub: { v: "x", t } } });
  const da = (await handleLogin(x.env, x.req(a.c), "/api/me")).data, db = (await handleLogin(x.env, x.req(b.c), "/api/me")).data;
  assert.deepEqual(da.data, { me: { navn: "A" } }); assert.deepEqual(db.data, {});
  const gl = await handleLogin(x.env, x.req(a.c), "/api/me/save", { data: { me: { v: { navn: "gammel" }, t: t - 1000 } } }); assert.equal(gl.data.newer.me.v.navn, "A");
  assert.equal((await handleLogin(x.env, x.req(b.c), "/api/users", {})).status, 403); assert.equal((await handleLogin(x.env, x.req(b.c), "/api/users/delete", { id: "11111" })).status, 403);
  assert.equal((await handleLogin(x.env, x.req(""), "/api/me")).status, 401); assert.equal((await handleLogin(x.env, x.req(a.c), "/api/users", {})).data.users.length, 2);
  await x.env.KV.put("mail:1", JSON.stringify({ ejer: "22222" })); await handleLogin(x.env, x.req(a.c), "/api/users/delete", { id: "22222" });
  assert.equal(await session(x.env, x.req(b.c)), null); assert.equal(x.env.KV.m.has("mail:1"), false);
  await handleLogin(x.env, x.req(a.c), "/api/logout", {}); assert.equal(await session(x.env, x.req(a.c)), null); x.close();
});

test("administratoren bestemmes af mailen, og inviterede slipper for koden", async () => {
  const x = await setup(); x.env.ADMIN_HASH = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from("chef@x.dk"))).toString("hex");
  const b = await x.login("22222", "b@x.dk", "invitation"); assert.equal(b.data.admin, false, "først, men ikke administrator");
  const a = await x.login("11111", "Chef@x.dk"); assert.equal(a.status, 200); assert.equal(a.data.admin, true);
  const go = (c, p, d) => handleLogin(x.env, x.req(c), p, d);
  assert.equal((await go(b.c, "/api/users/invite", { email: "c@x.dk" })).status, 403); assert.equal((await go(a.c, "/api/users/invite", { email: "ikke en mail" })).status, 400);
  assert.equal((await x.login("33333", "c@x.dk")).status, 403); await go(a.c, "/api/users/invite", { email: " C@x.dk " }); assert.equal((await x.login("33333", "c@x.dk")).status, 200);
  await go(a.c, "/api/users/delete", { id: "33333" }); assert.equal((await x.login("33333", "c@x.dk")).status, 403, "fjernet bruger kan ikke bare komme igen"); x.close();
});
