// Selve agenten: hent → vurdér → gem → ring.
import { nytBred } from "./bred.mjs";
import { laesKrav, laesFag } from "./ai.mjs";
import { FAG, hoved, mine, jobFag, classify, wants, normTitle, daysBetween, ZIPS, isTeacherTitle } from "./match.mjs";
import { deepSearch } from "./deep.mjs";
import { adrKlar, adresseI, stedPos } from "./adr.mjs";
import { kravBesked } from "./krav.mjs";
import { hjBesked } from "./hjaelp.mjs";
import { mailRound } from "./mail.mjs";
import { fetchKommune, fetchLaererjob, readJobnet, fetchDetail, isCandidate } from "./sources.mjs";

const JOBNET_EVERY = 115 * 60e3; // hver 2. time, så den gratis browser-kvote rækker
const MAX_DETAILS = 8;
const DOWN_ALERT_H = 24;
export const SOURCE_NAMES = { kommune: "Hjørring Kommune", laererjob: "lærerjob.dk", jobnet: "Jobnet", deep: "dybdesøgningen" };
const MAIN_Q = ["lærer", "underviser", "tysk"], EXTRA_Q = ["skole", "engelsk", "vikar", "efterskole", "sprogcenter"]; // de ekstra skiftes, to ad gangen
const hourDK = (d) => +new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Copenhagen" }).format(d);

export const cleanJob = (j) => ({ id: j.id, bred: j.bred || undefined, title: j.title, employer: j.employer, url: j.url, zip: j.zip, town: ZIPS[j.zip] || null, adr: j.adr || undefined, pos: j.pos || undefined, via: j.via, deadline: j.deadline, tid: j.tid || undefined, firstSeen: j.firstSeen, br: j.br, krav: j.krav, teaser: j.bred ? j.teaser : undefined, readable: !!j.readable, fag: j.bred ? [] : jobFag(j), hoved: j.hoved, gerne: j.gerne, laest: !!j.txt, sure: j.sure, source: SOURCE_NAMES[j.source] });

export async function runAgent(env, { now, openBrowser, push, sendMail }, opt = {}) {
  const state = (await env.KV.get("state", "json")) || { jobs: {}, sources: {} };
  const iso = now.toISOString(), today = iso.slice(0, 10);
  const src = (n) => (state.sources[n] ||= { okAt: null, failSince: null });
  const run = async (name, fn) => {
    const s = src(name);
    s.triedAt = iso;
    try { const jobs = await fn(); Object.assign(s, { okAt: iso, failSince: null, error: null, alerted: false, count: jobs.length }); return jobs; }
    catch (e) { console.error("kilde", name, e); s.failSince ||= iso; s.error = String(e.message || e).slice(0, 140); return []; }
  };

  // jobbank.dk afviser servere (403). Kilden er derfor slukket, medmindre JOBBANK_BASE sættes efter aftale med dem.
  if (!env.JOBBANK_BASE) delete state.sources.kommune;
  let found = (await Promise.all([...(env.JOBBANK_BASE ? [run("kommune", () => fetchKommune(env))] : []), run("laererjob", () => fetchLaererjob(env, now))])).flat();

  const bred = (await env.KV.get("bred", "json")) || { jobs: {} };
  let browser = null, page = null;
  const jn = src("jobnet"), h = hourDK(now);
  // Blev listen ikke hel, prøves igen ved næste halve time – højst 3 gange om dagen
  const dag = now.toISOString().slice(0, 10), igen = jn.igen?.d === dag ? jn.igen.n : 0;
  const halv = !!jn.triedAt && !jn.helt && igen < 3 && now - Date.parse(jn.triedAt) >= 25 * 60e3;
  const jobnetDue = opt.jobnet ?? (h >= 6 && h < 23 && (!jn.triedAt || halv || now - Date.parse(jn.triedAt) >= JOBNET_EVERY));
  try {
    if (jobnetDue) {
      found = found.concat(await run("jobnet", async () => {
        if (!openBrowser) throw Error("Browseren er ikke slået til i Cloudflare");
        browser = await openBrowser();
        page = await browser.newPage();
        const q = (jn.q ||= {}), extra = [...EXTRA_Q].sort((a, b) => (q[a] || "").localeCompare(q[b] || "")).slice(0, 1);
        // Den tomme søgning giver alle job i området. Første gang hentes hele listen.
        const qs = ["", ...MAIN_Q, ...extra].map((x) => ({ q: x, since: x === "" && !jn.helt ? null : q[x] || null, max: x === "" && !jn.helt ? 80 : 25 }));
        if (!jn.helt) jn.igen = { d: dag, n: igen + 1 };
        jn.info = []; jn.laesefejl = null;
        const jobs = await readJobnet(page, env, qs, now, jn.info);
        for (const x of qs) q[x.q] = iso;
        if (jn.info[0]?.helt) jn.helt = true;
        return jobs;
      }));
    }

    // Hele nettet, én gang i døgnet om morgenen (eller når man beder om det)
    const dp = state.sources.deep;
    if (env.GEMINI_API_KEY && (opt.deep || (opt.jobnet === undefined && h >= 6 && (!dp?.triedAt || now - Date.parse(dp.triedAt) >= 20 * 3600e3)))) found = found.concat(await run("deep", () => deepSearch(env, now)));

    if (jobnetDue) await opdaterBred(env, bred, found, iso);

    // Samme job kan ligge flere steder – behold ét, men lær af begge
    const byTitle = new Map(Object.values(state.jobs).map((j) => [normTitle(j.title), j]));
    for (const f of found) {
      if (!isCandidate(f)) continue;
      const dup = state.jobs[f.id] || byTitle.get(normTitle(f.title));
      if (dup) {
        dup.lastSeen = iso;
        dup.zip ||= f.zip; dup.tid ||= f.tid; dup.deadline ||= f.deadline; dup.teaser ||= f.teaser;
        continue;
      }
      const j = { ...f, firstSeen: iso, lastSeen: iso, tries: 0, done: false };
      state.jobs[j.id] = j;
      byTitle.set(normTitle(j.title), j);
    }

    let n = 0;
    const foerst = (j) => (isTeacherTitle(j.title) || j.teacher ? 0 : 1); // sikre lærerjob læses først
    for (const j of Object.values(state.jobs).sort((a, b) => foerst(a) - foerst(b))) {
      if (n >= MAX_DETAILS) continue;
      if (j.done && j.teacher && !j.txt && (j.source !== "jobnet" || (j.readable && page))) { // fundet før AI'en kom til: hent teksten nu
        n++;
        try { const d = await fetchDetail(env, j, page, now); await env.KV.put("text:" + j.id, d.text.slice(0, 9000), { expirationTtl: 150 * 86400 }); j.txt = 1; if (d.adr) j.adr = d.adr; } catch (e) { console.error("tekst", j.id, e); jn.laesefejl = String(e.message || e).slice(0, 120); }
      }
      if (j.done) continue;
      if (j.source === "jobnet" && j.readable && !page && j.tries < 2) continue; // venter på næste browser-tur
      n++;
      let d = null;
      try { d = await fetchDetail(env, j, page, now); } catch (e) { console.error("detalje", j.id, e); j.tries++; jn.laesefejl = String(e.message || e).slice(0, 120); }
      if (!d && j.tries < 2 && !(j.zip && isTeacherTitle(j.title))) continue; // et sikkert lærerjob vises med det samme og læses senere
      if (d?.adr) j.adr = d.adr;
      if (d) { j.zip ||= ZIPS[d.zip] ? d.zip : d.zip ? "andet" : null; j.deadline = d.deadline || j.deadline; }
      Object.assign(j, classify(j, d?.text || ""), { done: true });
      if (j.teacher) j.txt = d ? 1 : 0;
      if (j.teacher) await env.KV.put("text:" + j.id, (d?.text || j.teaser || "").slice(0, 9000), { expirationTtl: 150 * 86400 }); // til AI'en
      delete j.teaser; delete j.full;
    }
    let a = 0;
    for (const j of Object.values(state.jobs)) { // arbejdsstedets adresse og position, én gang pr. job
      if (!j.teacher || !j.done || !j.txt || a >= 10) continue;
      if (j.adr === undefined) { a++; j.adr = adresseI(await env.KV.get("text:" + j.id)); }
      if (adrKlar(env) && j.adr && !j.pos && j.via !== "ingen") { a++; try { const p = await stedPos(env, j.adr); j.pos = p?.pos || null; j.via = p?.via || "ingen"; } catch (e) { break; } }
    }
    let m = 0;
    for (const j of Object.values(state.jobs)) {
      if (!env.GEMINI_API_KEY || !j.teacher || !j.txt || j.hoved || (j.fagFejl || 0) >= 3 || m++ >= 8) continue;
      try { Object.assign(j, await laesFag(env, j.title, (await env.KV.get("text:" + j.id)) || "", FAG)); } catch (e) { console.error("fag", j.id, e); j.fagFejl = (j.fagFejl || 0) + 1; }
    }
  } finally { if (browser) await browser.close().catch(() => {}); }

  for (const j of Object.values(state.jobs)) {
    const gone = j.deadline ? j.deadline < today : daysBetween(j.firstSeen.slice(0, 10), today) > 45 && daysBetween(j.lastSeen.slice(0, 10), today) > 3;
    if (gone) delete state.jobs[j.id];
  }
  state.lastRun = iso;

  const downs = Object.keys(SOURCE_NAMES).filter((k) => { const s = state.sources[k]; return s?.failSince && !s.alerted && now - Date.parse(s.failSince) > DOWN_ALERT_H * 3600e3; });
  downs.forEach((k) => (src(k).alerted = true));
  await env.KV.put("state", JSON.stringify(state)); // gem før der ringes

  const alle = [...Object.values(state.jobs).filter((j) => j.done && j.teacher), ...Object.values(bred.jobs)];
  await ring(env, alle, push, downs, now);
  if (sendMail) await mailRound(env, alle, sendMail, now, h);
  return state;
}

export async function opdaterBred(env, bred, found, iso) {
  const today = iso.slice(0, 10), titler = new Map(Object.values(bred.jobs).map((j) => [normTitle(j.title) + j.zip, j]));
  for (const f of found) {
    if (!f.zip || !ZIPS[f.zip]) continue;
    const dup = bred.jobs[f.id] || titler.get(normTitle(f.title) + f.zip);
    if (dup) { dup.lastSeen = iso; dup.deadline ||= f.deadline; dup.tid ||= f.tid; continue; }
    const j = nytBred(f, iso); bred.jobs[j.id] = j; titler.set(normTitle(j.title) + j.zip, j);
  }
  for (const j of Object.values(bred.jobs)) if (j.deadline ? j.deadline < today : daysBetween(j.firstSeen.slice(0, 10), today) > 45) delete bred.jobs[j.id];
  if (env.GEMINI_API_KEY) {
    const tvivl = Object.values(bred.jobs).filter((j) => j.krav === "måske" && !j.ai).slice(0, 240);
    for (let i = 0; i < tvivl.length; i += 60) { const del = tvivl.slice(i, i + 60); try { await laesKrav(env, del); del.forEach((j) => (j.ai = 1)); } catch (e) { console.error("krav", e); break; } }
  }
  await env.KV.put("bred", JSON.stringify(bred));
}

// Læser ét opslag med det samme, når nogen åbner det
export async function laesNu(env, id, openBrowser, now) {
  const state = (await env.KV.get("state", "json")) || { jobs: {}, sources: {} }, bred = (await env.KV.get("bred", "json")) || { jobs: {} };
  const t = state.jobs[id], b = bred.jobs[id], j = t || b; if (!j) return { status: 404, data: { error: "Jobbet findes ikke længere" } };
  let text = await env.KV.get("text:" + id), adr;
  if (!text || !j.txt) {
    if (j.source === "jobnet" && !j.readable) return { status: 409, data: { error: "Opslaget ligger på firmaets egen side. Åbn det, og brug “Indsæt et job selv”, hvis du vil have hjælp." } };
    const dk = "laes:" + now.toISOString().slice(0, 10), used = +(await env.KV.get(dk)) || 0;
    if (j.source === "jobnet") { if (used >= 30) return { status: 429, data: { error: "Jeg har læst nok opslag i dag. Jeg læser flere i morgen." } }; await env.KV.put(dk, String(used + 1), { expirationTtl: 172800 }); }
    let browser = null;
    try {
      const page = j.source === "jobnet" ? await (browser = await openBrowser()).newPage() : null;
      const d = await fetchDetail(env, j, page, now); text = d.text; adr = d.adr; if (!text) throw Error("tomt"); if (d.deadline) j.deadline = d.deadline;
    } catch (e) { console.error("læs", id, e); return { status: 502, data: { error: "Opslaget kunne ikke læses lige nu. Prøv igen om lidt." } }; }
    finally { if (browser) await browser.close().catch(() => {}); }
    await env.KV.put("text:" + id, text.slice(0, 9000), { expirationTtl: 150 * 86400 });
  }
  adr ||= j.adr || adresseI(text); let pos = j.pos;
  if (adr && !pos && adrKlar(env)) pos = (await stedPos(env, adr).catch(() => null))?.pos;
  for (const x of [t, b]) if (x) { x.txt = 1; x.adr = adr || ""; if (pos) x.pos = pos; }
  if (t && !t.hoved && env.GEMINI_API_KEY) try { Object.assign(t, await laesFag(env, t.title, text, FAG)); } catch (e) { console.error("fag", e); }
  if (t) await env.KV.put("state", JSON.stringify(state)); if (b) await env.KV.put("bred", JSON.stringify(bred));
  return { status: 200, data: { teacher: t ? cleanJob(t) : null, bred: b ? cleanJob(b) : null } };
}

export function message(jobs, prefs = {}) {
  const bredt = prefs.mode === "bred";
  jobs = [...jobs].sort((a, b) => rank(prefs, a) - rank(prefs, b));
  if (jobs.length > 3) return [{ title: `${jobs.length} nye ${bredt ? "job" : "lærerjob"}`, body: jobs.slice(0, 3).map((j) => j.title).join(" · "), tag: "flere", url: "./", ids: jobs.map((j) => j.id) }];
  return jobs.map((j) => ({
    title: bredt ? "Nyt job" : hoved(prefs, j).length ? `Nyt job med ${list(hoved(prefs, j))}` : mine(prefs, j).length ? `Nyt lærerjob, gerne ${list(mine(prefs, j))}` : "Nyt lærerjob",
    body: [j.title, [j.employer, ZIPS[j.zip]].filter(Boolean).join(", "), j.deadline ? `Frist ${+j.deadline.slice(8)}/${+j.deadline.slice(5, 7)}` : ""].filter(Boolean).join("\n").slice(0, 400),
    tag: j.id.slice(0, 60), url: `./#job=${encodeURIComponent(j.id)}`, actions: [{ action: "skriv", title: "Lav udkast" }, { action: "se", title: "Se jobbet" }], ids: [j.id],
  }));
}
const rank = (p, j) => { const i = (p.fag || []).indexOf(hoved(p, j)[0]), g = (p.fag || []).indexOf(mine(p, j)[0]); return i >= 0 ? i : g >= 0 ? 50 + g : 99; };
const list = (a) => { const l = a.map((s) => s.toLowerCase()); return l.length > 1 ? l.slice(0, -1).join(", ") + " og " + l.at(-1) : l[0]; };

async function ring(env, jobs, push, downs, now) {
  const h = hourDK(now), today = now.toISOString().slice(0, 10);
  const { keys } = await env.KV.list({ prefix: "sub:" });
  const alive = new Set(jobs.map((j) => j.id));
  for (const { name } of keys) {
    const s = await env.KV.get(name, "json");
    if (!s) continue;
    const seen = new Set(s.notified || []);
    const fresh = jobs.filter((j) => !seen.has(j.id) && wants(s.prefs, j) && (!j.bred || j.firstSeen > (s.since || "")));
    let changed = false, expired = false;
    const msgs = message(fresh, { fag: ["Tysk", "Dansk", "Engelsk"], ...s.prefs });
    for (const k of downs) msgs.push({ title: "Skoleklokken har et problem", body: `Jeg har ikke kunnet læse ${SOURCE_NAMES[k]} i et døgn. Skriv til den, der passer appen.`, tag: "fejl-" + k, url: "./", ids: [] });
    // Gemte job, hvor fristen nærmer sig
    const reminded = new Set(s.reminded || []);
    if (h >= 8 && h < 20) for (const j of jobs) {
      if (!j.deadline || !(s.follow || []).includes(j.id) || reminded.has(j.id)) continue;
      const left = daysBetween(today, j.deadline);
      if (left >= 0 && left <= 2) msgs.push({ title: left === 0 ? "Sidste frist er i dag ⏰" : left === 1 ? "Fristen er i morgen ⏰" : "Fristen er om 2 dage ⏰", body: j.title, tag: "frist-" + j.id.slice(0, 50), url: `./#job=${encodeURIComponent(j.id)}`, ids: [], remind: j.id });
    }
    const kb = kravBesked(s.krav, s.kravSendt, now, h); let kravSendt = s.kravSendt || [];
    if (kb) { const { id, ...besked } = kb; msgs.push({ ...besked, ids: [], krav: id }); }
    const hb = hjBesked(s.hj, s.krav, s.kravSendt || [], now, h);
    if (hb) { const { id, ...besked } = hb; msgs.push({ ...besked, ids: [], krav: id }); }
    for (const { ids, remind, krav, ...payload } of msgs) {
      const r = await push(s.sub, payload);
      if (r.state === "accepted") { ids.forEach((i) => seen.add(i)); changed = changed || ids.length > 0; if (remind) { reminded.add(remind); changed = true; } if (krav) { kravSendt = [...kravSendt, krav].slice(-60); changed = true; } }
      else if (r.state === "expired") { expired = true; break; }
      else console.error("push", r.detail); // prøves igen ved næste tjek
    }
    if (expired) await env.KV.delete(name);
    else if (changed) await env.KV.put(name, JSON.stringify({ ...s, kravSendt, reminded: [...reminded].filter((i) => alive.has(i)), notified: [...seen].filter((i) => alive.has(i)) }));
  }
}
