// Google-login. Serveren tjekker Googles underskrift og laver sin egen session i en HttpOnly-cookie.
// Nye brugere skal kende invitationskoden én gang. Hver bruger har sit eget dokument: user:<id>
import { checkKode } from "./ai.mjs";
import { validMail } from "./mail.mjs";
const enc = new TextEncoder(), DAY = 86400, SES = "klokke_s", NON = "klokke_n";
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const rnd = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const erAdmin = async (env, u) => env.ADMIN_HASH ? (await sha(String(u.email || "").toLowerCase())) === env.ADMIN_HASH : !!u.admin;
const inviter = async (env) => (await env.KV.get("inviter", "json")) || [];
const cookie = (req, n) => (req.headers.get("Cookie") || "").split(/;\s*/).find((c) => c.startsWith(n + "="))?.slice(n.length + 1) || "";
const setC = (n, v, age) => `${n}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
export const loginReady = (env) => !!(env.GOOGLE_CLIENT_ID && (env.APP_KODE || env.KODE_HASH));

// Felter, der følger kontoen. Alt andet afvises.
export const FELTER = ["me", "prefs", "marks", "ai", "own", "design", "foto", "led", "mail"];
const MAX = 3e6;

export async function verifyGoogle(env, token, nonce, now = Date.now()) {
  const p = String(token || "").split("."); if (p.length !== 3) throw Error("format");
  const dec = (x) => JSON.parse(new TextDecoder().decode(b64u(x))), h = dec(p[0]), c = dec(p[1]);
  if (h.alg !== "RS256") throw Error("alg");
  const r = await fetch(env.GOOGLE_CERTS || "https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(10000) });
  const jwk = (await r.json()).keys?.find((k) => k.kid === h.kid); if (!jwk) throw Error("kid");
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(p[2]), enc.encode(p[0] + "." + p[1])))) throw Error("sig");
  if (!["https://accounts.google.com", "accounts.google.com"].includes(c.iss) || c.aud !== env.GOOGLE_CLIENT_ID) throw Error("aud");
  if (!(c.exp * 1000 > now - 60e3) || !nonce || c.nonce !== (await sha(nonce))) throw Error("nonce");
  if (!/^\d{5,40}$/.test(c.sub) || !c.email_verified) throw Error("sub");
  return { sub: c.sub, email: String(c.email).slice(0, 200), name: String(c.name || "").slice(0, 100) };
}

export async function startLogin(env, req) {
  const n = rnd(), o = new URL(req.url).origin;
  const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: o + "/", response_type: "id_token", scope: "openid email profile", nonce: await sha(n), prompt: "select_account" });
  return new Response(null, { status: 302, headers: { Location: "https://accounts.google.com/o/oauth2/v2/auth?" + q, "Set-Cookie": setC(NON, n, 900), "Cache-Control": "no-store" } });
}

export async function session(env, req) {
  const t = cookie(req, SES); if (!/^[0-9a-f]{64}$/.test(t)) return null;
  const s = await env.KV.get("ses:" + (await sha(t)), "json"); if (!s) return null;
  const u = await env.KV.get("user:" + s.sub, "json");
  if (!u) return null;
  u.admin = await erAdmin(env, u); // afgøres hver gang, ikke af det gemte
  return { sub: s.sub, u };
}
export async function usersList(env) { const out = []; for (const { name } of (await env.KV.list({ prefix: "user:" })).keys) { const u = await env.KV.get(name, "json"); if (u) out.push({ id: name.slice(5), email: u.email, name: u.name, admin: await erAdmin(env, u) }); } return out; }
const pub = (x) => ({ sub: x.sub, email: x.u.email, name: x.u.name, admin: !!x.u.admin, data: x.u.data || {}, t: x.u.t || {} });

// Svar: {status, data, cookies}
export async function handleLogin(env, req, path, b) {
  const fail = (status, error, more) => ({ status, data: { error, ...more } });
  if (path === "/api/login/finish") {
    if (!loginReady(env)) return fail(503, "Google-login er ikke sat op endnu");
    let g; try { g = await verifyGoogle(env, b.token, cookie(req, NON)); } catch (e) { console.error("login", e); return fail(401, "Login lykkedes ikke. Prøv igen."); }
    let u = await env.KV.get("user:" + g.sub, "json");
    if (!u) {
      const inviteret = (await inviter(env)).includes(g.email.toLowerCase()) || (await erAdmin(env, { email: g.email }));
      if (!inviteret && !b.kode) return fail(403, "Skriv invitationskoden for at oprette din profil", { nyBruger: true });
      const no = inviteret ? null : await checkKode(env, b); if (no) return { status: 403, data: { ...no.data, nyBruger: true } };
      const all = (await env.KV.list({ prefix: "user:" })).keys; if (all.length >= 30) return fail(429, "Der er ikke plads til flere profiler");
      u = { created: new Date().toISOString(), admin: all.length === 0, data: {}, t: {} };
    }
    Object.assign(u, { email: g.email, name: g.name }); u.admin = await erAdmin(env, u);
    await env.KV.put("user:" + g.sub, JSON.stringify(u));
    const t = rnd(); await env.KV.put("ses:" + (await sha(t)), JSON.stringify({ sub: g.sub }), { expirationTtl: 180 * DAY });
    return { status: 200, data: pub({ sub: g.sub, u }), cookies: [setC(SES, t, 180 * DAY), setC(NON, "", 0)] };
  }
  const me = await session(env, req); if (!me) return fail(401, "Log ind igen", { logget: false });
  if (path === "/api/me") return { status: 200, data: pub(me) };
  if (path === "/api/me/save") {
    // Nyeste ændring vinder for hvert felt
    const u = me.u; u.data ||= {}; u.t ||= {}; let changed = false; const newer = {};
    for (const k of FELTER) {
      const x = b.data?.[k];
      if (x && Number.isFinite(x.t) && x.t <= Date.now() + 5 * 60e3 && x.t > (u.t[k] || 0)) { u.data[k] = x.v; u.t[k] = x.t; changed = true; }
      else if (x && (u.t[k] || 0) > x.t) newer[k] = { v: u.data[k], t: u.t[k] };
    }
    const s = JSON.stringify(u); if (s.length > MAX) return fail(413, "Profilen fylder for meget");
    if (changed) await env.KV.put("user:" + me.sub, s);
    return { status: 200, data: { ok: true, newer } };
  }
  if (path === "/api/logout") { await env.KV.delete("ses:" + (await sha(cookie(req, SES)))); return { status: 200, data: { ok: true }, cookies: [setC(SES, "", 0)] }; }
  const wipe = async (sub) => {
    await env.KV.delete("user:" + sub);
    for (const { name } of (await env.KV.list({ prefix: "ses:" })).keys) if ((await env.KV.get(name, "json"))?.sub === sub) await env.KV.delete(name);
    for (const p of ["sub:", "mail:"]) for (const { name } of (await env.KV.list({ prefix: p })).keys) if ((await env.KV.get(name, "json"))?.ejer === sub) await env.KV.delete(name);
  };
  if (path === "/api/me/delete") { await wipe(me.sub); return { status: 200, data: { ok: true }, cookies: [setC(SES, "", 0)] }; }
  if (!me.u.admin) return fail(403, "Kun for administratoren");
  if (path === "/api/users") return { status: 200, data: { users: await usersList(env), inviter: await inviter(env) } };
  if (path === "/api/users/invite" || path === "/api/users/uninvite") {
    const m = String(b.email || "").trim().toLowerCase(), l = (await inviter(env)).filter((x) => x !== m);
    if (path.endsWith("/invite")) { if (!validMail(m)) return fail(400, "Tjek mailadressen"); if (l.length >= 100) return fail(429, "Listen er fuld"); l.push(m); }
    await env.KV.put("inviter", JSON.stringify(l)); return { status: 200, data: { inviter: l } };
  }
  if (path === "/api/users/delete") { if (b.id === me.sub || !/^\d+$/.test(String(b.id))) return fail(400, "Du kan ikke slette dig selv her"); const ud = await env.KV.get("user:" + b.id, "json"); await wipe(String(b.id)); if (ud) await env.KV.put("inviter", JSON.stringify((await inviter(env)).filter((x) => x !== ud.email.toLowerCase()))); return { status: 200, data: { ok: true } }; }
  return fail(404, "Findes ikke");
}
