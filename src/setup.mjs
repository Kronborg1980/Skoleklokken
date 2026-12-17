// Opsætning inde fra appen. Nøgler gemmes i KV, sendes aldrig ud igen, og kan kun ændres med familiens kode.
// Hemmeligheder sat i Cloudflare vinder altid over dem fra appen.
import { checkKode, hashKode } from "./ai.mjs";
import { findAdresse } from "./adr.mjs";
const KEYS = ["GOOGLE_CLIENT_ID", "GEMINI_API_KEY", "GMAIL_USER", "GMAIL_KODE", "KODE_HASH", "KODE_SALT", "ORS_KEY"];

export async function withConfig(env) {
  const c = (await env.KV.get("cfg", "json")) || {}, e = Object.create(env);
  for (const k of KEYS) if (!env[k] && c[k]) e[k] = c[k];
  return e;
}
export const kodeSat = (env) => !!(env.APP_KODE || env.KODE_HASH);

export async function setup(raw, b, { tryGmail, now = new Date() }) {
  const env = await withConfig(raw), cfg = (await raw.KV.get("cfg", "json")) || {}, kode = String(b.kode || "").trim();
  const fail = (status, error) => ({ status, data: { error } });
  if (kodeSat(env)) { const no = await checkKode(env, b, now); if (no) return no; }
  else {
    if (kode.length < 6 || kode.length > 100) return fail(400, "Koden skal være på mindst 6 tegn");
    cfg.KODE_SALT = crypto.randomUUID(); cfg.KODE_HASH = await hashKode(kode, cfg.KODE_SALT);
  }
  const key = String(b.gemini || "").trim(), user = String(b.gmail || "").trim(), pass = String(b.gmailKode || "").replace(/\s/g, "");
  if (key) {
    if (!/^[\w.-]{20,200}$/.test(key)) return fail(400, "Gemini-nøglen ser forkert ud. Kopiér den igen.");
    const r = await fetch(`${raw.AI_BASE || "https://generativelanguage.googleapis.com"}/v1beta/models?pageSize=1`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    await r?.body?.cancel().catch(() => {});
    if (!r || r.status >= 500) return fail(502, "Kunne ikke få fat i Google lige nu. Prøv igen.");
    if (!r.ok) return fail(400, "Google afviste Gemini-nøglen. Kopiér den igen.");
    cfg.GEMINI_API_KEY = key;
  }
  const ors = String(b.ors || "").trim();
  if (ors) {
    if (!/^[\w.=+/-]{20,400}$/.test(ors)) return fail(400, "Adresse-nøglen ser forkert ud. Kopiér den igen.");
    try { await findAdresse({ ORS_BASE: raw.ORS_BASE, ORS_KEY: ors }, "Hjørring Station"); } catch (e) { return [401, 403].includes(e.status) ? fail(400, "Adresse-nøglen blev afvist. Kopiér den igen.") : fail(502, e.message); }
    cfg.ORS_KEY = ors;
  }
  const cid = String(b.clientId || "").trim();
  if (cid) { if (!/^\d+-[\w]+\.apps\.googleusercontent\.com$/.test(cid)) return fail(400, "Klient-id'et skal slutte på .apps.googleusercontent.com"); cfg.GOOGLE_CLIENT_ID = cid; }
  if (user || pass) {
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(user) || !pass) return fail(400, "Udfyld både Gmail og app-adgangskode");
    if (!/^[a-z]{16}$/i.test(pass)) return fail(400, "App-adgangskoden er 16 bogstaver fra Google, ikke din normale kode");
    try { await tryGmail({ user, pass }); } catch (e) { console.error("gmail-test", e); return fail(400, /afviste/.test(e.message) ? "Gmail afviste app-adgangskoden. Lav en ny, og prøv igen." : "Kunne ikke logge på Gmail lige nu. Prøv igen."); }
    cfg.GMAIL_USER = user; cfg.GMAIL_KODE = pass;
  }
  await raw.KV.put("cfg", JSON.stringify(cfg));
  const has = (k) => !!(raw[k] || cfg[k]);
  return { status: 200, data: { ok: true, kodeSat: true, ai: has("GEMINI_API_KEY"), mail: has("GMAIL_USER") && has("GMAIL_KODE"), login: has("GOOGLE_CLIENT_ID"), adr: has("ORS_KEY") } };
}
