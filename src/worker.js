import puppeteer from "@cloudflare/puppeteer";
import { sendWebPush, createVapidKeys, validateSubscription } from "./web-push.mjs";
import { runAgent, cleanJob } from "./agent.mjs";
import { cleanPrefs, ZIPS } from "./match.mjs";
import { handleAi, aiReady } from "./ai.mjs";

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const MAX_SUBS = 20;

async function subKey(endpoint) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
  return "sub:" + [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function vapid(env) {
  let k = await env.KV.get("vapid", "json");
  if (!k) { k = await createVapidKeys(); await env.KV.put("vapid", JSON.stringify(k)); }
  return k;
}
const deps = (env) => ({
  now: new Date(),
  openBrowser: env.BROWSER ? () => puppeteer.launch(env.BROWSER) : null,
  push: async (sub, payload) => sendWebPush(sub, await vapid(env), payload),
});

async function api(req, env, path) {
  if (req.method === "GET" && path === "/api/jobs") {
    const s = (await env.KV.get("state", "json")) || { jobs: {}, sources: {} };
    return json({ jobs: Object.values(s.jobs).filter((j) => j.teacher && j.done).map(cleanJob), sources: Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { okAt: v.okAt, triedAt: v.triedAt, failSince: v.failSince, error: v.failSince ? v.error : undefined }])), lastRun: s.lastRun || null, zips: ZIPS, ai: aiReady(env) });
  }
  if (req.method === "GET" && path === "/api/push/key") return json({ publicKey: (await vapid(env)).publicKey });
  if (req.method !== "POST") return json({ error: "Findes ikke" }, 404);
  if (req.headers.get("Origin") !== new URL(req.url).origin) return json({ error: "Ikke tilladt" }, 403);

  if (path === "/api/check") {
    const s = await env.KV.get("state", "json");
    if (s?.lastRun && Date.now() - Date.parse(s.lastRun) < 5 * 60e3) return json({ ok: true, fresh: true });
    await runAgent(env, deps(env), { jobnet: false });
    return json({ ok: true });
  }
  let body;
  try { body = await req.json(); } catch { return json({ error: "Ugyldig forespørgsel" }, 400); }

  if (path === "/api/ai") { const r = await handleAi(env, body); return json(r.data, r.status); }
  if (path === "/api/push/subscribe") {
    let sub;
    try { sub = validateSubscription(body.subscription); } catch (e) { return json({ error: e.message }, 400); }
    const key = await subKey(sub.endpoint);
    const old = await env.KV.get(key, "json");
    if (!old && (await env.KV.list({ prefix: "sub:" })).keys.length >= MAX_SUBS) return json({ error: "Der er ikke plads til flere telefoner" }, 429);
    const prefs = cleanPrefs(body.prefs);
    // Job, der allerede ligger i listen, giver ikke besked – kun nye (gælder også, når man tilføjer et postnummer)
    const s = (await env.KV.get("state", "json")) || { jobs: {} };
    const known = Object.values(s.jobs).filter((j) => j.done).map((j) => j.id);
    await env.KV.put(key, JSON.stringify({ sub, prefs, follow: (Array.isArray(body.follow) ? body.follow : []).map((x) => String(x).slice(0, 400)).slice(0, 60), reminded: old?.reminded || [], notified: [...new Set([...(old?.notified || []), ...known])] }));
    if (!old) {
      const r = await deps(env).push(sub, { title: "Klokken er sat til 🔔", body: "Jeg ringer, så snart der er et nyt lærerjob til dig.", tag: "velkommen", url: "./" });
      if (r.state !== "accepted") return json({ ok: true, warning: r.detail });
    }
    return json({ ok: true });
  }
  if (path === "/api/push/unsubscribe") { await env.KV.delete(await subKey(String(body.endpoint || ""))); return json({ ok: true }); }
  return json({ error: "Findes ikke" }, 404);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/")) return new Response("Findes ikke", { status: 404 });
    try { return await api(req, env, path); } catch (e) { console.error("api", path, e); return json({ error: "Noget gik galt. Prøv igen om lidt." }, 500); }
  },
  async scheduled(_e, env, ctx) { ctx.waitUntil(runAgent(env, deps(env)).catch((e) => { console.error("agent", e); throw e; })); },
};
