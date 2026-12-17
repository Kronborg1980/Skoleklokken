// Selve agenten: hent → vurdér → gem → ring.
import { classify, wants, normTitle, daysBetween, ZIPS } from "./match.mjs";
import { fetchKommune, fetchLaererjob, readJobnet, fetchDetail, isCandidate } from "./sources.mjs";

const JOBNET_EVERY = 115 * 60e3; // hver 2. time, så den gratis browser-kvote rækker
const MAX_DETAILS = 8;
const DOWN_ALERT_H = 24;
export const SOURCE_NAMES = { kommune: "Hjørring Kommune", laererjob: "lærerjob.dk", jobnet: "Jobnet" };
const hourDK = (d) => +new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Copenhagen" }).format(d);

export const cleanJob = (j) => ({ id: j.id, title: j.title, employer: j.employer, url: j.url, zip: j.zip, town: ZIPS[j.zip] || null, deadline: j.deadline, firstSeen: j.firstSeen, mine: j.mine, other: j.other, level: j.level, source: SOURCE_NAMES[j.source] });

export async function runAgent(env, { now, openBrowser, push }, opt = {}) {
  const state = (await env.KV.get("state", "json")) || { jobs: {}, sources: {} };
  const iso = now.toISOString(), today = iso.slice(0, 10);
  const src = (n) => (state.sources[n] ||= { okAt: null, failSince: null });
  const run = async (name, fn) => {
    const s = src(name);
    s.triedAt = iso;
    try { const jobs = await fn(); Object.assign(s, { okAt: iso, failSince: null, error: null, alerted: false, count: jobs.length }); return jobs; }
    catch (e) { console.error("kilde", name, e); s.failSince ||= iso; s.error = String(e.message || e).slice(0, 140); return []; }
  };

  let found = (await Promise.all([run("kommune", () => fetchKommune(env)), run("laererjob", () => fetchLaererjob(env, now))])).flat();

  let browser = null, page = null;
  const jn = src("jobnet"), h = hourDK(now);
  const jobnetDue = opt.jobnet ?? (h >= 6 && h < 23 && (!jn.triedAt || now - Date.parse(jn.triedAt) >= JOBNET_EVERY));
  try {
    if (jobnetDue) {
      found = found.concat(await run("jobnet", async () => {
        if (!openBrowser) throw Error("Browseren er ikke slået til i Cloudflare");
        browser = await openBrowser();
        page = await browser.newPage();
        return readJobnet(page, env, jn.okAt, now);
      }));
    }

    // Samme job kan ligge flere steder – behold ét, men lær af begge
    const byTitle = new Map(Object.values(state.jobs).map((j) => [normTitle(j.title), j]));
    for (const f of found) {
      if (!isCandidate(f)) continue;
      const dup = state.jobs[f.id] || byTitle.get(normTitle(f.title));
      if (dup) {
        dup.lastSeen = iso;
        dup.zip ||= f.zip; dup.deadline ||= f.deadline; dup.teaser ||= f.teaser;
        continue;
      }
      const j = { ...f, firstSeen: iso, lastSeen: iso, tries: 0, done: false };
      state.jobs[j.id] = j;
      byTitle.set(normTitle(j.title), j);
    }

    let n = 0;
    for (const j of Object.values(state.jobs)) {
      if (j.done || n >= MAX_DETAILS) continue;
      if (j.source === "jobnet" && j.readable && !page && j.tries < 2) continue; // venter på næste browser-tur
      n++;
      let d = null;
      try { d = await fetchDetail(env, j, page, now); } catch (e) { console.error("detalje", j.id, e); j.tries++; }
      if (!d && j.tries < 2) continue;
      if (d) { j.zip ||= ZIPS[d.zip] ? d.zip : d.zip ? "andet" : null; j.deadline = d.deadline || j.deadline; }
      Object.assign(j, classify(j, d?.text || ""), { done: true });
      delete j.teaser;
    }
  } finally { if (browser) await browser.close().catch(() => {}); }

  for (const j of Object.values(state.jobs)) {
    const gone = j.deadline ? j.deadline < today : daysBetween(j.firstSeen.slice(0, 10), today) > 45 && daysBetween(j.lastSeen.slice(0, 10), today) > 3;
    if (gone) delete state.jobs[j.id];
  }
  state.lastRun = iso;

  const downs = Object.keys(SOURCE_NAMES).filter((k) => { const s = src(k); return s.failSince && !s.alerted && now - Date.parse(s.failSince) > DOWN_ALERT_H * 3600e3; });
  downs.forEach((k) => (src(k).alerted = true));
  await env.KV.put("state", JSON.stringify(state)); // gem før der ringes

  await ring(env, Object.values(state.jobs).filter((j) => j.done && j.teacher), push, downs);
  return state;
}

export function message(jobs) {
  if (jobs.length > 3) return [{ title: `${jobs.length} nye lærerjob 🔔`, body: jobs.slice(0, 3).map((j) => j.title).join(" · "), tag: "flere", url: "./", ids: jobs.map((j) => j.id) }];
  return jobs.map((j) => ({
    title: j.level === "top" ? `Nyt job med ${list(j.mine)} 🔔` : "Nyt lærerjob 🔔",
    body: [j.title, [j.employer, ZIPS[j.zip]].filter(Boolean).join(", "), j.deadline ? `Frist ${+j.deadline.slice(8)}/${+j.deadline.slice(5, 7)}` : ""].filter(Boolean).join("\n").slice(0, 400),
    tag: j.id.slice(0, 60), url: `./#${encodeURIComponent(j.id)}`, ids: [j.id],
  }));
}
const list = (a) => { const l = a.map((s) => s.toLowerCase()); return l.length > 1 ? l.slice(0, -1).join(", ") + " og " + l.at(-1) : l[0]; };

async function ring(env, jobs, push, downs) {
  const { keys } = await env.KV.list({ prefix: "sub:" });
  const alive = new Set(jobs.map((j) => j.id));
  for (const { name } of keys) {
    const s = await env.KV.get(name, "json");
    if (!s) continue;
    const seen = new Set(s.notified || []);
    const fresh = jobs.filter((j) => !seen.has(j.id) && wants(s.prefs, j));
    let changed = false, expired = false;
    const msgs = message(fresh);
    for (const k of downs) msgs.push({ title: "Skoleklokken har et problem", body: `Jeg har ikke kunnet læse ${SOURCE_NAMES[k]} i et døgn. Bed Lasse om at se på det.`, tag: "fejl-" + k, url: "./", ids: [] });
    for (const { ids, ...payload } of msgs) {
      const r = await push(s.sub, payload);
      if (r.state === "accepted") { ids.forEach((i) => seen.add(i)); changed = changed || ids.length > 0; }
      else if (r.state === "expired") { expired = true; break; }
      else console.error("push", r.detail); // prøves igen ved næste tjek
    }
    if (expired) await env.KV.delete(name);
    else if (changed) await env.KV.put(name, JSON.stringify({ ...s, notified: [...seen].filter((i) => alive.has(i)) }));
  }
}
