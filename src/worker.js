import puppeteer from "@cloudflare/puppeteer";
import { sendWebPush, createVapidKeys, validateSubscription } from "./web-push.mjs";
import { runAgent, cleanJob, opdaterBred, laesNu } from "./agent.mjs";
import { deepSearch } from "./deep.mjs";
import { wants, cleanPrefs, ZIPS } from "./match.mjs";
import { handleAi, aiReady, checkKode } from "./ai.mjs";
import { mailReady, validMail, saveMail, stopMail, stopByToken, smtpSend } from "./mail.mjs";
import { loginReady, startLogin, handleLogin, session } from "./login.mjs";
import { withConfig, setup, kodeSat } from "./setup.mjs";
import { cleanKrav } from "./krav.mjs";
import { cleanHj } from "./hjaelp.mjs";
import { adrKlar, findAdresse, koer } from "./adr.mjs";
import { connect } from "cloudflare:sockets";

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const MAX_SUBS = 60;

async function subKey(endpoint) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
  return "sub:" + [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function vapid(env) {
  let k = await env.KV.get("vapid", "json");
  if (!k) { k = await createVapidKeys(); await env.KV.put("vapid", JSON.stringify(k)); }
  return k;
}
const gmail = () => connect({ hostname: "smtp.gmail.com", port: 465 }, { secureTransport: "on", allowHalfOpen: false });
const deps = (env) => ({
  now: new Date(),
  openBrowser: env.BROWSER ? () => puppeteer.launch(env.BROWSER) : null,
  sendMail: mailReady(env) ? (m) => smtpSend(gmail(), { user: env.GMAIL_USER.trim(), pass: env.GMAIL_KODE.replace(/\s/g, ""), ...m }) : null,
  push: async (sub, payload) => sendWebPush(sub, await vapid(env), payload),
});

async function api(req, env, path) {
  if (req.method === "GET" && path === "/api/jobs") {
    const s = (await env.KV.get("state", "json")) || { jobs: {}, sources: {} };
    return json({ jobs: Object.values(s.jobs).filter((j) => j.teacher && j.done).map(cleanJob), sources: Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { okAt: v.okAt, triedAt: v.triedAt, fund: k === "deep" ? v.count : undefined, info: v.info, laesefejl: v.laesefejl || undefined, failSince: v.failSince, error: v.failSince ? v.error : undefined }])), lastRun: s.lastRun || null, zips: ZIPS, ai: aiReady(env), mail: mailReady(env), kodeSat: kodeSat(env), login: loginReady(env), adr: adrKlar(env) });
  }
  if (req.method === "GET" && path === "/api/push/key") return json({ publicKey: (await vapid(env)).publicKey });
  if (req.method === "GET" && path === "/api/login") return loginReady(env) ? startLogin(env, req) : json({ error: "Google-login er ikke sat op endnu" }, 503);
  if (req.method === "GET" && path === "/api/me") { const r = await handleLogin(env, req, path, {}); return json(r.data, r.status); }
  if (path === "/api/mail/afmeld") {
    const t = new URL(req.url).searchParams.get("t") || "", page = (x) => new Response(`<!DOCTYPE html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Skoleklokken</title><body style="font:18px/1.5 system-ui;background:#14163a;color:#fff;padding:40px 24px;max-width:480px;margin:auto"><h1>Skoleklokken</h1>${x}`, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
    if (req.method === "POST") { await stopByToken(env, t); return page("<p>Du får ikke flere mails.</p>"); }
    return page(`<form method="post"><p>Vil du stoppe mails om nye job?</p><button style="font:700 18px system-ui;padding:14px 22px;border-radius:14px;border:0;background:#ffc94d">Ja, stop mails</button></form>`);
  }
  if (req.method !== "POST") return json({ error: "Findes ikke" }, 404);
  if (req.headers.get("Origin") !== new URL(req.url).origin) return json({ error: "Ikke tilladt" }, 403);

  if (path === "/api/check") {
    const s = await env.KV.get("state", "json");
    if (s?.lastRun && Date.now() - Date.parse(s.lastRun) < 5 * 60e3) return json({ ok: true, fresh: true });
    await runAgent(env, deps(env), { jobnet: false });
    return json({ ok: true });
  }
  let body;
  try { body = await req.json(); if (!body || typeof body !== "object") throw 0; } catch { return json({ error: "Ugyldig forespørgsel" }, 400); }

  if (/^\/api\/(login\/finish|me\/(save|delete)|logout|users(\/(delete|invite|uninvite))?)$/.test(path)) {
    const r = await handleLogin(env, req, path, body), res = json(r.data, r.status);
    for (const c of r.cookies || []) res.headers.append("Set-Cookie", c);
    return res;
  }
  // Logget ind giver adgang uden kode. Feltet må aldrig komme udefra.
  body.bruger = (await session(env, req))?.sub || null;
  if (path === "/api/ai") { const r = await handleAi(env, body); return json(r.data, r.status); }
  if (path === "/api/setup") { const r = await setup(env.RAW || env, body, { tryGmail: (x) => smtpSend(gmail(), x) }); return json(r.data, r.status); }
  if (path === "/api/bred") { // kun de job, der passer til personens valg
    const p = cleanPrefs({ ...body.prefs, mode: "bred" }), b = (await env.KV.get("bred", "json")) || { jobs: {} };
    const alle = Object.values(b.jobs), jobs = alle.filter((j) => wants(p, j)).sort((x, y) => y.firstSeen.localeCompare(x.firstSeen) || (x.krav === "nej" ? 0 : 1) - (y.krav === "nej" ? 0 : 1));
    return json({ jobs: jobs.slice(0, 150).map(cleanJob), total: jobs.length, ialt: alle.length, dyb: (await env.KV.get("dyb:" + (body.bruger || "kode"), "json")) || null });
  }
  if (path === "/api/adresse" || path === "/api/koer") { // hjemmeadressen sendes videre, men gemmes ikke her
    if (!adrKlar(env)) return json({ error: "Adresser kræver en gratis nøgle. Den sættes ind under Kode og nøgler." }, 503);
    const no = body.bruger ? null : await checkKode(env, body); if (no) return json(no.data, no.status);
    try {
      if (path === "/api/adresse") { const q = String(body.q || "").trim(); return q.length < 4 ? json({ error: "Skriv vej, nummer og by" }, 400) : json({ fund: await findAdresse(env, q) }); }
      const r = await koer(env, body.fra, body.til); return r ? json({ veje: r }) : json({ error: "Ugyldig placering" }, 400);
    } catch (e) { return json({ error: e.message }, 503); }
  }
  if (path === "/api/laes") {
    const no = body.bruger ? null : await checkKode(env, body); if (no) return json(no.data, no.status);
    const r = await laesNu(env, String(body.id || ""), deps(env).openBrowser, new Date()); return json(r.data, r.status);
  }
  if (path === "/api/deep" && body.prefs?.mode === "bred") {
    if (!aiReady(env)) return json({ error: "Dybdesøgning kræver, at AI er slået til" }, 503);
    const no = body.bruger ? null : await checkKode(env, body); if (no) return json(no.data, no.status);
    const k = "dyb:" + (body.bruger || "kode"); const sidst = await env.KV.get(k, "json"); if (sidst?.okAt && Date.now() - Date.parse(sidst.okAt) < 30 * 60e3) return json({ error: "Jeg har lige søgt hele nettet igennem. Prøv igen om en halv time." }, 429);
    try {
      const p = cleanPrefs(body.prefs), fund = await deepSearch(env, new Date(), fetch, p), b = (await env.KV.get("bred", "json")) || { jobs: {} }, før = Object.keys(b.jobs).length;
      await opdaterBred(env, b, fund, new Date().toISOString());
      for (const f of fund) if (f.full && b.jobs[f.id] && !b.jobs[f.id].txt) { await env.KV.put("text:" + f.id, f.full.slice(0, 9000), { expirationTtl: 150 * 86400 }); b.jobs[f.id].txt = 1; }
      await env.KV.put("bred", JSON.stringify(b)); const nye = Math.max(0, Object.keys(b.jobs).length - før);
      await env.KV.put(k, JSON.stringify({ okAt: new Date().toISOString(), fund: fund.length }));
      return json({ ok: true, nye });
    } catch (e) { console.error("dyb", e); return json({ error: String(e.message).slice(0, 140) }, 503); }
  }
  if (path === "/api/deep") {
    if (!aiReady(env)) return json({ error: "Dybdesøgning kræver, at AI er slået til" }, 503);
    const no = body.bruger ? null : await checkKode(env, body); if (no) return json(no.data, no.status);
    const last = (await env.KV.get("state", "json"))?.sources?.deep?.okAt;
    if (last && Date.now() - Date.parse(last) < 30 * 60e3) return json({ error: "Jeg har lige søgt hele nettet igennem. Prøv igen om en halv time." }, 429);
    const before = Object.keys((await env.KV.get("state", "json"))?.jobs || {}), s = await runAgent(env, deps(env), { jobnet: false, deep: true });
    if (s.sources.deep.failSince) return json({ error: s.sources.deep.error }, 503);
    return json({ ok: true, nye: Object.values(s.jobs).filter((j) => j.teacher && j.done && !before.includes(j.id)).length });
  }
  if (path === "/api/mail" || path === "/api/mail/stop") {
    if (!mailReady(env)) return json({ error: "Mail er ikke slået til endnu" }, 503);
    const no = body.bruger ? null : await checkKode(env, body); if (no) return json(no.data, no.status);
    const to = String(body.to || "").trim(); if (!validMail(to)) return json({ error: "Tjek mailadressen" }, 400);
    if (path === "/api/mail/stop") { await stopMail(env, to); return json({ ok: true }); }
    const s = (await env.KV.get("state", "json")) || { jobs: {} };
    const br = Object.values(((await env.KV.get("bred", "json")) || { jobs: {} }).jobs);
    try { const r = await saveMail(env, { ...body, to, ejer: body.bruger }, [...Object.values(s.jobs).filter((j) => j.done && j.teacher), ...br], deps(env).sendMail, new URL(req.url).origin); return r.error ? json(r, 429) : json({ ok: true }); }
    catch (e) { console.error("mail", e); return json({ error: String(e.message).slice(0, 140) }, 502); }
  }
  if (path === "/api/push/subscribe") {
    let sub;
    try { sub = validateSubscription(body.subscription); } catch (e) { return json({ error: e.message }, 400); }
    const key = await subKey(sub.endpoint);
    const old = await env.KV.get(key, "json");
    if (!old && (await env.KV.list({ prefix: "sub:" })).keys.length >= MAX_SUBS) return json({ error: "Der er ikke plads til flere telefoner" }, 429);
    const prefs = cleanPrefs(body.prefs);
    // Job, der allerede ligger i listen, giver ikke besked – kun nye (gælder også, når man tilføjer et postnummer)
    const s = (await env.KV.get("state", "json")) || { jobs: {} };
    const since = old && JSON.stringify(old.prefs) === JSON.stringify(prefs) ? old.since : new Date().toISOString(); // alle slags job: kun dem, der kommer herefter
    const known = Object.values(s.jobs).filter((j) => j.done).map((j) => j.id);
    await env.KV.put(key, JSON.stringify({ sub, prefs, since, ejer: body.bruger, krav: cleanKrav(body.krav), hj: cleanHj(body.hj), kravSendt: old?.kravSendt || [], follow: (Array.isArray(body.follow) ? body.follow : []).map((x) => String(x).slice(0, 400)).slice(0, 60), reminded: old?.reminded || [], notified: [...new Set([...(old?.notified || []), ...known])] }));
    if (!old) {
      const r = await deps(env).push(sub, { title: "Beskeder er slået til", body: "Du får besked, så snart der er et nyt job til dig.", tag: "velkommen", url: "./" });
      if (r.state !== "accepted") return json({ ok: true, warning: r.detail });
    }
    return json({ ok: true });
  }
  if (path === "/api/push/test") {
    const k = await subKey(String(body.endpoint || "")), s = await env.KV.get(k, "json");
    if (!s) return json({ error: "Slå klokken fra og til igen" }, 404);
    if (s.test && Date.now() - s.test < 30e3) return json({ error: "Vent et halvt minut, og prøv igen" }, 429);
    await env.KV.put(k, JSON.stringify({ ...s, test: Date.now() }));
    const r = await deps(env).push(s.sub, { title: "Prøvebesked", body: "Sådan ser det ud, når der kommer et nyt job.", tag: "proeve", url: "./" });
    return r.state === "accepted" ? json({ ok: true }) : json({ error: "Beskeden kunne ikke sendes. Slå klokken fra og til igen." }, 502);
  }
  if (path === "/api/push/unsubscribe") { await env.KV.delete(await subKey(String(body.endpoint || ""))); return json({ ok: true }); }
  return json({ error: "Findes ikke" }, 404);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/")) return new Response("Findes ikke", { status: 404 });
    try { const e = await withConfig(env); e.RAW = env; return await api(req, e, path); } catch (e) { console.error("api", path, e); return json({ error: "Noget gik galt. Prøv igen om lidt." }, 500); }
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(withConfig(env).then((e) => runAgent(e, deps(e))).catch((e) => { console.error("agent", e); throw e; })); },
};
