// Henter opslag fra tre kilder. Hver kilde kaster en fejl, hvis siden ikke kan læses,
// så et ændret design aldrig ligner "ingen nye job".
import { isCandidate, parseDate, zipFromTown, daysBetween, ZIPS } from "./match.mjs";
import { adresseI } from "./adr.mjs";

const UA = "Skoleklokken/1.0 (privat jobagent; +https://github.com/Kronborg1980)";
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aelig: "æ", oslash: "ø", aring: "å", AElig: "Æ", Oslash: "Ø", Aring: "Å", eacute: "é", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•" };
export const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== "#") return ENT[e] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
});
export const strip = (h) => decode(h.replace(/<(script|style|select|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, "\n"))
  .replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
const line = (h) => strip(h).replace(/\s+/g, " ").trim();

async function getHtml(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "da" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) { await r.body?.cancel(); throw Error(`Siden svarede ${r.status}`); }
  return r.text();
}

/* ---------- Hjørring Kommune (via Akademikernes Jobbank) ---------- */
const JB = (env) => env.JOBBANK_BASE || "https://jobbank.dk";
export function parseJobbank(html, base = "https://jobbank.dk") {
  const hits = [...html.matchAll(/<a\b[^>]*href="(?:https?:\/\/[^"/]+)?(\/job\/(\d+)\/hjorring-kommune\/[^"?]*)[^"]*"/gi)];
  const out = new Map();
  hits.forEach((m, i) => {
    const seg = html.slice(m.index, hits[i + 1]?.index ?? m.index + 6000);
    const title = line(seg.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || "");
    if (!title || out.has(m[2])) return;
    const p = line(seg.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || "");
    out.set(m[2], { id: "jb" + m[2], source: "kommune", title, employer: "Hjørring Kommune", teaser: p.startsWith(title) ? p.slice(title.length).trim() : p, url: base + m[1], zip: null, deadline: null });
  });
  return [...out.values()];
}
export async function fetchKommune(env) {
  const jobs = parseJobbank(await getHtml(JB(env) + "/virksomheder/26584/jobs/hjorring-kommune/"), JB(env));
  if (!jobs.length) throw Error("Kunne ikke finde opslag på siden");
  return jobs;
}
export function parseJobbankDetail(html, now) {
  const h1 = html.search(/<h1\b/i);
  const text = strip(html.slice(Math.max(0, h1))).split(/\n(?:Hovedkontor|Lignende (?:job|opslag)|Andre job|Mere info om virksomheden)/i)[0].slice(0, 12000);
  const place = text.match(/(?:Lokation|Ansættelsessted|Arbejdssted|Adresse)\s*:?[\s\S]{0,140}?\b(9\d{3})\b/i);
  const dl = text.match(/Ansøgningsfrist\s*:?\s*(?:d\.)?\s*([^\n]{4,30}|\n[^\n]{4,30})/i);
  return { text, zip: place?.[1] || null, deadline: dl ? parseDate(dl[1], now) : null };
}

/* ---------- lærerjob.dk (Fagbladet Folkeskolen) ---------- */
const LJ = (env) => env.LAERERJOB_BASE || "https://www.laererjob.dk";
export function parseLaererjob(html, base = "https://www.laererjob.dk", now) {
  const total = +(strip(html).match(/(\d+)\s+job\s+matcher/i)?.[1] ?? NaN);
  const hits = [...html.matchAll(/<h2\b[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const jobs = hits.map((m, i) => {
    const href = decode(m[1]);
    const seg = strip(html.slice(m.index + m[0].length, hits[i + 1]?.index ?? m.index + 3000));
    const lines = seg.split("\n").filter(Boolean);
    const flat = seg.replace(/\s+/g, " ");
    const meta = flat.match(/\|\s*([^|]+?)\s*\|\s*Ansøgningsfrist:\s*([\d-]+)/i);
    const id = href.match(/jobnet=(\d+)/)?.[1] || href.match(/-(\d+)\/?(?:\?|$)/)?.[1] || href;
    return { id: "lj" + id, source: "laererjob", title: line(m[2]), employer: lines[0] || "", teacher: /lærer/i.test(lines[1] || ""), teaser: "", url: new URL(href, base + "/").href, town: meta?.[1] || "", zip: zipFromTown(meta?.[1]), deadline: meta ? parseDate(meta[2], now) : null };
  }).filter((j) => j.title);
  return { total, jobs };
}
export async function fetchLaererjob(env, now) {
  const out = [];
  for (let off = 0; off < 50; off += 10) {
    const { total, jobs } = parseLaererjob(await getHtml(`${LJ(env)}/job/region-nordjylland/${off ? `?offset=${off}` : ""}`), LJ(env), now);
    if (Number.isNaN(total) || (total > off && !jobs.length)) throw Error("Siden har fået nyt design");
    out.push(...jobs);
    if (off + 10 >= total) break;
  }
  return [...new Map(out.map((j) => [j.id, j])).values()].filter((j) => j.zip);
}
export function parseLaererjobDetail(html, title) {
  const t = strip(html), i = t.indexOf(title);
  return { text: t.slice(i < 0 ? 0 : i).split(/\nHot jobs/i)[0].slice(0, 12000), zip: null, deadline: null };
}

/* ---------- Jobnet (kræver en rigtig browser) ---------- */
const JN = (env) => env.JOBNET_BASE || "https://jobnet.dk";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Kører inde på siden
export function readResults() {
  const main = document.querySelector("main") || document.body;
  const m = main.innerText.match(/(\d[\d.]*)\s+stilling(?:er)?\b|Ingen stillinger/i);
  const cards = [];
  for (const h of main.querySelectorAll("h2, [role=heading][aria-level='2']")) {
    const a = h.closest("a[href]");
    if (!a) continue;
    let card = a;
    for (let i = 0; i < 8 && card.parentElement && !/Publiceret/i.test(card.innerText); i++) card = card.parentElement;
    const text = card.innerText, title = h.innerText.replace(/\s+/g, " ").trim();
    cards.push({
      title, url: a.href,
      employer: a.innerText.replace(/\s+/g, " ").trim().replace(title, "").trim(),
      teaser: [...card.querySelectorAll("p")].filter((p) => !a.contains(p)).map((p) => p.innerText.trim()).sort((x, y) => y.length - x.length)[0] || "",
      zip: (text.match(/(?:^|\n)\s*(\d{4})\s+[A-ZÆØÅ]/) || [])[1] || null,
      tid: (text.match(/(?:^|\n)\s*(Fuldtid|Deltid)\s*(?:\n|$)/) || [])[1] || "",
      deadline: (text.match(/Frist:\s*([^\n]+)/i) || [])[1] || "",
      published: (text.match(/Publiceret\s+([^\n]+)/i) || [])[1] || "",
    });
  }
  return { total: m ? (m[1] ? +m[1].replace(/\./g, "") : 0) : null, cards };
}
// Let udgave til at vente med: kun antal kort og datoen på det sidste
function countCards() {
  const c = [...(document.querySelector("main") || document.body).querySelectorAll("h2")].filter((h) => h.closest("a[href]"));
  const d = [...document.querySelectorAll("main time")].map((x) => x.innerText).filter((t) => /Publiceret/i.test(t)).at(-1) || "";
  return { n: c.length, last: d.replace(/Publiceret/i, "").trim() };
}
function clickMore() {
  const b = [...document.querySelectorAll("main button")].find((x) => /Indlæs flere/i.test(x.innerText));
  if (b) b.click();
  return !!b;
}
async function until(page, fn, test, ms) {
  const end = Date.now() + ms;
  let v;
  do { v = await page.evaluate(fn).catch(() => null); if (v && test(v)) return v; await sleep(300); } while (Date.now() < end);
  return v;
}

// Nyeste først. Stopper når vi når opslag, der er ældre end sidste vellykkede tjek.
export async function readJobnet(page, env, queries, now, info = []) {
  const all = new Map();
  for (const { q, since, max = 25 } of queries) {
    const url = `${JN(env)}/find-job?${q ? `searchString=${encodeURIComponent(q)}&` : ""}postalCode=9800&kmRadius=45&orderType=PublicationDate`;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
    let r = await until(page, readResults, (v) => v.total === 0 || (v.total > 0 && v.cards.length > 0), 15000);
    if (r?.total === 0) { await sleep(env.JOBNET_BASE ? 50 : 2500); r = await page.evaluate(readResults).catch(() => r); } // "0 stillinger" kan blinke, før listen er hentet
    if (!q && r?.total === 0) throw Error("Jobnet viste en tom liste");
    if (!r || r.total === null) throw Error("Jobnet svarede ikke som ventet");
    if (r.total > 0 && !r.cards.length) throw Error("Jobnet har fået nyt design");
    let c = { n: r.cards.length, last: r.cards.at(-1)?.published }, nok = false, svag = 0;
    const start = c.n;
    for (let i = 0; i < max && c.n < r.total; i++) {
      const last = parseDate(c.last, now, "past");
      if (since && last && daysBetween(last, since.slice(0, 10)) > 2) { nok = true; break; }
      const n = c.n;
      if (!(await page.evaluate(clickMore))) { if (++svag > 3) break; await sleep(800); c = (await page.evaluate(countCards).catch(() => null)) || c; continue; }
      c = (await until(page, countCards, (v) => v.n > n, 10000)) || c;
      if (c.n <= n && ++svag > 2) break;
    }
    if (c.n > start) r = (await page.evaluate(readResults).catch(() => null)) || r;
    info.push({ q, total: r.total, fik: r.cards.length, helt: nok || r.cards.length >= r.total * 0.9 });
    for (const c of r.cards) {
      const uuid = c.url.match(/find-job\/([0-9a-f-]{36})/i)?.[1];
      const id = "jn" + (uuid || c.url);
      all.set(id, { id, source: "jobnet", title: c.title, employer: c.employer, teaser: c.teaser, url: uuid ? `${JN(env)}/find-job/${uuid}` : c.url, readable: !!uuid, zip: c.zip, tid: c.tid === "Fuldtid" ? "fuld" : c.tid === "Deltid" ? "del" : undefined, deadline: parseDate(c.deadline, now), published: parseDate(c.published, now, "past") });
    }
  }
  return [...all.values()].filter((j) => ZIPS[j.zip]);
}
export async function readJobnetDetail(page, job, now) {
  await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 25000 });
  const text = await until(page, () => (document.querySelector("main")?.innerText || ""), (t) => /Publiceret/i.test(t) && t.length > 200, 12000);
  if (!text || !/Publiceret/i.test(text)) throw Error("Opslaget kunne ikke læses");
  return { text: text.slice(0, 12000), adr: adresseI(text), zip: null, deadline: parseDate(text.match(/Ansøgningsfrist\s*\n\s*([^\n]+)/i)?.[1], now) };
}

export async function fetchDetail(env, job, page, now) {
  if (job.source === "jobnet") return job.readable && page ? readJobnetDetail(page, job, now) : { text: "", zip: null, deadline: null };
  if (job.source === "deep") return { text: job.full || "", zip: null, deadline: null };
  const html = await getHtml(job.url);
  return job.source === "kommune" ? parseJobbankDetail(html, now) : parseLaererjobDetail(html, job.title);
}
export { isCandidate };
