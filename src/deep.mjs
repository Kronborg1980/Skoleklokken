// Dybdesøgning: AI'en søger på hele nettet med Google. Hvert fund åbnes og tjekkes, før det kommer på listen.
import { ZIPS, zipFromTown, parseDate, normTitle } from "./match.mjs";
import { strip, decode } from "./sources.mjs";

const AREA = "Hjørring, Hirtshals, Vrå, Sindal, Bindslev, Tårs, Løkken, Brønderslev, Frederikshavn, Sæby, Østervrå og Jerslev";
const MISSIONS = [
  "alle slags skoler i Vendsyssel, hvor der skal undervises i TYSK (tysklærer, lærer til tysk, tysk og engelsk osv.) – det vigtigste fag, så søg ekstra grundigt",
  "folkeskoler i Hjørring Kommune (bl.a. Hjørring Sydøstskole, Hjørring Nordvestskole, Hjørringskolen, Skolecenter Hirtshals, Sindal Skolecenter, Løkken-Vrå Skole og Tårs Skole), også barselsvikariater og årsvikariater",
  "friskoler, privatskoler, realskoler, efterskoler og specialskoler i Vendsyssel – kig også på skolernes egne hjemmesider under job/ledige stillinger",
  "undervisning af unge og voksne i Vendsyssel: VUC, FGU, sprogcentre, ungdomsskoler, erhvervsskoler og dansk for udlændinge",
  "folkeskoler i Brønderslev og Frederikshavn kommuner, især stillinger med dansk, engelsk eller tysk",
];
const prompt = (what, today) => `Dags dato er ${today}. Brug Google-søgning grundigt (flere forskellige søgninger) og find LEDIGE lærerstillinger, der kan søges NU, hos ${what}.
Området er ${AREA}. Kun rigtige, aktuelle opslag med ansøgningsfrist i dag eller senere (eller uden frist). Medtag ikke gamle opslag, kurser, pædagog-, leder- eller elevstillinger. Gæt aldrig. Find du intet, så svar [].
Svar KUN med en JSON-liste: [{"title":"opslagets præcise titel","employer":"skole","town":"by","zip":"postnummer","deadline":"ÅÅÅÅ-MM-DD eller tom","url":"direkte link til selve opslaget"}]`;

const bredPrompt = (p, today) => `Dags dato er ${today}. Brug Google-søgning grundigt (mange forskellige søgninger) og find LEDIGE job, der kan søges NU i eller tæt på ${p.zips.map((z) => ZIPS[z]).join(", ")}.
Det skal være job inden for: ${[...p.br, ...p.ord].join(", ") || "alle brancher"}.${p.ufag ? " Kun job, der kan søges UDEN uddannelse." : ""} Kig også på butikkers, hotellers og firmaers egne jobsider. Ingen gamle opslag, og gæt aldrig. Find du intet, så svar [].
Svar KUN med en JSON-liste: [{"title":"opslagets præcise titel","employer":"firma","town":"by","zip":"postnummer","deadline":"ÅÅÅÅ-MM-DD eller tom","url":"direkte link til selve opslaget"}]`;

export function parseList(t) {
  const a = t.indexOf("["), b = t.lastIndexOf("]");
  if (a < 0 || b <= a) return null;
  try { const l = JSON.parse(t.slice(a, b + 1)); return Array.isArray(l) ? l.filter((x) => x && typeof x.title === "string" && typeof x.url === "string") : null; } catch { return null; }
}
export function publicUrl(u) {
  try {
    const x = new URL(u), h = x.hostname.toLowerCase();
    if (!/^https?:$/.test(x.protocol) || !h.includes(".") || /^[\d.]+$|^\[|\.(local|internal|localhost)$/.test(h) || x.username || x.port) return null;
    return x;
  } catch { return null; }
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// Står titlen faktisk på siden?
export function titleOnPage(title, text) {
  const page = normTitleLong(text), w = normTitle(title).split(" ").filter((x) => x.length > 3);
  return w.length > 0 && w.filter((x) => page.includes(x)).length / w.length >= 0.7;
}
const normTitleLong = (t) => t.toLowerCase().replace(/[^a-z0-9æøå]+/g, " ");

export async function verify(item, domains, now, get = fetch) {
  const u = publicUrl(item.url), today = now.toISOString().slice(0, 10);
  if (!u) return null;
  const zip = ZIPS[item.zip] ? String(item.zip) : zipFromTown(item.town);
  if (!zip) return null;
  let deadline = /^\d{4}-\d\d-\d\d$/.test(item.deadline) ? item.deadline : null, text = "", sure = false, url = u.href;
  const r = await get(u.href, { headers: { "User-Agent": "Skoleklokken/1.0 (privat jobagent; +https://github.com/Kronborg1980)", "Accept-Language": "da" }, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (r?.ok && /html/.test(r.headers.get("content-type") || "")) {
    const html = (await r.text()).slice(0, 600000);
    text = strip(html).slice(0, 40000);
    if (!titleOnPage(item.title, text)) return null; // opdigtet eller fjernet
    if (/stillingen er (besat|udløbet)|opslaget er (udløbet|lukket)|fristen er overskredet/i.test(text)) return null;
    if (publicUrl(r.url)) url = r.url;
    const dl = text.match(/(?:ansøgningsfrist|frist)\s*:?\s*(?:er\s*)?(?:d\.|den)?\s*([^\n]{4,30}|\n[^\n]{4,30})/i);
    deadline = (dl && parseDate(dl[1], now)) || deadline;
    sure = true;
    const i = normTitle(item.title).split(" ")[0]; const at = text.toLowerCase().indexOf(i); text = text.slice(Math.max(0, at), Math.max(0, at) + 9000);
  } else {
    await r?.body?.cancel().catch(() => {});
    if (r && (r.status === 404 || r.status === 410)) return null;
    // Siden vil ikke læses af robotter: tages kun med, når Google selv har vist den
    if (![...domains].some((d) => d && (host(u.href) === d || host(u.href).endsWith("." + d)))) return null;
  }
  if (deadline && deadline < today) return null;
  const id = "dy" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normTitle(item.title) + zip)))].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { id, source: "deep", title: decode(String(item.title)).slice(0, 200), employer: String(item.employer || "").slice(0, 120), teaser: "", url, zip, deadline, sure, full: text };
}

export async function deepSearch(env, now, get = fetch, bredt = null) {
  const today = now.toISOString().slice(0, 10);
  const runs = await Promise.allSettled((bredt ? ["job"] : MISSIONS).map(async (m) => {
    const r = await fetch(`${env.AI_BASE || "https://generativelanguage.googleapis.com"}/v1beta/models/${env.MODEL || "gemini-3.5-flash"}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": env.GEMINI_API_KEY, "Content-Type": "application/json" }, signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: bredt ? bredPrompt(bredt, today) : prompt(m, today) }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 12000 } }),
    });
    if (!r.ok) { console.error("dyb", r.status, (await r.text()).slice(0, 300)); throw Error(`Google-søgningen svarede ${r.status}`); }
    const c = (await r.json()).candidates?.[0], t = (c?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
    const items = parseList(t);
    if (!items) throw Error("Google-søgningen gav et uklart svar");
    const domains = (c.groundingMetadata?.groundingChunks || []).flatMap((g) => [host(g.web?.uri || ""), String(g.web?.domain || g.web?.title || "").toLowerCase().replace(/^www\./, "")]).filter((d) => /^[\w.-]+\.\w+$/.test(d) && !d.includes("vertexaisearch"));
    return { items, domains };
  }));
  const ok = runs.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!ok.length) throw runs[0].reason;
  const domains = new Set(ok.flatMap((o) => o.domains));
  const uniq = [...new Map(ok.flatMap((o) => o.items).map((x) => [normTitle(x.title), x])).values()].slice(0, 25);
  return (await Promise.all(uniq.map((x) => verify(x, domains, now, get).catch(() => null)))).filter(Boolean);
}
