"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { stamp(k); try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Telefonen kunne ikke gemme det"); } };

/* ---------- Tilstand. Uden login bor det kun på telefonen, med login følger det kontoen ---------- */
const STD = { me: () => ({ navn: "", uddannelse: "Læreruddannet", erfaring: "", styrker: "", vigtigt: "", stil: "" }), prefs: () => ({ zips: ["9800"], fag: [] }), marks: () => ({}), ai: () => ({}), own: () => [], design: () => ({ tpl: "top", color: "#1d4f8c", cv: true }), foto: () => "", led: () => "aurora", mail: () => ({ to: "", mode: "straks", on: false }) };
let me, prefs, marks, ai, own, design, foto, mail;
const LEDNAVN = { aurora: "Aurora", rolig: "Rolig", hav: "Hav", grafit: "Grafit", farver: "Farverig" };
const SET = { me: (v) => (me = v), prefs: (v) => (prefs = v), marks: (v) => (marks = v), ai: (v) => (ai = v), own: (v) => (own = v), design: (v) => (design = v), foto: (v) => (foto = v), mail: (v) => (mail = v), led: (v) => (document.documentElement.dataset.led = LEDNAVN[v] ? v : "aurora") };
let stamps = load("t", {}), dirty = new Set(load("dirty", [])), konto = load("konto", null), kode = load("kode", ""), henter = false, flushT;
function stamp(k) { // husk hvornår noget er ændret, så kontoen kan følge med
  if (!STD[k] || henter) return;
  stamps[k] = Date.now(); dirty.add(k);
  try { localStorage.setItem("t", JSON.stringify(stamps)); localStorage.setItem("dirty", JSON.stringify([...dirty])); } catch {}
  if (konto) { clearTimeout(flushT); flushT = setTimeout(flush, 12000); }
}
function indlaes() {
  for (const k in STD) SET[k](load(k, null) ?? STD[k]());
  if (!prefs.fag) { prefs.fag = ["Tysk", "Dansk", "Engelsk"]; prefs.byOk = true; }
  if (!prefs.mode && prefs.fag.length) prefs.mode = "laerer";
  for (const m of Object.values(marks)) if (!m.status) m.status = m.sogt ? "sogt" : m.gemt ? "gemt" : "";
}
indlaes();
const BR = ["Rengøring", "Butik", "Lager", "Køkken og café", "Hotel og ferie", "Fabrik", "Omsorg", "Børn", "Kørsel og bud", "Kontor og service", "Ude og håndværk"];
const bred = () => prefs.mode === "bred"; // alle slags job i stedet for kun lærerjob
const soeg = () => [...(prefs.br || []), ...(prefs.ord || [])];
const adgang = () => !!(konto || kode);
const AI_FELTER = ["navn", "uddannelse", "erfaring", "styrker", "vigtigt", "stil"]; // telefon, mail, adresse og foto sendes aldrig til AI'en
let chat = { hjaelp: [], samtale: [] }, mode = "hjaelp", samtaleJob = null, sprog = load("sprog", "dansk");
let data = { jobs: [], sources: {}, zips: { 9800: "Hjørring" }, ai: false }, loaded = false, view = "job", sub = null, cur = null, installEvt = null;
const lastVisit = load("visit", null);

const STATUS = { gemt: "Gemt", sogt: "Søgt", samtale: "Til samtale", fik: "Fik jobbet" };
const SKOLER = ["Hjørring Sydøstskole", "Hjørring Nordvestskole", "Hjørringskolen", "Hjørring Private Realskole", "Skolecenter Hirtshals", "Sindal Skolecenter", "Løkken-Vrå Skole", "Tårs Skole"];
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const ios = /iPhone|iPad/.test(navigator.userAgent);

/* ---------- Hjælpere ---------- */
function toast(t) { const el = $("#toast"); el.textContent = t; try { el.hidePopover(); el.showPopover(); } catch {} clearTimeout(toast.t); toast.t = setTimeout(() => { try { el.hidePopover(); } catch {} }, 4200); }
async function call(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(d.error || "Noget gik galt. Prøv igen om lidt."), { status: r.status });
  return d;
}
const aiOn = () => data.ai && adgang();
async function ask(task, extra = {}) {
  document.body.classList.add("busy");
  try { return await call("/api/ai", { kode, task, fag: bred() ? [] : prefs.fag, bredt: bred(), profile: Object.fromEntries(AI_FELTER.map((k) => [k, me[k]])), ...extra }); }
  catch (e) { if (e.status === 401 && kode) { kode = ""; save("kode", ""); } throw e; }
  finally { document.body.classList.remove("busy"); }
}
const slim = (j) => ({ id: j.id, title: j.title, employer: j.employer, town: j.town, deadline: j.deadline, text: j.text, uop: j.uop });
const jobById = (id) => data.jobs.find((j) => j.id === id) || own.find((j) => j.id === id) || marks[id]?.job;
const iMin = () => prefs.enhed === "min" && prefs.km && hjemPos();
const KMPRMIN = 0.85; // luftlinje-km pr. minut i bil, groft
// Kender vi køretiden, skal den holde; ellers går luftlinjen
const minOk = (j) => { if (!iMin()) return true; const v = vejMemo()[vejNoegle(j)]; return !v || v[1] <= prefs.min; };
const wants = (j) => (bred() ? !!j.bred : prefs.zips.includes(j.zip || "9800")) && minOk(j); // alle fag er med
const jobFag = (j) => j.fag || [...(j.mine || []), ...(j.other || [])];
const mine = (j) => prefs.fag.filter((f) => jobFag(j).includes(f)); // dine fag, det vigtigste først
const staerk = (j) => mine(j).filter((f) => !j.hoved || j.hoved.includes(f)); // fag, skolen faktisk søger
const rang = (j) => { const i = prefs.fag.indexOf(staerk(j)[0]), g = prefs.fag.indexOf(mine(j)[0]); return i >= 0 ? i : g >= 0 ? 50 + g : 99; };
const mangler = (j) => !bred() && !j.uop && j.source && prefs.fag[0] && jobFag(j).length > 0 && !jobFag(j).includes(prefs.fag[0]);
const matchOk = (j) => { const m = ai[j.id]?.match; return m && (m.laest || !j.source) ? m : null; }; // vurderinger lavet uden opslagets tekst tæller ikke
const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 2 ? "lige nu" : m < 60 ? `for ${m} min. siden` : m < 1440 ? `for ${Math.round(m / 60)} t. siden` : `for ${Math.round(m / 1440)} dage siden`; };
const M = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
function left(d) { const n = new Date(); return Math.round((Date.parse(d) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); }
// Byernes midtpunkter (GeoNames og Wikipedia). Job har kun postnummer, så afstanden er cirka og i lige linje.
const POS = { 9800: [57.464, 9.982], 9850: [57.588, 9.959], 9760: [57.354, 9.942], 9870: [57.471, 10.203], 9881: [57.542, 10.199], 9830: [57.383, 10.117], 9480: [57.37, 9.715], 9700: [57.27, 9.941], 9740: [57.285, 10.092], 9750: [57.341, 10.238], 9300: [57.332, 10.523], 9900: [57.441, 10.537], 9310: [57.109, 10.022], 9320: [57.165, 10.146], 9330: [57.16, 10.293], 9340: [57.148, 10.402], 9352: [57.276, 10.361], 9382: [57.194, 9.951], 9440: [57.162, 9.73], 9460: [57.097, 9.523], 9490: [57.221, 9.676], 9492: [57.252, 9.584], 9493: [57.272, 9.7], 9970: [57.492, 10.496], 9981: [57.535, 10.417], 9982: [57.592, 10.408], 9990: [57.721, 10.584], 9380: [57.132, 9.959], 9381: [57.162, 9.957], 9400: [57.059, 9.923], 9430: [57.118, 9.857] };
const langt = (a, b) => Math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 60);
const hjemPos = () => Array.isArray(prefs.hjem) ? prefs.hjem : POS[prefs.hjem] || null;
const hjemNavn = () => Array.isArray(prefs.hjem) ? prefs.hjemAdr || "din placering" : data.zips[prefs.hjem] || "";
const kmTil = (z) => { const h = hjemPos(); return h && POS[z] ? Math.round(langt(h, POS[z])) : null; };
// Alle byer inden for radius. Den nærmeste er altid med, så listen aldrig er tom.
const inden = (km) => { const z = Object.keys(data.zips).filter((x) => POS[x]).sort((a, b) => langt(hjemPos(), POS[a]) - langt(hjemPos(), POS[b])); return z.filter((x, i) => !i || langt(hjemPos(), POS[x]) <= km); };
const xy = (p) => [(p[1] - 9.42) * 60, (57.77 - p[0]) * 111.2].map((n) => n.toFixed(1));
const VISNAVN = ["9800", "9850", "9990", "9900", "9300", "9700", "9480", "9440", "9330", "9400"];
function radar() { // 1 enhed = 1 km
  const h = xy(hjemPos());
  return `<svg class="radar" viewBox="0 0 80 82" role="img" aria-label="Kort over byerne inden for ${prefs.km} km"><circle id="rCirkel" class="zone" cx="${h[0]}" cy="${h[1]}" r="${prefs.km}"/>${Object.keys(data.zips).filter((z) => POS[z]).map((z) => { const p = xy(POS[z]), v = +p[0] > 55 && z !== "9330" || ["9800", "9440", "9480"].includes(z); return `<g data-prik="${z}" class="${prefs.zips.includes(z) ? "med" : ""}"><circle cx="${p[0]}" cy="${p[1]}" r="1.1"/>${VISNAVN.includes(z) ? `<text x="${+p[0] + (v ? -2.6 : 2.6)}" y="${+p[1] + 1}" text-anchor="${v ? "end" : "start"}">${esc(data.zips[z])}</text>` : ""}</g>`; }).join("")}<circle class="hjem" cx="${h[0]}" cy="${h[1]}" r="1.9"/></svg>`;
}
const afstandTal = () => prefs.enhed === "min" ? prefs.min || 30 : prefs.km || 20;
const HURTIG = { km: [10, 20, 30, 40, 60], min: [15, 20, 30, 45, 60] };
function afstandKort() {
  const e = prefs.enhed === "min" ? "min" : "km", paa = !!prefs.km, t = afstandTal();
  return `<div class="card glass led afst"><h2>Hvor langt vil du køre?</h2>
    <div class="sprog" style="margin:12px 0 0"><button data-enhed="km" aria-pressed="${e === "km"}">Kilometer</button><button data-enhed="min" aria-pressed="${e === "min"}">Minutter i bil</button></div>
    <div class="afst-tal"><span>Højst</span><input id="kmTal" type="number" inputmode="numeric" min="${e === "min" ? 5 : 3}" max="${e === "min" ? 120 : 100}" value="${paa ? t : ""}" placeholder="${t}" aria-label="Højst ${e === "min" ? "minutter" : "km"}"><span>${e === "min" ? "min" : "km"}</span></div>
    <div class="forslag hurtig">${HURTIG[e].map((n) => `<button data-hurtig="${n}" aria-pressed="${paa && n === t}">${n} ${e}</button>`).join("")}</div>
    ${paa ? `<p class="s" id="kmAntal">${radiusTekst()}</p>${radar()}<p class="s">${e === "min" ? `Job, hvor jeg kender køretiden, skal holde sig under ${t} min. Resten vurderes ud fra afstanden.` : "Cirklen er i lige linje til byens midte."}${data.adr ? " Adresser og ruter: openrouteservice.org by HeiGIT, © OpenStreetMap." : ""}</p>` : `<p class="s" style="margin-top:10px">Skriv et tal eller tryk på et forslag. Så vælger jeg byerne for dig.</p>`}</div>`;
}
const saetAfstand = (n, enhed = prefs.enhed === "min" ? "min" : "km") => {
  n = Math.round(+n); if (!n || n < 1) return;
  prefs.enhed = enhed; if (enhed === "min") { prefs.min = Math.min(120, n); prefs.km = Math.max(3, Math.round(prefs.min * KMPRMIN)); } else prefs.km = Math.min(100, n);
  prefs.zips = inden(prefs.km); nytOmraade(); hentVeje();
};
const radiusTekst = () => `${prefs.zips.length} ${prefs.zips.length === 1 ? "by" : "byer"} er med`;
const nytOmraade = () => { prefs.byOk = true; if (bred()) return nySoegning(); save("prefs", prefs); sync(); render(); };
const saetHjem = (h, navn = "") => { prefs.hjem = h; prefs.hjemAdr = navn; fund = null; prefs.km ||= 20; prefs.zips = inden(prefs.km); nytOmraade(); hentVeje(); };
let fund = null, vejTravl = false; // adresseforslag
// Rigtig køreafstand hentes én gang pr. sted og huskes på telefonen
const vejHjem = () => JSON.stringify(hjemPos());
const vejMemo = () => { const v = load("veje", {}); return v.h === vejHjem() ? v.v : {}; };
const vejNoegle = (j) => j.pos ? j.pos.join() : j.zip;
async function hentVeje() {
  if (!data.adr || !adgang() || !hjemPos() || vejTravl) return;
  const memo = vejMemo(), h = vejHjem(), til = new Map();
  for (const j of data.jobs) { const k = vejNoegle(j), p = j.pos || POS[j.zip]; if (p && !(k in memo)) til.set(k, p); }
  const del = [...til].slice(0, 100); if (!del.length) return;
  vejTravl = true;
  try {
    const r = await call("/api/koer", { kode, fra: hjemPos(), til: del.map((x) => x[1]) });
    if (h === vejHjem()) { del.forEach(([k], i) => (memo[k] = r.veje[i])); localStorage.setItem("veje", JSON.stringify({ h, v: memo })); if (document.activeElement?.tagName !== "INPUT") render(); if (cur) drawSheet(); }
  } catch { /* luftlinjen vises i stedet */ }
  vejTravl = false;
}
const list = (a) => `<ul>${(Array.isArray(a) ? a : []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
const thinking = (t) => `<div class="think"><i></i><i></i><i></i>${esc(t)}</div>`;

/* ---------- Mit krav og jobloggen ---------- */
const dagIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dagPlus = (dag, n) => { const d = new Date(dag + "T12:00"); d.setDate(d.getDate() + n); return dagIso(d); };
const ugeStart = (dag = dagIso()) => dagPlus(dag, -((new Date(dag + "T12:00").getDay() + 6) % 7));
const krav = () => prefs.krav?.paa ? prefs.krav : null;
const FORM = { net: "Online ansøgning", mail: "Mail", brev: "Brev", tlf: "Telefon", frem: "Personligt fremmøde" };
const SOGT = ["sogt", "samtale", "fik"];
const nyLog = (j) => ({ dato: dagIso(), titel: j.title || "", firma: j.employer || "", sted: j.town ? `${j.zip || ""} ${j.town}`.trim() : "", tid: j.tid || "", timer: "", form: "net", art: j.uop ? "uop" : "opslag", i: false });
const logs = () => Object.entries(marks).filter(([, m]) => SOGT.includes(m.status) && m.log?.dato).map(([id, m]) => ({ id, url: (jobById(id) || m.job)?.url || "", ...m.log })).sort((a, b) => b.dato.localeCompare(a.dato));
const periode = () => krav()?.pr === "4uger" ? [dagPlus(dagIso(), -27), "på 4 uger"] : [ugeStart(), "i denne uge"];
const iPeriode = () => { const [fra] = periode(); return logs().filter((l) => l.dato >= fra && l.dato <= dagIso()); };
// De syv oplysninger, som reglerne kræver i jobloggen (form, dato og type er altid udfyldt)
const manglerI = (l) => [!l.titel && "stilling", !l.firma && "firma", !/^\d{4}\s+\S/.test(l.sted || "") && "postnr. og by", !l.tid && "fuldtid eller deltid", l.tid === "del" && !l.timer && "timer pr. uge"].filter(Boolean);
const dkDato = (d) => `${+d.slice(8)}/${+d.slice(5, 7)} ${d.slice(0, 4)}`;
const logLinjer = (l) => [["Stilling", l.titel], ["Virksomhed", l.firma], ["Postnr. og by", l.sted], ["Arbejdstid", l.tid === "fuld" ? "Fuldtid" : l.tid === "del" ? `Deltid${l.timer ? `, ${l.timer} timer om ugen` : ""}` : ""], ["Søgt via", FORM[l.form]], ["Dato", dkDato(l.dato)], ["Type", l.art === "uop" ? "Uopfordret" : "Opslået stilling"], ["Link", /^https?:/.test(l.url || "") ? l.url : ""]].map(([a, b]) => b ? `${a}: ${b}` : "").filter(Boolean);
function ringKort(maal = "krav") {
  const k = krav(); if (!k) return "";
  const n = iPeriode().length, [, hvor] = periode(), u = logs().filter((l) => !l.i).length, nok = n >= k.n;
  return `<button class="ops glass kravkort ${nok ? "nok" : ""}" ${maal === "job" ? `data-go="job"` : `data-side="krav"`}><svg class="kring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26"/><circle class="fyld" cx="32" cy="32" r="26" pathLength="100" stroke-dasharray="${n ? Math.round(Math.min(1, n / k.n) * 100) : 0} 200" ${n ? "" : `stroke-opacity="0"`} transform="rotate(-90 32 32)"/><text x="32" y="38" text-anchor="middle">${n}/${k.n}</text></svg><span style="flex:1"><b>${nok ? "Du har nået dit tal" : `${k.n - n} job mangler`}</b><small>${n} af ${k.n} søgt ${hvor}${u ? ` · ${u} mangler i jobloggen` : ""}</small></span><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>`;
}
function kravSide() {
  const k = krav(), l = logs(), m = dagIso().slice(0, 7), upl = l.filter((x) => x.upl && x.dato.startsWith(m)).length;
  return `<div class="card glass"><h2>Mit krav</h2><label class="sw"><span>Hjælp mig med at holde styr på det</span><input type="checkbox" id="kravPaa" ${k ? "checked" : ""}></label>
    ${k ? `<p class="s" style="margin-top:10px">Dit tal står i “Krav til jobsøgning” på <a href="https://jobnet.dk" target="_blank" rel="noopener">Jobnet</a>.</p><div class="tal"><button data-kravn="-1" aria-label="Færre">−</button><output>${k.n} job</output><button data-kravn="1" aria-label="Flere">+</button></div><div class="row"><button class="valg" data-kravpr="uge" aria-pressed="${k.pr !== "4uger"}">Om ugen</button><button class="valg" data-kravpr="4uger" aria-pressed="${k.pr === "4uger"}">På 4 uger</button></div>` : `<p class="s" style="margin-top:10px">Til dig, der skal søge et bestemt antal job for a-kassen eller kommunen. Andre brugere kan ikke se det.</p>`}</div>
  ${k ? ringKort("job") + `<div class="card glass"><h2>Søgte job</h2><p class="s">${l.length ? `Ansøgninger lagt op i denne måned: ${upl}` : "Tryk “Søgt” på et job, så kommer det her. Har du søgt et andet sted, så brug “Indsæt job”."}</p>${l.slice(0, 40).map((x) => { const f = manglerI(x); return `<button class="logrk" data-job="${esc(x.id)}"><b>${esc(x.titel || "Uden titel")}</b><small>${esc([x.firma, dkDato(x.dato)].filter(Boolean).join(" · "))}</small><small class="${x.i ? "ilog" : "ej"}">${x.i ? "✓ I jobloggen" : f.length ? `Mangler ${esc(f.join(", "))}` : "Klar til jobloggen"}</small></button>`; }).join("")}${l.length ? `<div class="row" style="margin-top:14px"><button data-do="logKopi">Kopiér</button><button data-do="logPdf">Hent PDF</button></div>` : `<button style="width:100%;margin-top:12px" data-do="egen">Indsæt job</button>`}</div>
  <div class="card glass"><h2>Godt at vide</h2><p class="s">Du skal selv skrive jobbene i jobloggen på Jobnet eller hos din a-kasse. Det kan appen ikke gøre for dig. A-kassen eller kommunen afgør, om du opfylder dit krav.</p><p class="s">Vælg status “Søgt” i jobloggen. Torsdag minder jeg dig om job, der mangler, og søndag om jobloggen, hvis notifikationer er slået til.</p></div>` : ""}`;
}
function logBoks() {
  const m = marks[cur] || {}; if (!krav() || !SOGT.includes(m.status)) return "";
  const l = m.log || nyLog(jobById(cur)), f = manglerI(l), felt = (n, t, x = "") => `<label class="f">${t}<input data-log="${n}" value="${esc(l[n] || "")}" ${x} style="margin-top:6px"></label>`;
  return `<div class="box" id="logBoks"><h3 style="margin-top:0">Til jobloggen</h3><p class="s">${f.length ? `Mangler: ${esc(f.join(", "))}` : "Alt er udfyldt."}</p>
    ${felt("titel", "Stilling")}${felt("firma", "Virksomhed")}${felt("sted", "Postnr. og by", 'placeholder="9800 Hjørring"')}${felt("dato", "Dato, du søgte", `type="date" max="${dagIso()}"`)}
    <div class="row"><button class="valg" data-logv="tid:fuld" aria-pressed="${l.tid === "fuld"}">Fuldtid</button><button class="valg" data-logv="tid:del" aria-pressed="${l.tid === "del"}">Deltid</button></div>${l.tid === "del" ? felt("timer", "Timer pr. uge", 'inputmode="decimal"') : ""}
    <div class="row"><button class="valg" data-logv="art:opslag" aria-pressed="${l.art !== "uop"}">Opslået job</button><button class="valg" data-logv="art:uop" aria-pressed="${l.art === "uop"}">Uopfordret</button></div>
    <label class="f">Sådan søgte du<select data-log="form" style="margin-top:6px">${Object.entries(FORM).map(([k, t]) => `<option value="${k}" ${l.form === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <button class="main" style="margin-top:16px" data-do="logEn">Kopiér til jobloggen</button><label class="sw"><span>Skrevet i jobloggen</span><input type="checkbox" data-logc="i" ${l.i ? "checked" : ""}></label><label class="sw"><span>Ansøgning lagt op</span><input type="checkbox" data-logc="upl" ${l.upl ? "checked" : ""}></label></div>`;
}
const setLog = (id, x) => setMark(id, { log: { ...(marks[id]?.log || nyLog(jobById(id))), ...x } });
const tilServer = () => { const k = krav(); if (!k) return undefined; const l = logs(); return { paa: true, n: k.n, pr: k.pr, datoer: l.filter((x) => x.dato >= dagPlus(dagIso(), -35)).map((x) => x.dato), ulog: l.filter((x) => !x.i).length }; };
const hj = () => prefs.hj || {};
const nytHj = (x) => { prefs.hj = { ...hj(), ...x }; save("prefs", prefs); sync(); render(); };
const sogtDato = (id) => marks[id]?.log?.dato || marks[id]?.sogt || "";
const folgListe = () => Object.entries(marks).filter(([id, m]) => m.status === "sogt" && !m.fulgt && !m.skjult && sogtDato(id)).map(([id, m]) => ({ id, titel: (jobById(id) || m.job || {}).title || "", dato: sogtDato(id) }));
const tilServerHj = () => ({ moder: (hj().moder || []).filter((m) => m.dato >= dagPlus(dagIso(), -1)), cv: hj().cv || "", rap: hj().rap !== false, op: hj().op !== false, folg: folgListe(), frister: follow().map((id) => jobById(id)?.deadline).filter(Boolean) });
const HVEMTXT = { akasse: "A-kassen", jobcenter: "Jobcentret", samtale: "Jobsamtale", andet: "Andet møde" };
const kommende = () => (hj().moder || []).filter((m) => m.dato >= dagIso()).sort((a, b) => (a.dato + a.tid).localeCompare(b.dato + b.tid));
const modeDag = (m) => { const d = Math.round((Date.parse(m.dato) - Date.parse(dagIso())) / 864e5); return d === 0 ? "I dag" : d === 1 ? "I morgen" : new Date(m.dato + "T12:00").toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "short" }); };
const modeLinje = (m) => `${modeDag(m)}${m.tid ? " kl. " + m.tid.replace(":", ".") : ""}`;
function moderSide() {
  const k = kommende(), cvDage = hj().cv ? Math.round((Date.parse(dagIso()) - Date.parse(hj().cv)) / 864e5) : null;
  return `<div class="card glass led"><h2>Møder</h2><p class="s">Du får en påmindelse aftenen før og om morgenen.</p>
    ${k.length ? `<div class="moder">${k.map((m) => `<div class="mode"><span class="mdato"><b>${new Date(m.dato + "T12:00").getDate()}</b>${new Date(m.dato + "T12:00").toLocaleDateString("da-DK", { month: "short" })}</span><span><b>${HVEMTXT[m.hvem]}</b><small>${esc(modeLinje(m))}${m.note ? " · " + esc(m.note) : ""}</small></span><button class="plain" data-modevaek="${esc(m.dato + m.tid + m.hvem)}" aria-label="Slet">✕</button></div>`).join("")}</div>` : ""}
    <div class="modeny"><select id="mHvem">${Object.entries(HVEMTXT).map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select><div class="row"><input id="mDato" type="date" min="${dagIso()}" value="${dagPlus(dagIso(), 1)}"><input id="mTid" type="time" value="10:00"></div><input id="mNote" placeholder="Note, fx adresse eller hvem du skal tale med" maxlength="80"><button class="main" data-do="modeTil">Tilføj møde</button></div></div>
  <div class="card glass"><h2>CV på Jobnet</h2><p class="s">Dit CV på Jobnet skal være opdateret. ${cvDage === null ? "Du har ikke markeret det endnu." : cvDage === 0 ? "Du har tjekket det i dag." : `Sidst tjekket for ${cvDage} ${cvDage === 1 ? "dag" : "dage"} siden.`} Er det over en måned siden, minder jeg dig om det.</p>
    <div class="row" style="margin-top:14px"><a class="btn" href="https://job.jobnet.dk/CV" target="_blank" rel="noopener">Åbn Jobnet</a><button class="valg" data-do="cvOk" aria-pressed="${cvDage === 0}">Jeg har tjekket det</button></div></div>
  <div class="card glass"><h2>Påmindelser</h2><label class="sw"><span>Følg op en uge efter, du har søgt</span><input type="checkbox" id="hjOp" ${hj().op !== false ? "checked" : ""}></label><label class="sw"><span>Ugerapport søndag aften</span><input type="checkbox" id="hjRap" ${hj().rap !== false ? "checked" : ""}></label>${sub ? "" : `<p class="s" style="margin-top:10px">Slå notifikationer til for at få påmindelserne.</p>`}</div>`;
}
function ugeKort() {
  const u = ugeStart(), sogt = Object.keys(marks).filter((id) => SOGT.includes(marks[id]?.status) && sogtDato(id) >= u).length, k = krav();
  const sam = Object.values(marks).filter((m) => m.status === "samtale").length, frist = follow().filter((id) => { const d = jobById(id)?.deadline; return d && left(d) >= 0 && left(d) <= 7; }).length;
  const op = folgListe().filter((f) => f.dato <= dagPlus(dagIso(), -7)), mk = kommende()[0];
  return `<section class="uge glass led"><h2>Din uge</h2><div class="tiles"><div class="tile"><b>${sogt}${k?.pr === "uge" ? `<small>/${k.n}</small>` : ""}</b><span>Søgt</span></div><div class="tile"><b>${sam}</b><span>Samtaler</span></div><div class="tile"><b>${frist}</b><span>Frist i 7 dage</span></div></div>
    ${mk ? `<button class="uge-linje" data-side="moder"><i>${MIGIK.moder[1]}</i><span><b>${HVEMTXT[mk.hvem]}</b><small>${esc(modeLinje(mk))}</small></span></button>` : `<button class="uge-linje" data-side="moder"><i>${MIGIK.moder[1]}</i><span><b>Tilføj møde</b><small>Med a-kasse, jobcenter eller jobsamtale</small></span></button>`}
    ${op.map((f) => `<div class="uge-linje folg"><i>${IK.ur}</i><span><b>Følg op: ${esc(f.titel)}</b><small>Søgt for ${Math.round((Date.parse(dagIso()) - Date.parse(f.dato)) / 864e5)} dage siden. Ring eller skriv til dem.</small></span><button class="main lille" data-fulgt="${esc(f.id)}">Gjort</button></div>`).join("")}</section>`;
}
const nytKrav = (x) => { prefs.krav = { n: 2, pr: "uge", ...prefs.krav, ...x }; save("prefs", prefs); sync(); render(); };
const gemFil = (b, navn) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = navn; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };

/* ---------- Visninger ---------- */
function setMark(id, patch) { if (SOGT.includes(patch.status) && !marks[id]?.sogt) patch = { sogt: dagIso(), ...patch }; marks[id] = { status: "", ...marks[id], job: slimKeep(jobById(id)), ...patch }; save("marks", marks); sync(); }
const slimKeep = (j) => j && { ...j, text: undefined };
// Kort tekst om fag: "musik, fysik/kemi og 3 andre"
const og = (a) => a.join(", ").replace(/, ([^,]*)$/, " og $1");
const fl = (a, n = 2) => a.length <= n + 1 ? og(a) : `${a.slice(0, n).join(", ")} og ${a.length - n} andre`;
const lc = (a) => a.map((x) => x.toLowerCase());
// Hvor godt passer jobbet? [slags, hovedlinje, underlinje]. Slags: god, gerne, andet, ukendt
function fit(j) {
  if (bred()) {
    if (!j.bred) return null; const br = esc((j.br || []).join(" · "));
    return j.krav === "nej" ? ["god", "Ingen uddannelse krævet", br] : j.krav === "måske" ? ["gerne", "Tjek kravene i opslaget", br] : ["andet", "Kræver uddannelse", br];
  }
  if (j.uop) return ["god", "Uopfordret ansøgning", ""];
  if (!j.source) return null;
  if (!j.laest && !jobFag(j).length) return ["ukendt", "Opslaget er ikke læst endnu", "Åbn jobbet, så læser jeg det"];
  const s = staerk(j), g = mine(j).filter((f) => !s.includes(f)), h = (j.hoved || []).filter((f) => !prefs.fag.includes(f)), alle = jobFag(j).filter((f) => !prefs.fag.includes(f));
  const ikke = prefs.fag[0] && !mine(j).includes(prefs.fag[0]) ? `${prefs.fag[0]} nævnes ikke` : "";
  if (s.length) return ["god", `Søger ${esc(og(lc(s)))}`, esc([g.length ? `Gerne også ${og(lc(g))}` : "", h.length ? `Også ${fl(lc(h))}` : ""].filter(Boolean).join(" · "))];
  if (g.length) return ["gerne", `Gerne ${esc(og(lc(g)))}`, esc([ikke, h.length ? `Søger mest ${fl(lc(h))}` : ""].filter(Boolean).join(" · "))];
  if (alle.length) return ["andet", esc(ikke || "Ingen af dine fag"), esc(`Søger ${fl(lc(h.length ? h : alle))}`)];
  return ["ukendt", "Fagene står ikke i opslaget", "Læs opslaget for at se, hvad de søger"];
}
const fitHtml = (j) => { const f = fit(j); return f ? `<div class="fit fit-${f[0]}"><i></i><span><b>${f[1]}</b>${f[2] ? `<small>${f[2]}</small>` : ""}</span></div>` : ""; };
const MK = ["jan.", "feb.", "mar.", "apr.", "maj", "jun.", "jul.", "aug.", "sep.", "okt.", "nov.", "dec."];
const IK = {
  pin: `<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.3"/></svg>`,
  ur: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
  bil: `<svg viewBox="0 0 24 24"><path d="M5 16V12l2-5h10l2 5v4M5 16h14M5 16v2M19 16v2M4 12h16"/><circle cx="8" cy="14" r=".6"/><circle cx="16" cy="14" r=".6"/></svg>`,
  ai: `<svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg>`,
  pil: `<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>`,
};
// Afstand: kort til kortet, lang til detaljerne
function vej(j) {
  if (!POS[j.zip] && !j.pos) return null;
  const h = hjemPos(), k = Math.round(langt(h || POS[9800], j.pos || POS[j.zip])), fra = !h ? "Hjørring" : Array.isArray(prefs.hjem) ? "dig" : hjemNavn(), v = h && vejMemo()[vejNoegle(j)];
  if (v && v[0] >= 1) { const km = String(v[0] < 10 ? v[0] : Math.round(v[0])).replace(".", ","); return { kort: `${km} km`, lang: `${km} km`, under: `${v[1]} min i bil`, bil: true }; }
  return k < 2 ? { kort: "Tæt på", lang: "Tæt på", under: `I ${data.zips[j.zip] || "nærheden"}` } : { kort: `${k} km`, lang: `Ca. ${k} km`, under: `Fra ${fra}, i luftlinje` };
}
function fristInfo(j) {
  if (j.uop) return { txt: "Uopfordret", w: "", n: 99 };
  if (!j.deadline) return { txt: "Ingen frist", w: "", n: 99 };
  const n = left(j.deadline), w = n < 0 ? "udløbet" : n === 0 ? "i dag" : n === 1 ? "i morgen" : `om ${n} dage`;
  return { txt: `${+j.deadline.slice(8)}. ${MK[+j.deadline.slice(5, 7) - 1]}`, lang: `${+j.deadline.slice(8)}. ${M[+j.deadline.slice(5, 7) - 1]}`, w, n };
}
const nyJob = (j) => !marks[j.id]?.status && Date.now() - Date.parse(j.firstSeen || 0) < 3 * 864e5;
const hot = (j) => (!bred() && staerk(j).includes(prefs.fag[0])) || matchOk(j)?.niveau === "stærkt";
function card(j) {
  const m = marks[j.id] || {}, a = matchOk(j), f = fristInfo(j), v = vej(j);
  const tags = [nyJob(j) ? `<span class="tag ny">Ny</span>` : "", a?.niveau ? `<span class="tag ai">${IK.ai}${esc(a.niveau[0].toUpperCase() + a.niveau.slice(1))} match</span>` : "", m.status ? `<span class="tag st">${STATUS[m.status]}</span>` : "", j.sure === false ? `<span class="tag">Fra nettet</span>` : ""].join("");
  const sted = [j.employer, j.town].filter(Boolean).join(" · ");
  return `<button class="job glass ${hot(j) ? "led" : ""}" data-job="${esc(j.id)}">${tags ? `<span class="tags">${tags}</span>` : ""}<h2>${esc(j.title)}</h2>${sted ? `<p class="hvor">${esc(sted)}</p>` : ""}${fitHtml(j)}
    <span class="jbund"><span class="jf ${f.n <= 5 ? "snart" : ""}">${IK.ur}<b>${f.txt}</b>${f.w ? `<em>${f.w}</em>` : ""}</span>${v ? `<span class="jkm">${v.bil ? IK.bil : IK.pin}${v.kort}</span>` : ""}</span>${f.n < 99 && f.n >= 0 ? `<i class="tidbar ${f.n <= 5 ? "snart" : ""}" style="--p:${Math.max(.04, Math.min(1, f.n / 30)).toFixed(2)}"></i>` : ""}</button>`;
}
// Øverst i jobbets detaljer
function jobHoved(j) {
  const f = fristInfo(j), v = vej(j), fag = jobFag(j), adr = j.adr ? j.adr.replace(/,\s*\d{4}.*$/, "") : "";
  const fakta = [
    ["Frist", f.lang || f.txt, f.w, f.n <= 5],
    v && ["Afstand", v.lang, v.under],
    j.town && ["Sted", j.town, adr || (j.zip ? `${j.zip} ${j.town}` : "")],
    j.tid ? ["Arbejdstid", j.tid === "fuld" ? "Fuldtid" : "Deltid", ""] : j.source && ["Fundet på", j.source, j.sure === false ? "Tjek, at det stadig er aktivt" : ""],
  ].filter(Boolean);
  const chip = (x) => { const d = prefs.fag.includes(x), hv = !j.hoved?.length || j.hoved.includes(x); return `<span class="chip ${d ? (hv ? "mine" : "gerne") : ""}">${d && !hv ? "gerne " : ""}${esc(x)}</span>`; };
  return `${j.employer ? `<p class="over">${esc(j.employer)}</p>` : ""}<h2>${esc(j.title)}</h2>
    <div class="fakta">${fakta.map(([t, b, u, r]) => `<div class="${r ? "snart" : ""}"><small>${t}</small><b>${esc(b)}</b>${u ? `<span>${esc(u)}</span>` : ""}</div>`).join("")}</div>
    ${fitHtml(j)}${!bred() && fag.length ? `<div class="chips" style="margin-top:12px">${fag.map(chip).join("")}</div>` : ""}`;
}
function pushCard() {
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (sub) return `<div class="ok glass"><b>Notifikationer er slået til</b><button class="plain" data-do="pushOff">Slå fra</button></div>`;
  const inst = installEvt ? `<button class="main" data-do="install">Installér som app</button>` : "";
  if (!can) return ios ? `<div class="card glass led"><h2>Læg appen på hjemmeskærmen</h2><p class="s">Tryk på Del i Safari, og vælg “Føj til hjemmeskærm”. Åbn den derfra, så kan du slå klokken til.</p></div>` : `<div class="card glass"><h2>Åbn appen i Chrome</h2><p class="s">Denne browser kan ikke vise notifikationer.</p></div>`;
  if (Notification.permission === "denied") return `<div class="card glass led"><h2>Lås op for notifikationer</h2><p class="s">Telefonen har sagt nej på forhånd, så du skal give lov ét sted:</p>${standalone()
    ? `<ol class="trin"><li>Hold fingeren på app-ikonet på hjemmeskærmen</li><li>Tryk på ⓘ og så <b>Notifikationer</b></li><li>Slå dem til, og kom tilbage hertil</li></ol>`
    : `<ol class="trin"><li>Tryk på ikonet til venstre for webadressen øverst</li><li>Tryk på <b>Tilladelser</b> og så <b>Notifikationer</b></li><li>Vælg <b>Tillad</b>, og kom tilbage hertil</li></ol>`}${inst || `<button class="main" data-do="pushOn">Prøv igen</button>`}</div>`;
  return `<div class="card glass led"><h2>Få besked med det samme</h2><p class="s">Du får besked, når der kommer et nyt job til dig, og når en frist nærmer sig.</p><button class="main" data-do="pushOn">Tillad notifikationer</button>${installEvt ? `<button class="plain" style="width:100%;margin-top:6px" data-do="install">Installér som app</button>` : ""}</div>`;
}
/* ---------- Konto ---------- */
const FAG = ["Tysk", "Dansk", "Engelsk", "Matematik", "Fysik/kemi", "Biologi", "Natur/teknologi", "Geografi", "Historie", "Samfundsfag", "Kristendom", "Idræt", "Musik", "Billedkunst", "Håndværk/design", "Madkundskab", "Fransk"];
let brugere = null, inviterede = [], loginToken = "";
const kopi = (t, v) => `<div class="kopi"><span><small>${esc(t)}</small>${esc(v)}</span><button data-kopi="${esc(v)}" aria-label="Kopiér ${esc(t)}">Kopiér</button></div>`;
function kontoCard() {
  if (!konto) return data.login ? `<div class="card glass led"><h2>Din egen profil</h2><p class="s">Log ind, så følger dine job, ansøgninger og fag med på alle dine enheder. Andre brugere kan ikke se dem i appen.</p>${googleKnap()}</div>` : `<div class="card glass"><h2>Login er ikke sat op</h2><p class="s">Den, der passer appen, skal sætte et klient-id ind under Kode og nøgler. Indtil da gemmes alt kun på telefonen.</p>${!data.kodeSat || kode ? `<button class="main" data-side="nogler">Sæt login op</button>` : ""}</div>`;
  return `<div class="card glass"><h2>${esc(konto.name || "Din konto")}</h2><p class="s">${esc(konto.email)}</p><p class="s" style="margin-top:8px">Profil, billede og ansøgninger gemmes på din konto i appens database. Den, der passer appen, har adgang til databasen. <a href="privatliv.html" style="color:var(--gold)">Læs om privatliv</a></p><button style="width:100%;margin-top:14px" data-do="logud">Log ud</button><button class="plain" style="width:100%;margin-top:6px;color:var(--bad)" data-do="sletKonto">Slet min konto og alle data</button></div>
    ${konto.admin ? `<div class="card glass"><h2>Brugere</h2><p class="s">Skriv en mail, så kan personen logge ind uden kode.</p>
      <label class="f">Inviter med Gmail<input id="invMail" type="email" inputmode="email" autocomplete="off" style="margin-top:6px"></label><button class="main" style="margin-top:12px" data-do="inviterMail">Inviter</button>
      ${brugere ? `<ul class="brugere">${brugere.map((u) => `<li><span><b>${esc(u.name || u.email)}</b><small>${esc(u.email)}</small></span>${u.id === konto.sub ? "<small>dig</small>" : `<button data-fjern="${esc(u.id)}">Fjern</button>`}</li>`).join("")}${inviterede.filter((m) => !brugere.some((u) => u.email.toLowerCase() === m)).map((m) => `<li><span><b>${esc(m)}</b><small>Inviteret, ikke logget ind endnu</small></span><button data-afinv="${esc(m)}">Fjern</button></li>`).join("")}</ul>` : `<button style="width:100%;margin-top:10px" data-do="visBrugere">Vis brugere</button>`}</div>
    <div class="card glass"><h2>Genveje til invitation</h2>
      <h3>1. Send linket til appen</h3>${kopi("Link til appen", location.origin + "/")}${navigator.share ? `<button style="width:100%;margin-top:8px" data-do="delApp">Del linket</button>` : ""}
      <h3>2. Tilføj mailen hos Google</h3><p class="s">Tryk Add users under Test users, og indsæt den samme mail. Springes over, når appen er udgivet.</p>${inviterede.length ? kopi("Senest inviteret", inviterede.at(-1)) : ""}<a class="btn" style="width:100%;margin-top:8px" href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noopener">Åbn Googles testbrugere</a></div>
    <div class="card glass"><details id="udgiv"><summary><h2>Udgiv appen hos Google</h2></summary><p class="s" style="margin-top:8px">Gør det én gang, så slipper du for Googles liste.</p>
      <a class="btn" style="width:100%;margin-top:12px" href="https://console.cloud.google.com/auth/branding" target="_blank" rel="noopener">1. Åbn Branding</a><p class="s" style="margin-top:12px">2. Kopiér disse tre ind, og gem:</p>
      ${kopi("Application home page", location.origin + "/")}${kopi("Privacy policy link", location.origin + "/privatliv")}${kopi("Authorized domain", location.hostname.split(".").slice(-3).join("."))}
      <a class="btn" style="width:100%;margin-top:12px" href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noopener">3. Åbn Audience, og tryk Publish app</a></details></div>` : ""}`;
}
function nulstil() { henter = true; for (const k in STD) { localStorage.removeItem(k); SET[k](STD[k]()); } stamps = {}; dirty = new Set(); for (const k of ["t", "dirty", "visit"]) localStorage.removeItem(k); henter = false; indlaes(); }
function modtag(srv, tider) { // serverens nyere felter ind på telefonen
  henter = true;
  for (const k in STD) if (k in srv && (tider[k] || 0) > (stamps[k] || 0)) { SET[k](srv[k]); save(k, srv[k]); stamps[k] = tider[k]; dirty.delete(k); }
  henter = false; try { localStorage.setItem("t", JSON.stringify(stamps)); localStorage.setItem("dirty", JSON.stringify([...dirty])); } catch {}
  indlaes();
}
function velkommen(d) {
  const ejer = load("ejer", null);
  if (ejer && ejer !== d.sub) nulstil(); // en anden persons telefon-data må aldrig blandes ind
  else if (!ejer) for (const k in STD) { if (d.t[k]) { stamps[k] = 0; dirty.delete(k); } else if (localStorage.getItem(k) !== null) { stamps[k] ||= Date.now(); dirty.add(k); } }
  konto = { sub: d.sub, email: d.email, name: d.name, admin: d.admin }; save("konto", konto); save("ejer", d.sub);
  modtag(d.data, d.t);
  if (!me.navn && d.name) { me.navn = d.name; save("me", me); } if (!me.email) { me.email = d.email; save("me", me); }
  flush();
}
function afslut() { nulstil(); for (const k of ["konto", "ejer", "kode"]) localStorage.removeItem(k); location.replace("/"); }
async function flush() {
  clearTimeout(flushT); if (!konto || !dirty.size) return;
  const nu = { me, prefs, marks, ai, own, design, foto, mail, led: document.documentElement.dataset.led }, sendt = {};
  for (const k of dirty) sendt[k] = { v: nu[k], t: stamps[k] || Date.now() };
  try {
    const r = await call("/api/me/save", { data: sendt });
    for (const k in sendt) if ((stamps[k] || 0) <= sendt[k].t) dirty.delete(k);
    localStorage.setItem("dirty", JSON.stringify([...dirty]));
    const ny = Object.entries(r.newer || {}); if (ny.length) { modtag(Object.fromEntries(ny.map(([k, x]) => [k, x.v])), Object.fromEntries(ny.map(([k, x]) => [k, x.t]))); render(); }
  } catch (e) { if (e.status === 401) udlogget(); else { flushT = setTimeout(flush, 60000); if (e.status === 413) toast(e.message); } }
}
function udlogget() { konto = null; save("konto", null); toast("Du er logget ud. Log ind igen under Mig."); render(); }
async function hentKonto() { if (!konto) return; try { const d = await call("/api/me"); modtag(d.data, d.t); konto.admin = d.admin; render(); flush(); } catch (e) { if (e.status === 401) udlogget(); } }
async function faerdigLogin(k) {
  try { const d = await call("/api/login/finish", { token: loginToken, kode: k || kode }); loginToken = ""; velkommen(d); if ($("#sheet").open) $("#sheet").close(); await refresh(); toast(`Hej ${(d.name || "").split(" ")[0] || "med dig"}! Du er logget ind.`); ringBell(); render(); autopilot(); if (sub) sync(); }
  catch (e) {
    if (e.status !== 403) return toast(e.message);
    if ($("#inv")) return toast(e.message);
    smallSheet(`<h2>Velkommen!</h2><p class="s" style="margin-top:6px">Første gang skal du bruge en invitationskode. Du får den af den, der har inviteret dig.</p><label class="f">Invitationskode<input id="inv" autocomplete="off" autocapitalize="off" style="margin-top:6px"></label><button class="main" style="margin-top:14px" data-do="inviter">Opret min profil</button>`);
  }
}

/* ---------- Indstillinger og tjekliste ---------- */
let side = null; // åben underside
const felt = (k, t, h, big) => `<label class="f">${t}<small>${h}</small>${big ? `<textarea data-me="${k}">${esc(me[k])}</textarea>` : `<input data-me="${k}" value="${esc(me[k])}" autocomplete="${k === "navn" ? "name" : "off"}">`}</label>`;
const SIDER = {
  konto: ["Konto", () => kontoCard()],
  soeg: ["Hvad du søger", () => `<div class="card glass"><h2>Hvad leder du efter?</h2><div class="row"><button class="valg" data-type="laerer" aria-pressed="${!bred() && !!prefs.mode}">Lærerjob</button><button class="valg" data-type="bred" aria-pressed="${bred()}">Alle slags job</button></div>
    ${bred() ? `<label class="sw"><span>Kun job uden krav om uddannelse</span><input type="checkbox" id="ufag" ${prefs.ufag === false ? "" : "checked"}></label></div>
    <div class="card glass"><h2>Brancher</h2><p class="s">Vælg en eller flere. Vælger du ingen, får du alle.</p><div class="grid">${BR.map((b) => `<button class="valg" data-br="${esc(b)}" aria-pressed="${(prefs.br || []).includes(b)}">${esc(b)}</button>`).join("")}</div></div>
    <div class="card glass"><h2>Egne søgeord</h2><p class="s">Fx hund, nat, frivillig eller et firmanavn.</p><div class="skriv" style="margin-top:12px"><input id="ordInp" autocomplete="off" aria-label="Søgeord"><button data-do="ordPlus" style="width:88px">Tilføj</button></div>${(prefs.ord || []).length ? `<div class="chips" style="margin-top:12px">${prefs.ord.map((o) => `<button class="chip mine" data-ordvaek="${esc(o)}" aria-label="Fjern ${esc(o)}">${esc(o)} ✕</button>`).join("")}</div>` : ""}` : `<p class="s" style="margin-top:12px">Dine fag vælger du under Dine fag.</p><button style="width:100%;margin-top:10px" data-side="fag">Vælg fag</button>`}</div>`],
  fag: ["Dine fag", () => `<div class="card glass"><h2>Hvilke fag har du?</h2><p class="s">Dine fag lyser op på jobbene. Det første, du vælger, er det vigtigste og kommer øverst. Du får stadig alle lærerjob.</p><div class="grid">${FAG.map((f) => { const i = prefs.fag.indexOf(f); return `<button class="valg" data-fag="${esc(f)}" aria-pressed="${i >= 0}">${i === 0 ? "★ " : ""}${esc(f)}</button>`; }).join("")}</div>${prefs.fag.length ? `<p class="hint">★ ${esc(prefs.fag[0])} er vigtigst. Tryk på de andre fag for at fjerne eller tilføje dem.</p>` : ""}</div>`],
  nogler: ["Kode og nøgler", () => data.kodeSat && !kode ? `<div class="card glass"><h2>Kode og nøgler</h2><p class="s">Skriv koden for at ændre nøglerne.</p>${unlock}</div>` : setupCard()],
  besked: ["Notifikationer", () => pushCard() + (sub ? `<div class="card glass"><h2>Virker det?</h2><p class="s">Send en prøve til denne telefon.</p><button class="main" data-do="proeve">Send en prøve</button></div>` : "")],
  profil: ["Profil og CV", () => `<div class="card glass"><h2>Din profil</h2><p class="s">Jo mere du skriver her, jo mere lyder ansøgningerne som dig. ${konto ? "Profilen gemmes på din konto" : "Profilen gemmes kun på telefonen"} og sendes til Googles AI, når Klokken hjælper dig.</p>
      ${aiOn() ? `<label class="file" style="width:100%;margin-top:14px">Læs mit CV (PDF eller foto)<input id="cv" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden></label><div id="cvs"></div>` : ""}
      ${felt("navn", "Navn", "Som det skal stå i ansøgningen")}${felt("uddannelse", "Uddannelse", bred() ? "Kurser og beviser tæller også. Har du ingen, så lad det stå tomt" : "Linjefag og kurser", 1)}${felt("erfaring", "Erfaring", bred() ? "Hvor har du arbejdet, og hvad lavede du? Frivilligt arbejde og pasning tæller med" : "Skoler, klassetrin og opgaver", 1)}${felt("styrker", "Det er jeg god til", "Gerne med en lille historie", 1)}${felt("vigtigt", "Det er vigtigt for mig", bred() ? "Fx timer, dag eller aften, afstand" : "Fx timer, klassetrin, afstand", 1)}${felt("stil", "Sådan skriver jeg", "Indsæt en gammel ansøgning, så rammer Klokken din tone", 1)}</div>`],
  ansog: ["Billede og kontakt", () => `<div class="card glass"><h2>Til dine ansøgninger</h2><p class="s">Bruges kun i PDF'en og sendes aldrig til AI'en.</p><div class="foto">${foto ? `<img src="${esc(foto)}" alt="Dit billede">` : `<i></i>`}<label class="file">${foto ? "Skift billede" : "Vælg billede"}<input id="foto" type="file" accept="image/*" hidden></label>${foto ? `<button class="plain" data-do="fotoVaek">Fjern</button>` : ""}</div>${felt("telefon", "Telefon", "")}${felt("email", "Mail", "")}${felt("adresse", "Adresse", "")}</div>`],
  krav: ["Mit krav", () => kravSide()],
  moder: ["Møder og påmindelser", () => moderSide()],
  byer: ["Bopæl og afstand", () => `<div class="card glass"><h2>Hvor bor du?</h2>${data.adr && adgang() ? `<div class="skriv" style="margin-top:12px"><input id="adrInp" autocomplete="street-address" placeholder="Vej 12, 9800 Hjørring" aria-label="Din adresse" value="${esc(prefs.hjemAdr || "")}"><button data-do="findAdr" style="width:72px">Find</button></div>${fund ? (fund.length ? `<div class="forslag" style="margin-top:10px">${fund.map((f, i) => `<button data-adr="${i}">${esc(f.navn)}</button>`).join("")}</div>` : `<p class="s">Jeg fandt ikke adressen. Tjek stavningen, og skriv postnummer med.</p>`) : ""}<p class="s" style="margin-top:12px">Eller vælg bare din by:</p>` : konto?.admin ? `<button class="ops" style="width:100%;margin-top:12px;text-align:left" data-side="nogler"><span><b>Brug din rigtige adresse</b><small>Kræver en gratis nøgle. Tryk her.</small></span></button>` : ""}<select id="hjem" style="margin-top:12px" aria-label="Din by"><option value="" ${prefs.hjem ? "" : "selected"} disabled>Vælg din by</option>${Array.isArray(prefs.hjem) ? `<option value="gps" selected>${esc(prefs.hjemAdr || "Min placering")}</option>` : ""}${Object.entries(data.zips).sort((a, b) => a[1].localeCompare(b[1], "da")).map(([z, t]) => `<option value="${z}" ${prefs.hjem === z ? "selected" : ""}>${z} ${esc(t)}</option>`).join("")}</select><button style="width:100%;margin-top:10px" data-do="findMig">Brug min placering</button></div>
    ${hjemPos() ? afstandKort() : ""}
    <div class="card glass"><h2>${hjemPos() && prefs.km ? "Byer, der er med" : "Vælg byer"}</h2><p class="s">${hjemPos() && prefs.km ? "Tryk på en by, hvis du hellere selv vil vælge." : "Vælg alle de byer, du gerne vil køre til."}</p><div class="grid">${Object.entries(data.zips).sort((a, b) => (b[0] === "9800") - (a[0] === "9800") || a[1].localeCompare(b[1], "da")).map(([z, t]) => `<button class="valg" data-zip="${z}" aria-pressed="${prefs.zips.includes(z)}">${esc(t)}</button>`).join("")}</div></div>`],
  mail: ["Job på mail", () => mailCard()],
  led: ["Farver", () => `<div class="card glass"><h2>Farver</h2><div class="grid">${Object.entries(LEDNAVN).map(([k, t]) => `<button class="valg led-valg" data-ledv="${k}" data-led="${k}" aria-pressed="${document.documentElement.dataset.led === k}"><i></i>${t}</button>`).join("")}</div></div>`],
  kilder: ["Her leder jeg", () => { const names = { kommune: "Hjørring Kommune", laererjob: "lærerjob.dk", jobnet: "Jobnet", deep: "Hele nettet" }; return `<div class="card glass"><h2>Her leder jeg</h2><ul class="kilder">${Object.entries(names).filter(([k]) => k !== "kommune" || data.sources.kommune).map(([k, n]) => { const s = data.sources[k]; return `<li class="${!s?.triedAt ? "nej" : s.failSince ? "fejl" : ""}"><span>${n}</span><span>${!s?.triedAt ? "ikke tjekket endnu" : s.failSince ? "kan ikke læses nu" : ago(s.okAt)}</span></li>`; }).join("")}</ul></div>`; }],
};
// [side, titel, klar?, hvad mangler, valgfri]
const punkter = () => [
  ["besked", "Appen ligger på hjemmeskærmen", !!standalone(), "Installér den, så virker beskeder bedst"],
  ["besked", "Notifikationer er slået til", !!sub, "Tryk for at give lov"],
  ["konto", "Logget ind med Google", !!konto, data.login ? "Så følger din profil med på alle enheder" : "Skal først sættes op", !data.login],
  ...(konto && !konto.admin ? [] : [["nogler", "Koden er valgt", !!data.kodeSat, "Låser AI, mail og login op"], ["nogler", "AI er slået til", !!data.ai, "Mangler en Gemini-nøgle"]]),
  bred() ? ["soeg", "Du har valgt, hvad du søger", soeg().length > 0, "Brancher eller egne ord"] : ["soeg", "Du har valgt, hvad du søger", !!prefs.mode, "Lærerjob eller alle slags job"],
  ...(bred() ? [] : [["fag", "Dine fag er valgt", prefs.fag.length > 0, "Så lyser de rigtige job op"]]),
  ["byer", "Bopæl og afstand er valgt", !!hjemPos(), "Lige nu måler jeg fra Hjørring"],
  ["profil", "Profilen er udfyldt", !!(me.navn?.trim() && me.erfaring?.trim()), me.navn?.trim() ? "Mangler erfaring" : "Mangler navn og erfaring"],
  ["ansog", "Telefon og mail til ansøgningen", !!(me.telefon?.trim() && me.email?.trim()), "Står øverst i PDF'en"],
  ["ansog", "Billede til ansøgningen", !!foto, "Gør ansøgningen personlig", true],
  ["mail", "Job på mail", !!mail.on, data.mail ? "Skriv din mail" : "Kræver Gmail under nøgler", true],
];
// Indstillinger samlet i grupper, med det valgte vist til højre
const SVG = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const MIGIK = {
  soeg: ["c4", SVG(`<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>`)],
  fag: ["c5", SVG(`<path d="M4 6.5C6.5 5 9.5 5 12 6.5c2.5-1.5 5.5-1.5 8 0V19c-2.5-1.5-5.5-1.5-8 0-2.5-1.5-5.5-1.5-8 0zM12 6.5V19"/>`)],
  byer: ["c3", SVG(`<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.3"/>`)],
  moder: ["c4", SVG(`<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16M9 14h2"/>`)],
  krav: ["c2", SVG(`<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".8"/>`)],
  profil: ["c1", SVG(`<path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5"/>`)],
  ansog: ["c4", SVG(`<rect x="3.5" y="6" width="17" height="13" rx="3"/><circle cx="12" cy="12.5" r="3.2"/><path d="M8.5 6l1.5-2h4l1.5 2"/>`)],
  besked: ["c2", SVG(`<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>`)],
  mail: ["c3", SVG(`<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7l8 6 8-6"/>`)],
  led: ["c1", SVG(`<circle cx="9" cy="9.5" r="5"/><circle cx="15" cy="9.5" r="5"/><circle cx="12" cy="15" r="5"/>`)],
  kilder: ["c3", SVG(`<path d="M4.5 12a7.5 7.5 0 0 1 15 0M8 12a4 4 0 0 1 8 0"/><circle cx="12" cy="12" r="1.3"/><path d="M12 13.5V20"/>`)],
  konto: ["c5", SVG(`<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-4.2 4-6 7.5-6s6.3 1.8 7.5 6"/>`)],
  nogler: ["c2", SVG(`<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>`)],
};
const GRUPPER = [["Din jobsøgning", ["soeg", "fag", "byer", "krav", "moder"]], ["Dine ansøgninger", ["profil", "ansog"]], ["Beskeder", ["besked", "mail"]], ["Appen", ["konto", "led", "kilder", "nogler"]]];
// [vist tekst, mangler noget?]
function vaerdi(k) {
  const k2 = krav(), fejl = Object.values(data.sources || {}).filter((s) => s?.failSince).length;
  return ({
    soeg: () => !prefs.mode ? ["Vælg", 1] : [bred() ? (soeg().length ? fl(soeg(), 1) : "Alle slags job") : "Lærerjob"],
    fag: () => prefs.fag.length ? [fl(prefs.fag, 1)] : ["Vælg", 1],
    byer: () => hjemPos() ? [`${(hjemNavn() || "").split(",")[0]}${prefs.km ? ` · ${iMin() ? prefs.min + " min" : prefs.km + " km"}` : ""}`] : ["Vælg", 1],
    moder: () => { const m = kommende()[0]; return [m ? modeLinje(m) : (hj().cv ? "Ingen møder" : "CV ikke tjekket"), !m && !hj().cv]; },
    krav: () => [k2 ? `${k2.n} ${k2.pr === "4uger" ? "på 4 uger" : "om ugen"}` : "Fra"],
    profil: () => me.navn?.trim() && me.erfaring?.trim() ? ["Udfyldt"] : ["Mangler", 1],
    ansog: () => me.telefon?.trim() && me.email?.trim() ? [foto ? "Klar" : "Uden billede"] : ["Mangler", 1],
    besked: () => sub ? ["Til"] : ["Fra", 1],
    mail: () => [mail.on ? "Til" : "Fra"],
    konto: () => konto ? [""] : [data.login ? "Log ind" : "", !!data.login],
    led: () => [LEDNAVN[document.documentElement.dataset.led] || "Aurora"],
    kilder: () => fejl ? [`${fejl} virker ikke`, 1] : ["Alt virker"],
    nogler: () => data.ai ? [""] : ["Mangler", 1],
  }[k] || (() => [""]))();
}
const migMenu = () => GRUPPER.map(([t, ks]) => {
  const rk = ks.filter((k) => SIDER[k] && (k !== "nogler" || !konto || konto.admin) && (k !== "fag" || !bred()));
  return rk.length ? `<h3 class="gruppe">${t}</h3><div class="card glass menu">${rk.map((k) => { const [v, adv] = vaerdi(k), [c, ik] = MIGIK[k]; return `<button data-side="${k}"><span class="ik" style="--ic:var(--${c})">${ik}</span><span class="rt">${SIDER[k][0]}</span><span class="rv ${adv ? "adv" : ""}">${esc(v)}</span>${IK.pil}</button>`; }).join("")}</div>` : "";
}).join("");
function profilKort() {
  if (!konto) return data.login ? `<div class="card glass led prof"><span class="av">?</span><div><h2>Log ind</h2><p class="s">Så følger dine job og ansøgninger med på alle dine enheder.</p></div></div><div style="margin:-4px 0 14px">${googleKnap()}</div>` : "";
  const navn = (me.navn || konto.name || "").trim(), bog = (navn || konto.email)[0].toUpperCase();
  return `<button class="card glass prof" data-side="konto">${foto ? `<img class="av" src="${esc(foto)}" alt="">` : `<span class="av">${esc(bog)}</span>`}<span class="pt"><b>${esc(navn || "Din konto")}</b><small>${esc(konto.email)}</small><em><i></i>Logget ind${konto.admin ? " · administrator" : ""}</em></span>${IK.pil}</button>`;
}
function tjekliste() {
  if (!loaded) return "";
  const p = punkter(), n = p.filter((x) => x[2]).length, next = p.find((x) => !x[2] && !x[4]);
  if (!next) return "";
  return `<div class="card glass opsk"><div class="opst"><span><b>${n} af ${p.length} er klar</b><small>Næste: ${esc(next[1].toLowerCase())}</small></span><button class="main lille" data-side="${next[0]}">Gør det</button></div><div class="maaler" role="img" aria-label="${n} af ${p.length} er klar">${p.map((x) => `<i class="${x[2] ? "on" : ""}"></i>`).join("")}</div>
    <details><summary>Se hele listen</summary><ul class="tjek">${p.map(([s, t, ok, h, opt]) => `<li><button data-side="${s}" class="${ok ? "ok2" : ""}"><span class="flue">${ok ? `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>` : ""}</span><span><b>${t}</b>${ok ? "" : `<small>${esc(h)}${opt ? " · valgfrit" : ""}</small>`}</span></button></li>`).join("")}</ul></details></div>`;
}
function goSide(k) { side = k; if (history.state?.side) history.replaceState({ side: k }, ""); else history.pushState({ side: k }, ""); go("mig"); }
addEventListener("popstate", (e) => { if ($("#sheet").open) $("#sheet").close(); side = e.state?.side && SIDER[e.state.side] ? e.state.side : null; if (view === "mig") go("mig"); });

let flere = 20, deepBusy = false, deepStart = 0;
const kl = (t) => { const d = new Date(t), u = `${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`; return d.toDateString() === new Date().toDateString() ? `i dag kl. ${u}` : `${d.getDate()}. ${d.toLocaleDateString("da", { month: "long" })} kl. ${u}`; };
const dybInfo = () => (bred() ? data.dyb : data.sources?.deep) || {};
const dybTid = () => { const n = Math.max(0, Math.round((Date.now() - deepStart) / 1000)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; };
const RADAR = `<span class="radar2" aria-hidden="true"><i class="r1"></i><i class="r2"></i><i class="sweep"></i><i class="blip b1"></i><i class="blip b2"></i><i class="blip b3"></i><svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/></svg></span>`;
const TRIN = ["Google", "Egne sider", "Jobportaler", "Tjekker fund"];
function dybKnap() {
  if (!aiOn()) return "";
  if (deepBusy) {
    const sek = (Date.now() - deepStart) / 1000, nu = Math.min(3, Math.floor(sek / 35));
    return `<div class="dyb glass led igang">${RADAR}<div class="dyb-tx"><b>Søger på hele nettet …</b><small>Hold appen åben · <em id="dybTid">${dybTid()}</em></small><div class="trin2">${TRIN.map((t, k) => `<span class="${k < nu ? "t-ok" : k === nu ? "t-nu" : ""}">${t}</span>`).join("")}</div></div></div>`;
  }
  const d = dybInfo(), r = load("dybRes", null), min = r && r.mode === (bred() ? "bred" : "laerer") && (!d.okAt || Date.parse(r.at) >= Date.parse(d.okAt) - 5000) ? r : null;
  const t = d.okAt && (!min || min.fejl) ? d.okAt : min?.at, igen = d.okAt ? Date.parse(d.okAt) + 30 * 6e4 : 0, vent = igen > Date.now();
  const res = min && !min.fejl ? (min.nye ? `${min.nye} ${min.nye === 1 ? "nyt job" : "nye job"}` : "ingen nye") : d.fund === undefined ? "" : d.fund ? `${d.fund} fundet` : "ingen nye";
  const fejl = min?.fejl || d.failSince;
  const linje = fejl ? `<small class="fejl">Sidste søgning gik galt. Prøv igen.</small>` : t ? `<small>Sidst ${kl(t).replace("i dag ", "")}${res ? ` · ${res}` : ""}</small>` : `<small>Finder job, der ikke står på Jobnet</small>`;
  const knap = vent ? `<span class="dyb-knap vent">om ${Math.max(1, Math.ceil((igen - Date.now()) / 6e4))} min</span>` : `<span class="dyb-knap">Søg</span>`;
  return `<button class="dyb glass" data-do="deep" ${vent ? "disabled" : ""}>${RADAR}<span class="dyb-tx"><b>AI-dybdesøgning</b>${linje}</span>${knap}</button>`;
}
// Opdaterer kun kortet, så man ikke mister det, man er i gang med
const tegnDyb = () => { const el = $("#view .dyb"); if (el) el.outerHTML = dybKnap(); };
setInterval(() => { if (deepBusy) { const t = $("#dybTid"); if (t) t.textContent = dybTid(); if (Math.round((Date.now() - deepStart) / 1000) % 35 === 0) tegnDyb(); } }, 1000);
setInterval(() => { if (!deepBusy) tegnDyb(); }, 30000);
let filt = "alle";
const FILTRE = () => [["alle", "Alle", () => true], ...(bred() ? [] : [["fag", "Dine fag", (j) => mine(j).length > 0]]), ["ny", "Nye", nyJob], ["snart", "Snart frist", (j) => j.deadline && left(j.deadline) >= 0 && left(j.deadline) <= 7]];
const filtre = (jobs) => {
  const f = FILTRE(); if (!f.some((x) => x[0] === filt)) filt = "alle";
  if (!jobs.length) return "";
  const vist = filtrer(jobs).length, navn = { ny: "nye", fag: "i dine fag", snart: "med snart frist" }[filt];
  const tiles = f.filter((x) => x[0] !== "alle").map(([k, t, ok]) => { const n = jobs.filter(ok).length; return `<button class="tile t-${k}" data-filt="${filt === k ? "alle" : k}" aria-pressed="${filt === k}" ${n || filt === k ? "" : "disabled"}><b>${n}</b><span>${t}</span></button>`; }).join("");
  return `<section class="overblik glass led"><div class="ob-top"><b class="ob-tal">${vist}</b><span class="ob-tx">${filt === "alle" ? "job til dig lige nu" : `job ${navn}`}<small>${filt === "alle" ? "Tryk på et felt for at filtrere" : `<u data-filt="alle">Vis alle ${jobs.length}</u>`}</small></span></div><div class="tiles">${tiles}</div></section>`;
};
const filtrer = (jobs) => { const f = FILTRE().find((x) => x[0] === filt); return f ? jobs.filter(f[2]) : jobs; };
const nudge = (attr, titel, tekst, ik = IK.pil) => `<button class="nudge glass" ${attr}><span class="nik">${ik}</span><span><b>${titel}</b><small>${tekst}</small></span>${IK.pil}</button>`;
const tynd = (attr, titel, tekst, ik) => nudge(attr, titel, tekst, ik).replace('class="nudge glass"', 'class="nudge glass slim"');
const sek = (t, n, k = "") => `<h3 class="sek ${k}"><span>${t}</span><em>${n}</em></h3>`;
// Deler listen op, så nye job står for sig
function sektioner(vis, max = 1e9) {
  if (filt !== "alle") return vis.slice(0, max).map(card).join("");
  const ny = vis.filter(nyJob), rest = vis.filter((j) => !nyJob(j)), fag = bred() ? [] : rest.filter((j) => mine(j).length), andre = bred() ? rest : rest.filter((j) => !mine(j).length);
  let plads = max; const del = (l) => { const x = l.slice(0, Math.max(0, plads)); plads -= x.length; return x; };
  const g = [[ny, "Nye job", "ny"], [fag, "Passer til dine fag", ""], [andre, bred() ? "Alle job" : "Andre lærerjob", ""]].map(([l, t, k]) => { const x = del(l); return x.length ? sek(t, l.length, k) + x.map((j) => k === "ny" ? card(j).replace('<span class="tag ny">Ny</span>', "") : card(j)).join("") : ""; }).join("");
  return g;
}
const opsMangler = () => loaded ? punkter().filter((x) => !x[2] && !x[4] && x[0] !== "besked").length : 0;
// Kun det vigtigste: først notifikationer, så det der mangler i opsætningen
function beskedLinje(mgl) {
  const kan = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window, klokke = MIGIK.besked[1];
  if (!sub && kan && Notification.permission === "default") return tynd(`data-do="pushOn"`, "Slå notifikationer til", "Så får du besked, når der kommer et job til dig", klokke);
  if (!sub) return tynd(`data-side="besked"`, ios && !kan ? "Læg appen på hjemmeskærmen" : "Notifikationer er slået fra", ios && !kan ? "Så kan klokken ringe til dig" : "Tryk for at slå dem til igen", klokke);
  return "";
}
const modeBanner = () => { const m = kommende()[0]; if (!m || m.dato > dagPlus(dagIso(), 1)) return ""; return tynd(`data-side="moder"`, `${modeLinje(m)}: ${HVEMTXT[m.hvem]}`, m.hvem === "samtale" ? "Øv samtalen under Klokken først" : esc(m.note || "Hav joblog og CV klar"), MIGIK.moder[1]); };
const valgKort = () => `<div class="card glass led"><h2>Hvad leder du efter?</h2><div class="veje"><button data-type="laerer"><b>Lærerjob</b><span>Vælg dine fag, så viser jeg de rigtige skoler først.</span></button><button data-type="bred"><b>Alle slags job</b><span>Butik, rengøring, lager, omsorg og meget mere. Også uden uddannelse.</span></button></div></div>`;
const VIEWS = {
  job() {
    const n = { "stærkt": 0, godt: 1, "måske": 2, svagt: 3 };
    const jobs = data.jobs.filter((j) => wants(j) && !marks[j.id]?.skjult).sort((a, b) => rang(a) - rang(b) || (n[matchOk(a)?.niveau] ?? 1.5) - (n[matchOk(b)?.niveau] ?? 1.5) || (a.deadline || "9").localeCompare(b.deadline || "9"));
    const places = prefs.zips.map((z) => data.zips[z]).join(", ").replace(/, ([^,]*)$/, " og $1");
    const taet = (z) => POS[z] && (prefs.km && hjemPos() ? kmTil(z) <= prefs.km + 10 : prefs.zips.some((x) => POS[x] && langt(POS[x], POS[z]) <= 35));
    const near = {}; for (const j of data.jobs) if (!bred() && j.zip && taet(j.zip) && !prefs.zips.includes(j.zip) && !marks[j.id]?.skjult) (near[j.zip] ||= []).push(j);
    for (const z in near) near[z].sort((a, b) => rang(a) - rang(b));
    const nz = Object.keys(near), nn = nz.reduce((s, z) => s + near[z].length, 0);
    const nearCard = nn ? nudge(`data-near="${nz.join(",")}"`, `${nn === 1 ? "1 job" : nn + " job"} lige uden for dit område`, `${esc(nz.map((z) => data.zips[z]).join(", "))}. Tryk for at tage ${nz.length === 1 ? "byen" : "byerne"} med`, IK.pin) : "";
    const mgl = loaded ? punkter().filter((x) => !x[2] && !x[4] && x[0] !== "besked").length : 0;
    const opsCard = beskedLinje(mgl), vis = filtrer(jobs);
    if (!prefs.mode) return valgKort() + beskedLinje(0);
    if (bred()) return opsCard + ringKort() + nudge(`data-side="soeg"`, soeg().length ? esc(soeg().join(", ")) : "Alle brancher", `${prefs.ufag === false ? "Også job med krav om uddannelse" : "Uden krav om uddannelse"}${prefs.km && hjemPos() ? ` · højst ${prefs.km} km` : ""}`, MIGIK.soeg[1]) + filtre(jobs) + dybKnap()
      + (sektioner(vis, flere) || (loaded ? `<div class="card glass"><h2>${data.ialt ? "Ingen job passer lige nu" : "Jeg henter alle job i området"}</h2><p class="s">${data.ialt ? "Prøv flere brancher eller flere byer. Jeg holder øje imens." : "Første gang kan det tage et par timer, før listen er fyldt."}</p><button class="main" data-side="soeg">Ændr søgningen</button></div>` : ""))
      + (vis.length > flere ? `<button style="width:100%;margin-bottom:14px" data-do="visFlere">Vis flere (${vis.length - flere})</button>` : "") + `<div class="row"><button data-do="uop">Skriv uopfordret</button><button data-do="egen">Indsæt job</button></div>`;
    return modeBanner() + filtre(jobs) + dybKnap() + opsCard + ringKort() + (sektioner(vis) || (loaded ? `<div class="card glass"><h2>Ingen opslag lige nu</h2><p class="s">Jeg holder øje med ${prefs.km && hjemPos() ? `alt inden for ${prefs.km} km` : esc(places)}. Skal vi bruge tiden på at skrive til en skole, du gerne vil arbejde på?</p><button class="main" data-do="uop">Skriv uopfordret</button></div>` : ""))
      + sek("Mere", "", "mere") + nearCard
      + `<div class="row">${jobs.length ? `<button data-do="uop">Skriv uopfordret</button>` : ""}<button data-do="egen">Indsæt job</button></div>`;
  },
  mine() {
    const all = [...new Set([...own.map((j) => j.id), ...Object.keys(marks)])].filter((id) => (marks[id]?.status || own.some((o) => o.id === id)) && !marks[id]?.skjult && jobById(id));
    const g = [["samtale", "Til samtale"], ["fik", "Fik jobbet"], ["gemt", "I gang"], ["sogt", "Søgt"]].map(([s, t]) => { const x = all.filter((id) => (marks[id]?.status || "gemt") === s); return x.length ? `<h3>${t}</h3>${x.map((id) => card(jobById(id))).join("")}` : ""; }).join("");
    return ugeKort() + ((g && ringKort() + g) || ringKort() + `<div class="card glass"><h2>Her samler vi dine ansøgninger</h2><p class="s">Gem et job, så husker jeg dig på fristen.</p><button class="main" data-go="job">Se job</button></div>`);
  },
  chat() {
    if (!aiOn()) return lockCard();
    const c = chat[mode];
    const sug = mode === "samtale" ? [sprog === "tysk" ? "Beginnen wir" : sprog === "engelsk" ? "Let's start" : "Start samtalen"] : [bred() ? "Hvordan skriver jeg en ansøgning uden uddannelse?" : "Hvad gør en lærer-ansøgning god?", "Hvilket job skal jeg søge først?", "Hvad skal jeg spørge om til samtalen?"];
    return `<div class="row"><button class="valg" data-mode="hjaelp" aria-pressed="${mode === "hjaelp"}">Spørg om alt</button><button class="valg" data-mode="samtale" aria-pressed="${mode === "samtale"}">Øv jobsamtale</button></div>${mode === "samtale" ? `<div class="sprog">${[["dansk", "Dansk"], ["tysk", "Tysk"], ["engelsk", "Engelsk"]].map(([k, t]) => `<button data-sprog="${k}" aria-pressed="${sprog === k}">${t}</button>`).join("")}</div>` : ""}
    <div class="msgs">${c.length ? c.map((m) => `<div class="m ${m.role === "ai" ? "ai" : "du"}">${esc(m.text)}</div>`).join("") : `<div class="m ai">${mode === "samtale" ? `Jeg spiller ${bred() ? "chefen" : "skoleleder"}${samtaleJob ? ` for “${esc(samtaleJob.title)}”` : ""}. Svar, som du ville gøre det i virkeligheden. Du får ærlig feedback undervejs.` : `Hej${me.navn ? " " + esc(me.navn.split(" ")[0]) : ""}! Jeg kender dine job og din profil. Hvad skal vi have styr på?`}</div>`}<div id="tw"></div></div>
    ${c.length ? "" : `<div class="forslag" style="margin-bottom:12px">${sug.map((s) => `<button data-say="${esc(s)}">${esc(s)}</button>`).join("")}</div>`}
    <div class="skriv"><textarea id="inp" rows="1" placeholder="Skriv eller tal …" aria-label="Besked"></textarea>${"webkitSpeechRecognition" in window ? `<button id="mic" data-do="mic" aria-label="Tal" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>` : ""}<button data-do="send" aria-label="Send"><svg viewBox="0 0 24 24"><path d="M12 20V5M6 11l6-6 6 6"/></svg></button></div>
    ${c.length ? `<button class="plain" data-do="nyChat">Start forfra</button>` : ""}`;
  },
  mig() {
    if (data.kodeSat && !adgang() && !["soeg", "fag", "byer", "krav", "moder", "led", "kilder"].includes(side)) return lockCard() + migMenu();
    return side ? `<button class="tilbage" data-do="migTilbage"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Indstillinger</button><h1 class="sidetitel">${SIDER[side][0]}</h1>` + SIDER[side][1]() : profilKort() + tjekliste() + migMenu();
  },
};
const googleKnap = () => `<a class="btn google" href="/api/login">Fortsæt med Google</a>`;
const unlock = `<label class="f">Kode<input id="kode" type="password" autocomplete="current-password" style="margin-top:6px"></label><button class="main" data-do="kode">Lås op</button>`;
const lockCard = () => `<div class="card glass led"><h2>Slå AI-hjælpen til</h2>${!loaded || (data.kodeSat && !adgang()) ? `<p class="s">${data.login ? "Log ind" : "Skriv invitationskoden"}, så kan jeg vurdere job, skrive udkast og øve samtaler med dig.</p>${data.login ? googleKnap() : unlock}` : `<p class="s">Sæt AI til, så kan jeg vurdere job, skrive udkast og øve samtaler med dig.</p><button class="main" data-do="opsaet">Sæt op nu</button>`}</div>`;
// Nøgler skrives her, sendes til serveren og vises aldrig igen
function setupCard() {
  if (!loaded || (data.kodeSat && !adgang())) return "";
  const done = data.ai && data.mail && data.login;
  const ok = (x) => x ? `<span class="chip ny">Virker</span>` : "";
  return `<details class="card glass ${done ? "" : "led"}" id="opsaet" ${done && side !== "nogler" ? "" : "open"}><summary><h2>${done ? "Nøgler" : "Sæt Klokken op"}</h2></summary>
    ${data.kodeSat ? "" : `<label class="f">Vælg en kode<small>Mindst 6 tegn. Giv den kun til dem, der må bruge appen.</small><input id="sKode" type="text" autocomplete="off" autocapitalize="off"></label>`}
    <label class="f">Gemini-nøgle ${ok(data.ai)}<small>Til AI og dybdesøgning. Hent den på <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a></small><input id="sGem" type="password" autocomplete="off" placeholder="${data.ai ? "Sæt en ny ind for at skifte" : ""}"></label>
    <label class="f">Gmail ${ok(data.mail)}<small>Adressen, der sendes job fra. Kan vente.</small><input id="sUser" type="email" autocomplete="off"></label>
    <label class="f">App-adgangskode<small>16 bogstaver fra <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a>. Ikke din normale kode.</small><input id="sPass" type="password" autocomplete="off"></label>
    <label class="f">Google-login, klient-id ${ok(data.login)}<small>Så kan flere logge ind med hver sin profil. <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Åbn Google Cloud</a>, vælg Opret → OAuth-klient-id → Webapplikation, og sæt denne adresse ind som godkendt omdirigerings-URI:</small><code>${location.origin}/</code><input id="sCid" type="text" autocomplete="off" autocapitalize="off" placeholder="….apps.googleusercontent.com"></label>
    <label class="f">Adresse-nøgle ${ok(data.adr)}<small>Til din rigtige adresse og køreafstand. Opret gratis på <a href="https://account.heigit.org/signup" target="_blank" rel="noopener">account.heigit.org</a>, og kopiér din API-nøgle.</small><input id="sOrs" type="password" autocomplete="off" placeholder="${data.adr ? "Sæt en ny ind for at skifte" : ""}"></label>
    <button class="main" data-do="gemSetup">Tjek og gem</button></details>`;
}
async function gemSetup() {
  const b = document.querySelector('[data-do="gemSetup"]'), v = (x) => $(x)?.value.trim() || "", k = data.kodeSat ? kode : v("#sKode");
  if (!data.kodeSat && k.length < 6) return toast("Vælg en kode på mindst 6 tegn");
  if (data.kodeSat && !v("#sGem") && !v("#sUser") && !v("#sPass") && !v("#sCid") && !v("#sOrs")) return toast("Sæt en nøgle ind først");
  b.disabled = true; b.textContent = "Tjekker …";
  try { const r = await call("/api/setup", { kode: k, gemini: v("#sGem"), gmail: v("#sUser"), gmailKode: v("#sPass"), clientId: v("#sCid"), ors: v("#sOrs") }); kode = k; save("kode", k); Object.assign(data, r); ringBell(); document.activeElement?.blur?.(); gemt = true; render(); gemt = false; toast("Gemt! Der kan gå et minut, før det virker."); }
  catch (e) { toast(e.message); b.disabled = false; b.textContent = "Tjek og gem"; }
}
function mailCard() {
  if (!data.mail) return `<div class="card glass"><h2>Job på mail</h2><p class="s">Først skal der en Gmail ind, som jobbene kan sendes fra.</p><button class="main" data-side="nogler">Sæt Gmail ind</button></div>`;
  if (!adgang()) return `<div class="card glass"><h2>Job på mail</h2><p class="s">Log ind først, så kan du få job på mail.</p></div>`;
  return `<div class="card glass"><h2>Job på mail</h2><p class="s">${mail.on ? `Jeg skriver til ${esc(mail.to)}.` : "Jeg sender dig jobbene, så de også ligger i indbakken."}</p>
    <label class="f">Din mail<input id="mailto" type="email" inputmode="email" autocomplete="email" value="${esc(mail.to || me.email)}" style="margin-top:6px"></label>
    <div class="grid">${[["straks", "Med det samme"], ["daglig", "Samlet hver morgen"]].map(([k, t]) => `<button class="valg" data-mm="${k}" aria-pressed="${mail.mode === k}">${t}</button>`).join("")}</div>
    <button class="main" data-do="mailOn">${mail.on ? "Gem og send listen igen" : "Send mig job på mail"}</button>${mail.on ? `<button class="plain" style="width:100%;margin-top:6px" data-do="mailOff">Stop mails</button>` : ""}</div>`;
}
let gemt = false;
async function deep() {
  if (deepBusy) return; deepBusy = true; deepStart = Date.now(); document.body.classList.add("busy"); $("#bell").classList.add("busy"); $("#status").textContent = "Søger på hele nettet …"; render();
  const mode = bred() ? "bred" : "laerer", slut = (x) => localStorage.setItem("dybRes", JSON.stringify({ mode, at: new Date().toISOString(), ...x }));
  try { const r = await call("/api/deep", { kode, prefs }); slut({ nye: r.nye }); await refresh(); toast(r.nye ? `Jeg fandt ${r.nye} ${r.nye === 1 ? "nyt job" : "nye job"}!` : "Færdig! Ingen nye job denne gang."); }
  catch (e) { await refresh(); if (!/lige søgt/.test(e.message)) slut({ fejl: e.message }); toast(e.message); }
  deepBusy = false; document.body.classList.remove("busy"); $("#bell").classList.remove("busy"); render(); autopilot();
}
async function mailOn() {
  const to = $("#mailto").value.trim(), b = document.querySelector('[data-do="mailOn"]'); if (!to) return toast("Skriv din mail");
  b.disabled = true; b.textContent = "Sender …";
  try { await call("/api/mail", { kode, to, prefs, mode: mail.mode }); mail = { ...mail, to, on: true }; save("mail", mail); toast("Sendt! Tjek indbakken, og kig i spam første gang."); } catch (e) { toast(e.message); }
  render();
}
function hilsen() {
  const b = $("#hej"), navn = (me.navn || konto?.name || "").trim();
  b.hidden = !konto && !data.login; b.classList.toggle("inde", !!konto);
  b.innerHTML = konto ? (foto ? `<img src="${esc(foto)}" alt="">` : esc((navn || konto.email)[0].toUpperCase())) : "Log ind";
  b.setAttribute("aria-label", konto ? `Logget ind som ${konto.email}. Åbn konto` : "Log ind");
}
function render() {
  hilsen();
  const keep = document.activeElement?.matches?.("[data-me],#inp,#kode,#sKode,#sGem,#sUser,#sPass,#sCid,#inv,#invMail,#ordInp,#adrInp") && $("#view").contains(document.activeElement);
  if (!keep) {
    const ud = Object.fromEntries(["sKode", "sGem", "sUser", "sPass", "sCid", "invMail", "mailto"].map((i) => [i, $("#" + i)?.value]).filter(([, v]) => v)), aaben = $("#opsaet")?.open, udg = $("#udgiv")?.open; // bliver åben, når man kommer tilbage fra Google
    $("#view").innerHTML = VIEWS[view]();
    for (const i in ud) if ($("#" + i) && !gemt) $("#" + i).value = ud[i];
    if (udg && $("#udgiv")) $("#udgiv").open = true;
    if (aaben && $("#opsaet") && !gemt) $("#opsaet").open = true;
  }
  document.querySelectorAll("#nav button").forEach((b) => b.dataset.go === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  document.querySelector('#nav [data-go="mig"]')?.classList.toggle("prik", opsMangler() > 0);
  if (loaded && !$("#bell").classList.contains("busy")) { const n = data.jobs.filter((j) => wants(j) && !marks[j.id]?.skjult).length; $("#status").textContent = !data.lastRun ? "Gør mig klar til første tjek" : `${n ? (n === 1 ? "1 job til dig" : n + " job til dig") : "Holder øje"} · ${Date.now() - Date.parse(data.lastRun) < 12e4 ? "tjekket lige nu" : "tjekket " + kl(data.lastRun).replace("i dag ", "")}`; }
}
function go(v) { view = v; document.activeElement?.blur?.(); render(); scrollTo(0, 0); }

/* ---------- Job-ark ---------- */
function openJob(id, start) {
  const j = jobById(id); if (!j) return toast("Jobbet findes ikke længere");
  cur = id; drawSheet(); if (!$("#sheet").open) $("#sheet").showModal();
  if (aiOn() && !matchOk(j) && !j.uop) laesOgVurder(id);
  if (start && aiOn()) { setMark(id, { skriv: "ai", status: marks[id]?.status || "gemt" }); drawSheet(); if (!ai[id]?.draft) doDraft(); }
}
const busy = {};
function drawSheet() {
  const j = jobById(cur); if (!j) return;
  const m = marks[cur] || {}, a = { ...ai[cur], match: matchOk(j) }, b = busy[cur] || {}, keepTop = $("#sheet .sheet")?.scrollTop || 0;
  const way = m.skriv, st = m.status;
  $("#sheet").innerHTML = `<div class="sheet"><button class="luk" data-do="luk" aria-label="Luk">✕</button>
    ${jobHoved(j)}
    <div class="row" style="margin-top:16px">${/^https?:/.test(j.url || "") ? `<a class="btn hoved" href="${esc(j.url)}" target="_blank" rel="noopener">Se opslaget</a>` : ""}<button data-st="${st === "gemt" ? "" : "gemt"}" aria-pressed="${!!st}" class="valg" style="font-size:16px">${st ? "Gemt ♥" : "Gem"}</button></div>
    ${!aiOn() ? `<div style="margin-top:14px">${lockCard()}</div>` : `
    ${j.uop ? "" : `<div class="box">${b.match ? thinking("Læser hele opslaget og din profil") : a.match ? `<div class="tags"><span class="tag ai">${IK.ai}${esc(a.match.niveau || "")} match</span></div><p>${esc(a.match.kort)}</p><h3>Taler for</h3>${list(a.match.plus)}${a.match.minus?.length ? `<h3>Vær klar på</h3>${list(a.match.minus)}` : ""}<h3>Byg ansøgningen på</h3><p>${esc(a.match.vinkel)}</p><button class="plain" data-do="match" style="padding:0;margin-top:6px">Vurdér igen</button>` : j.source && !j.laest ? `<p class="s">${esc(j.ulaeselig || "Jeg har ikke læst opslaget endnu.")}</p><button data-do="match" style="margin-top:10px">Læs og vurdér</button>` : `<p class="s">Skal jeg vurdere, om jobbet passer til dig?</p><button data-do="match" style="margin-top:10px">Vurdér jobbet</button>`}</div>`}
    <h3 style="font-size:20px;margin-top:24px">Hvem skriver?</h3>${a.match?.skriv_grund ? `<p class="s">${esc(a.match.skriv_grund)}</p>` : ""}
    <div class="veje"><button data-way="selv" aria-pressed="${way === "selv"}"><b>Drømmejob: jeg skriver selv</b><span>Klokken coacher, stiller spørgsmål og giver ærlig feedback.</span></button><button data-way="ai" aria-pressed="${way === "ai"}"><b>Klokken laver et udkast</b><span>Du retter til og sender selv.</span></button></div>
    ${way === "selv" ? `<div class="box">${b.coach ? thinking("Finder de gode spørgsmål") : a.coach ? `<h3 style="margin-top:0">Svar på dem for dig selv</h3>${list(a.coach.sporgsmaal)}<h3>Sådan kan den bygges</h3>${list(a.coach.disposition)}<h3>Det skal du svare på</h3>${list(a.coach.ord)}<h3>Undgå</h3><p>${esc(a.coach.undgaa)}</p>` : `<button data-do="coach" style="width:100%">Hjælp mig i gang</button>`}</div>` : ""}
    ${way === "ai" ? `<h3>Tone</h3><div class="grid" style="margin-top:0">${[["varm", "Varm"], ["faglig", "Faglig"], ["kort", "Kort"], ["modig", "Modig"]].map(([k, t]) => `<button class="valg" data-tone="${k}" aria-pressed="${(a.tone || "varm") === k}">${t}</button>`).join("")}</div>${b.draft ? thinking("Skriver – det tager lidt tid") : `<button class="main" data-do="draft" style="margin-top:14px">${a.draft ? "Skriv et nyt udkast" : "Skriv udkast"}</button>`}` : ""}
    ${way && (way === "selv" || a.draft) ? `<textarea id="draft" aria-label="Din ansøgning" placeholder="Skriv din ansøgning her. Den gemmes af sig selv.">${esc(a.draft || "")}</textarea>
      ${way === "ai" ? `<p class="hint">Læs den igennem, og udfyld det, der står i [klammer].</p><div class="skriv" style="margin-top:10px"><textarea id="wish" rows="1" placeholder="Fx: mere om tysk, kortere slutning" aria-label="Hvad skal rettes?"></textarea><button data-do="ret" style="width:72px">Ret</button></div>` : ""}
      <button class="main" data-do="pdf" style="margin-top:12px">Lav flot PDF med billede</button>
      <div class="row"><button data-do="kopi">Kopiér</button>${navigator.share ? `<button data-do="del">Del</button>` : ""}<button data-do="feedback">Feedback</button></div>
      ${b.feedback ? thinking("Læser som en leder") : a.feedback ? `<div class="box"><h3 style="margin-top:0">Lederens indtryk</h3><p>${esc(a.feedback.indtryk)}</p><h3>Det virker</h3>${list(a.feedback.godt)}<h3>Ret det her</h3>${list(a.feedback.ret)}${a.feedback.stavefejl?.length ? `<h3>Stavefejl</h3>${list(a.feedback.stavefejl)}` : ""}</div>` : ""}` : ""}
    <button style="width:100%;margin-top:18px" data-do="oev">Øv samtalen til jobbet</button>`}
    <h3>Hvor langt er du?</h3><div class="grid" style="margin-top:0">${Object.entries(STATUS).map(([k, t]) => `<button class="valg" data-st="${st === k ? "" : k}" aria-pressed="${st === k}">${t}</button>`).join("")}</div>${logBoks()}
    <button class="plain" style="width:100%;margin-top:12px" data-do="skjul">${j.id.startsWith("egen-") || j.uop ? "Slet" : "Skjul jobbet"}</button></div>`;
  $("#sheet .sheet").scrollTop = keepTop;
}
const setAi = (id, p) => { ai[id] = { ...ai[id], ...p }; save("ai", ai); };
async function think(id, key, fn) {
  if (busy[id]?.[key]) return;
  (busy[id] ||= {})[key] = true; if (cur === id) drawSheet();
  try { setAi(id, await fn()); } catch (e) { toast(e.message); }
  busy[id][key] = false; if (cur === id) drawSheet(); render();
}
async function laesOgVurder(id) {
  const j = jobById(id); if (j.source && !j.laest) {
    if (j.ulaeselig || busy[id]?.match) return; (busy[id] ||= {}).match = true; if (cur === id) drawSheet();
    try { const r = await call("/api/laes", { kode, id }), ny = bred() ? r.bred || r.teacher : r.teacher || r.bred, i = data.jobs.findIndex((x) => x.id === id); if (ny && i >= 0) { data.jobs[i] = ny; hentVeje(); } else j.laest = true; }
    catch (e) { j.ulaeselig = e.message; } busy[id].match = false;
    if (j.ulaeselig) { if (cur === id) drawSheet(); return; }
  }
  return doMatch(id);
}
const doMatch = (id) => think(id, "match", async () => ({ match: { ...(await ask("match", { job: slim(jobById(id)) })).result, laest: true } }));
const doCoach = () => { const id = cur; return think(id, "coach", async () => ({ coach: (await ask("coach", { job: slim(jobById(id)) })).result })); };
const doFeedback = () => { const id = cur, draft = ai[id]?.draft || ""; if (draft.trim().length < 80) return toast("Skriv lidt mere først, så læser jeg den"); return think(id, "feedback", async () => ({ feedback: (await ask("feedback", { job: slim(jobById(id)), draft })).result })); };
function doDraft(wish) {
  const id = cur, a = ai[id] || {};
  if (!wish && a.draft && !confirm("Det nuværende udkast bliver skrevet over. Fortsæt?")) return;
  return think(id, "draft", async () => ({ draft: (await ask("ansogning", { job: slim(jobById(id)), tone: a.tone || "varm", ...(wish ? { draft: a.draft, wish } : {}) })).text, feedback: null }));
}
// Agenten læser selv de nye job, når appen åbnes
async function autopilot() {
  if (!aiOn() || !(me.erfaring || me.styrker)) return;
  for (const j of data.jobs.filter((x) => wants(x) && !marks[x.id]?.skjult && x.laest && !matchOk(x)).slice(0, 4)) { $("#status").textContent = "Læser nye opslag for dig …"; await doMatch(j.id); }
  render();
}

/* ---------- Små ark ---------- */
function smallSheet(html) { cur = null; $("#sheet").innerHTML = `<div class="sheet"><button class="luk" data-do="luk" aria-label="Luk">✕</button>${html}</div>`; if (!$("#sheet").open) $("#sheet").showModal(); }
const uopSheet = () => smallSheet(`<h2>Skriv uopfordret</h2><p class="s" style="margin-top:6px">${bred() ? "Skriv, hvor du gerne vil arbejde, så laver vi en kort, personlig henvendelse." : "Vælg en skole, så laver vi en kort, personlig henvendelse til skolelederen."}</p>${bred() ? "" : `<div class="grid" style="grid-template-columns:1fr">${SKOLER.map((s) => `<button class="valg" data-skole="${esc(s)}">${esc(s)}</button>`).join("")}</div>`}<label class="f">${bred() ? "Firma eller sted" : "En anden skole"}<input id="skole" style="margin-top:6px"></label><button class="main" style="margin-top:14px" data-do="skole">Gå i gang</button>`);
const egenSheet = () => smallSheet(`<h2>Indsæt et job</h2><p class="s" style="margin-top:6px">Har du set et job på Jobindex, Facebook eller et andet sted? Kopiér teksten herind, så hjælper jeg med resten.</p><label class="f">Titel<input id="eT" style="margin-top:6px"></label><label class="f">${bred() ? "Firma" : "Skole"}<input id="eS" style="margin-top:6px"></label><label class="f">Frist<input id="eF" type="date" style="margin-top:6px"></label><label class="f">Opslagets tekst<textarea id="eX" style="margin-top:6px;min-height:180px"></textarea></label><button class="main" style="margin-top:14px" data-do="gemEgen">Gem jobbet</button>`);
function addOwn(j) { const have = own.find((o) => o.uop && j.uop && o.employer === j.employer); if (!have) { own.unshift(j); save("own", own); } const id = (have || j).id; setMark(id, { skjult: false, status: marks[id]?.status || "gemt" }); render(); openJob(id); }
const addSkole = (s) => s?.trim() ? addOwn({ id: "uop-" + Date.now(), title: `Uopfordret til ${s.trim()}`, employer: s.trim(), uop: true, firstSeen: new Date().toISOString() }) : toast("Skriv navnet på stedet");

/* ---------- Chat ---------- */
async function say(t) {
  t = (t || "").trim(); if (!t) return;
  const c = chat[mode], md = mode; c.push({ role: "du", text: t });
  if ($("#inp")) $("#inp").value = ""; document.activeElement?.blur?.(); render();
  $("#tw").innerHTML = thinking(""); $("#tw").scrollIntoView({ block: "center" });
  try {
    const r = await ask("chat", { mode: md, sprog: md === "samtale" ? sprog : undefined, messages: c, job: md === "samtale" && samtaleJob ? slim(samtaleJob) : undefined, list: data.jobs.filter(wants).map((j) => `${j.title}, ${where(j)}, frist ${j.deadline || "ukendt"}`) });
    c.push({ role: "ai", text: r.text });
  } catch (e) { c.pop(); toast(e.message); if (view === "chat") { render(); if ($("#inp")) $("#inp").value = t; } return; }
  if (view === "chat") { render(); const l = document.querySelectorAll(".m"); l[l.length - 1]?.scrollIntoView({ block: "start", behavior: "smooth" }); }
}
let rec = null;
function mic() {
  if (rec) return rec.stop();
  const base = $("#inp").value; rec = new webkitSpeechRecognition(); rec.lang = "da-DK"; rec.interimResults = true; rec.continuous = true;
  rec.onresult = (e) => { if ($("#inp")) $("#inp").value = (base + " " + [...e.results].map((r) => r[0].transcript).join(" ")).trim(); };
  rec.onerror = (e) => { if (e.error === "not-allowed") toast("Giv lov til mikrofonen for at tale"); };
  rec.onend = () => { rec = null; $("#mic")?.setAttribute("aria-pressed", "false"); };
  rec.start(); $("#mic").setAttribute("aria-pressed", "true");
}

/* ---------- CV ---------- */
async function readCv(file) {
  if (file.size > 6e6) return toast("Filen er for stor. Den må højst være 6 MB.");
  $("#cvs").innerHTML = thinking("Læser dit CV");
  try {
    const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = no; r.readAsDataURL(file); });
    const { result } = await ask("cv", { file: { mime: file.type, data: b64 }, profile: {} });
    for (const k of ["navn", "uddannelse", "erfaring", "styrker"]) if (typeof result[k] === "string" && result[k].trim()) me[k] = result[k].trim();
    save("me", me); render(); toast("Dit CV er læst. Tjek, at det passer.");
  } catch (e) { toast(e.message || "Kunne ikke læse filen"); render(); }
}

/* ---------- PDF med billede ---------- */
let designId = null;
async function readFoto(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }), s = Math.min(bmp.width, bmp.height), c = document.createElement("canvas"); c.width = c.height = 560;
    c.getContext("2d").drawImage(bmp, (bmp.width - s) / 2, bmp.height > bmp.width ? (bmp.height - s) * 0.25 : 0, s, s, 0, 0, 560, 560);
    foto = c.toDataURL("image/jpeg", 0.88); save("foto", foto);
  } catch { return toast("Billedet kunne ikke læses. Prøv et andet."); }
  if (designId && $("#design")) drawDesign(); else { document.activeElement?.blur?.(); render(); }
}
const pdfData = () => { const rolle = bred() ? "" : "Lærer"; const j = jobById(designId); return { ...design, rolle, foto, me, job: j, text: ai[designId]?.draft || "" }; };
async function drawDesign(top) {
  cur = null; const keep = top ? 0 : $("#sheet .sheet")?.scrollTop || 0;
  const T = [["top", "Topbånd"], ["side", "Sidebjælke"], ["klassisk", "Klassisk"], ["tavle", "Tavle"]], C = [["#1d4f8c", "Blå"], ["#0f6b5c", "Grøn"], ["#b3402e", "Teglrød"], ["#6a3fa0", "Lilla"], ["#b0306a", "Pink"], ["#2b2f3a", "Sort"]];
  let pages = []; try { pages = await KlokkePdf.preview(pdfData()); } catch (e) { console.error(e); toast("Forhåndsvisningen fejlede"); }
  const mangler = (pdfData().text.match(/\[[^\]]+\]/g) || []).length;
  $("#sheet").innerHTML = `<div class="sheet" id="design"><button class="luk" data-do="tilbage" aria-label="Tilbage">✕</button><h2>Din ansøgning</h2>
    ${mangler ? `<p style="color:var(--bad);margin-top:6px">Husk at udfylde ${mangler} ${mangler === 1 ? "sted" : "steder"} i [klammer], før du sender.</p>` : ""}
    <div class="ark">${pages.map((p) => `<div>${p}</div>`).join("")}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr">${T.map(([k, t]) => `<button class="valg" data-tpl="${k}" aria-pressed="${design.tpl === k}">${t}</button>`).join("")}</div>
    ${design.tpl === "tavle" ? "" : `<div class="farver">${C.map(([k, t]) => `<button data-color="${k}" aria-label="${t}" aria-pressed="${design.color === k}" style="background:${k}"></button>`).join("")}</div>`}
    <div class="foto">${foto ? `<img src="${esc(foto)}" alt="Dit billede">` : `<i></i>`}<label class="file">${foto ? "Skift billede" : "Vælg billede"}<input id="foto2" type="file" accept="image/*" hidden></label></div>
    <label class="sw"><span>Læg CV med som ekstra side</span><input type="checkbox" id="cvmed" ${design.cv ? "checked" : ""}></label>
    ${me.telefon && me.email ? "" : `<p class="hint">Telefon og mail mangler. Skriv dem under Mig → Billede og kontakt.</p>`}
    <button class="main" data-do="hent" style="margin-top:16px">Hent PDF</button>${navigator.canShare ? `<button style="width:100%;margin-top:8px" data-do="delPdf">Del PDF</button>` : ""}</div>`;
  $("#sheet .sheet").scrollTop = keep;
}
async function outPdf(share) {
  try {
    const d = pdfData(), blob = await KlokkePdf.blob(d), name = `Ansøgning ${[me.navn, d.job?.employer].filter(Boolean).join(" ")}`.replace(/[^\wæøåÆØÅéÉüÜ .-]+/g, " ").trim() + ".pdf", file = new File([blob], name, { type: "application/pdf" });
    if (share) { if (navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], title: name }).catch(() => {}); return toast("Telefonen kan ikke dele filen. Brug Hent PDF."); }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast("PDF'en er hentet");
  } catch (e) { console.error(e); toast("PDF'en kunne ikke laves"); }
}

/* ---------- Notifikationer ---------- */
const follow = () => Object.entries(marks).filter(([, m]) => m.status === "gemt" && !m.skjult).map(([id]) => id);
async function pushOn() {
  try {
    const p = await Notification.requestPermission();
    if (p !== "granted") { render(); return toast(p === "denied" ? "Telefonen blokerer stadig. Følg de tre trin." : "Tryk Tillad, når telefonen spørger"); }
    await subscribe(); ringBell(); toast("Beskeder er slået til");
  } catch (e) { toast(e.message); }
  render();
}
async function subscribe() {
  const reg = await navigator.serviceWorker.ready, { publicKey } = await call("/api/push/key");
  const b = publicKey.replace(/-/g, "+").replace(/_/g, "/"), key = Uint8Array.from(atob(b + "=".repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const r = await call("/api/push/subscribe", { subscription: s.toJSON(), prefs, krav: tilServer(), hj: tilServerHj(), follow: follow() }); sub = s; if (r.warning) toast(r.warning);
}
async function pushOff() { try { await call("/api/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); sub = null; toast("Notifikationer er slået fra"); } catch (e) { toast(e.message); } render(); }
let nyT;
function nySoegning() { save("prefs", prefs); sync(); render(); clearTimeout(nyT); nyT = setTimeout(refresh, 500); } // nye kriterier → ny liste
let syncT, mailT;
function sync() { if (mail.on && adgang()) { clearTimeout(mailT); mailT = setTimeout(() => call("/api/mail", { kode, to: mail.to, prefs, mode: mail.mode, quiet: true }).catch(() => {}), 1200); } if (!sub) return; clearTimeout(syncT); syncT = setTimeout(() => call("/api/push/subscribe", { subscription: sub.toJSON(), prefs, krav: tilServer(), hj: tilServerHj(), follow: follow() }).catch((e) => toast("Valget nåede ikke frem: " + e.message)), 900); }
const ringBell = () => { const b = $("#bell"); b.classList.remove("ring"); void b.getBoundingClientRect(); b.classList.add("ring"); };

async function refresh() {
  try {
    const d = await call("/api/jobs"), b = bred() ? await call("/api/bred", { prefs }) : null;
    data = b ? { ...d, jobs: b.jobs, ialt: b.ialt, dyb: b.dyb } : d; loaded = true; render(); hentVeje();
  }
  catch { $("#status").textContent = navigator.onLine ? "Kunne ikke hente job. Prøv igen." : "Ingen internet"; if (!loaded) render(); }
}
async function check() {
  const b = $("#bell"); if (b.classList.contains("busy")) return;
  b.classList.add("busy"); document.body.classList.add("busy"); $("#status").textContent = "Leder efter job …";
  try { const r = await call("/api/check", {}); await refresh(); toast(r.fresh ? "Jeg har lige tjekket" : "Færdig med at lede"); } catch (e) { toast(e.message); }
  b.classList.remove("busy"); document.body.classList.remove("busy"); render(); autopilot();
}
function openHash(h) { if (h === "#krav" || h === "#moder") { history.replaceState(null, "", "./"); return goSide(h.slice(1)); } const m = (h || "").match(/^#(job|skriv)=(.+)$/); if (!m) return; history.replaceState(null, "", "./"); openJob(decodeURIComponent(m[2]), m[1] === "skriv"); }

/* ---------- Tryk ---------- */
const DO = {
  modeTil: () => { const dato = $("#mDato").value, tid = $("#mTid").value, hvem = $("#mHvem").value, note = $("#mNote").value.trim().slice(0, 80); if (!dato) return toast("Vælg en dato"); nytHj({ moder: [...(hj().moder || []).filter((m) => m.dato >= dagIso()), { dato, tid, hvem, note }] }); toast("Mødet er gemt"); },
  cvOk: () => { nytHj({ cv: dagIso() }); toast("Godt. Jeg minder dig om det om en måned"); },
  logEn: async () => { const l = { url: jobById(cur)?.url, ...(marks[cur]?.log || nyLog(jobById(cur))) }; try { await navigator.clipboard.writeText(logLinjer(l).join("\n")); toast("Kopieret. Sæt det ind i jobloggen."); } catch { toast("Kunne ikke kopiere"); } },
  logKopi: async () => { try { await navigator.clipboard.writeText(logs().map((l) => logLinjer(l).join("\n")).join("\n\n")); toast("Alle søgte job er kopieret"); } catch { toast("Kunne ikke kopiere"); } },
  logPdf: async () => {
    toast("Laver PDF …"); const l = logs();
    try { gemFil(await KlokkePdf.log({ navn: me.navn, titel: `${dkDato(l.at(-1).dato)} til ${dkDato(l[0].dato)}`, rows: l.map((x) => ({ titel: x.titel || "Uden titel", linjer: logLinjer(x).slice(x.titel ? 1 : 0) })) }), `Søgte job ${dagIso()}.pdf`); } catch { toast("PDF'en kunne ikke laves. Prøv igen."); }
  },
  findAdr: async () => {
    const q = $("#adrInp").value.trim(); if (q.length < 4) return toast("Skriv vej, nummer og by"); document.activeElement?.blur?.(); toast("Leder …");
    try { fund = (await call("/api/adresse", { kode, q })).fund; render(); } catch (e) { toast(e.message); }
  },
  brugKm: () => saetHjem(prefs.hjem),
  findMig: () => {
    if (!navigator.geolocation) return toast("Telefonen kan ikke finde din placering. Vælg din by.");
    toast("Finder dig …");
    navigator.geolocation.getCurrentPosition(({ coords: c }) => {
      const p = [+c.latitude.toFixed(3), +c.longitude.toFixed(3)]; // rundet til ca. 100 m
      if (langt(p, POS[9800]) > 70) return toast("Du er uden for Vendsyssel lige nu. Vælg din by i stedet.");
      saetHjem(p); toast("Fundet!");
    }, (e) => toast(e.code === 1 ? "Placering er ikke tilladt. Vælg din by i stedet." : "Jeg kunne ikke finde dig. Vælg din by."), { timeout: 12000, maximumAge: 6e5 });
  },
  visFlere: () => { flere += 20; render(); },
  ordPlus: () => { const w = $("#ordInp").value.toLowerCase().trim().slice(0, 30); if (w.length < 2) return toast("Skriv et søgeord"); $("#ordInp").value = ""; document.activeElement?.blur?.(); prefs.ord = [...new Set([...(prefs.ord || []), w])].slice(0, 12); nySoegning(); },
  inviter: () => { const k = $("#inv").value.trim(); k ? faerdigLogin(k) : toast("Skriv koden"); },
  visBrugere: async () => { try { const r = await call("/api/users", {}); brugere = r.users; inviterede = r.inviter; render(); } catch (e) { toast(e.message); } },
  delApp: () => navigator.share({ title: "Skoleklokken", text: "Du er inviteret til Skoleklokken. Åbn linket, og log ind med Google:", url: location.origin + "/" }).catch(() => {}),
  inviterMail: async () => {
    const m = $("#invMail").value.trim(); if (!m) return toast("Skriv en mail");
    try { inviterede = (await call("/api/users/invite", { email: m })).inviter; brugere ||= (await call("/api/users", {})).users; $("#invMail").value = ""; document.activeElement?.blur?.(); render(); toast(`${m} er inviteret`); if (navigator.share) navigator.share({ title: "Skoleklokken", text: "Du er inviteret til Skoleklokken. Åbn linket, og log ind med Google:", url: location.origin }).catch(() => {}); } catch (e) { toast(e.message); }
  },
  logud: async () => { await flush(); if (dirty.size && !confirm("Noget er ikke gemt på kontoen endnu. Log ud alligevel?")) return; if (sub) await pushOff(); try { await call("/api/logout", {}); } catch (e) { return toast(e.message); } afslut(); },
  sletKonto: async () => { if (!confirm("Slet kontoen, profilen og alle ansøgninger? Det kan ikke fortrydes.")) return; try { await call("/api/me/delete", {}); } catch (e) { return toast(e.message); } if (sub) await sub.unsubscribe().catch(() => {}); afslut(); },
  gemSetup, opsaet: () => { $("#sheet").close(); goSide("nogler"); }, migTilbage: () => history.state?.side ? history.back() : (side = null, go("mig")),
  proeve: async () => { try { await call("/api/push/test", { endpoint: sub.endpoint }); toast("Sendt! Kig øverst på skærmen."); } catch (e) { toast(e.message); } }, deep, mailOn, pdf: () => { if (!(ai[cur]?.draft || "").trim()) return toast("Skriv ansøgningen først"); designId = cur; drawDesign(true); }, tilbage: () => { cur = designId; drawSheet(); $("#sheet .sheet").scrollTop = 0; }, hent: () => outPdf(false), delPdf: () => outPdf(true),
  fotoVaek: () => { foto = ""; save("foto", ""); render(); },
  mailOff: async () => { try { await call("/api/mail/stop", { kode, to: mail.to }); mail.on = false; save("mail", mail); toast("Du får ikke flere mails"); } catch (e) { toast(e.message); } render(); },
  pushOn, pushOff, uop: uopSheet, egen: egenSheet, mic, send: () => say($("#inp").value), luk: () => $("#sheet").close(), coach: doCoach, feedback: doFeedback,
  match: () => { const j = jobById(cur); if (j) delete j.ulaeselig; return laesOgVurder(cur); }, draft: () => doDraft(), skole: () => addSkole($("#skole").value),
  ret: () => { const w = $("#wish").value.trim(); w ? doDraft(w) : toast("Skriv, hvad der skal ændres"); },
  install: async () => { installEvt.prompt(); const r = await installEvt.userChoice; if (r.outcome === "accepted") { installEvt = null; toast("Åbn Skoleklokken fra hjemmeskærmen, og tillad notifikationer der"); } render(); },
  kode: async () => { const el = [...document.querySelectorAll("#kode")].at(-1), k = el.value.trim(); if (!k) return; kode = k; try { await ask("ping"); save("kode", kode); el.blur(); toast("Du er klar"); ringBell(); if (cur && $("#sheet").open) drawSheet(); render(); autopilot(); } catch (e) { kode = ""; toast(e.message); } },
  kopi: async () => { try { await navigator.clipboard.writeText(ai[cur]?.draft || ""); toast("Kopieret"); } catch { $("#draft").select(); toast("Markeret. Tryk Kopiér i menuen."); } },
  del: () => navigator.share({ title: jobById(cur).title, text: ai[cur]?.draft || "" }).catch(() => {}),
  skjul: () => { const own1 = own.some((o) => o.id === cur); if (own1) { if (!confirm("Slet jobbet og ansøgningen?")) return; own = own.filter((o) => o.id !== cur); save("own", own); delete marks[cur]; delete ai[cur]; save("marks", marks); save("ai", ai); sync(); } else setMark(cur, { skjult: true, status: "" }); $("#sheet").close(); },
  oev: () => { samtaleJob = jobById(cur); mode = "samtale"; chat.samtale = []; $("#sheet").close(); go("chat"); },
  nyChat: () => { chat[mode] = []; render(); },
  gemEgen: () => { const t = $("#eT").value.trim(), x = $("#eX").value.trim(); if (!t) return toast("Skriv en titel"); addOwn({ id: "egen-" + Date.now(), title: t, employer: $("#eS").value.trim(), deadline: $("#eF").value || null, text: x, firstSeen: new Date().toISOString() }); },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (b.id === "bell") return check();
  if (d.do) return DO[d.do]();
  if (d.side) { goSide(d.side); if (d.side === "konto" && konto?.admin && !brugere) DO.visBrugere(); return; }
  if (d.go) { if (side) { side = null; if (history.state?.side) history.replaceState(null, ""); } return go(d.go); }
  if (d.filt) { filt = d.filt; flere = 20; return render(); }
  if (d.job) return openJob(d.job);
  if (d.skole) return addSkole(d.skole);
  if (d.say) return say(d.say);
  if (d.mode) { mode = d.mode; return render(); }
  if (d.sprog) { if (sprog !== d.sprog) { sprog = d.sprog; save("sprog", sprog); chat.samtale = []; } return render(); }
  if (d.fulgt) { setMark(d.fulgt, { fulgt: true }); toast("Godt gået"); return render(); }
  if (d.modevaek) { nytHj({ moder: (hj().moder || []).filter((m) => m.dato + m.tid + m.hvem !== d.modevaek) }); return; }
  if (d.fag) { prefs.fag = prefs.fag.includes(d.fag) ? prefs.fag.filter((x) => x !== d.fag) : [...prefs.fag, d.fag]; save("prefs", prefs); sync(); return render(); }
  if (d.fjern) { const u = brugere.find((x) => x.id === d.fjern); if (confirm(`Fjern ${u?.email} og alle personens data?`)) call("/api/users/delete", { id: d.fjern }).then(() => { brugere = brugere.filter((x) => x.id !== d.fjern); render(); toast("Brugeren er fjernet"); }).catch((x) => toast(x.message)); return; }
  if (d.kopi) { navigator.clipboard.writeText(d.kopi).then(() => { b.textContent = "Kopieret ✓"; setTimeout(() => (b.textContent = "Kopiér"), 2000); }).catch(() => toast("Hold fingeren på teksten for at kopiere")); return; }
  if (d.afinv) { call("/api/users/uninvite", { email: d.afinv }).then((r) => { inviterede = r.inviter; render(); toast("Invitationen er fjernet"); }).catch((x) => toast(x.message)); return; }
  if (d.type) {
    prefs.mode = d.type; flere = 20;
    if (bred()) { prefs.ufag ??= true; prefs.br ||= []; prefs.ord ||= []; if (/^Læreruddannet$/.test(me.uddannelse.trim())) { me.uddannelse = ""; save("me", me); } } else if (!me.uddannelse.trim()) { me.uddannelse = "Læreruddannet"; save("me", me); }
    nySoegning(); return view === "job" ? goSide(bred() ? "soeg" : "fag") : undefined;
  }
  if (d.br) { prefs.br = prefs.br?.includes(d.br) ? prefs.br.filter((x) => x !== d.br) : [...(prefs.br || []), d.br]; return nySoegning(); }
  if (d.ordvaek) { prefs.ord = prefs.ord.filter((x) => x !== d.ordvaek); return nySoegning(); }
  if (d.mm) { mail.mode = d.mm; save("mail", mail); if (mail.on) { sync(); toast("Gemt"); } return render(); }
  if (d.tpl || d.color) { Object.assign(design, d.tpl ? { tpl: d.tpl } : { color: d.color }); save("design", design); return drawDesign(); }
  if (d.enhed) { const t = d.enhed === "min" ? prefs.min || (prefs.km ? Math.round(prefs.km / KMPRMIN) : 30) : prefs.km || 20; if (prefs.km) saetAfstand(t, d.enhed); else { prefs.enhed = d.enhed; save("prefs", prefs); render(); } return; }
  if (d.hurtig) return saetAfstand(d.hurtig);
  if (d.near) { prefs.zips = [...new Set([...prefs.zips, ...d.near.split(",")])]; prefs.km = null; prefs.byOk = true; save("prefs", prefs); sync(); render(); return autopilot(); }
  if (d.ledv) { document.documentElement.dataset.led = d.ledv; save("led", d.ledv); return render(); }
  if (d.adr) { const f = fund?.[+d.adr]; if (!f) return; if (langt(f.pos, POS[9800]) > 70) return toast("Adressen er uden for Vendsyssel"); saetHjem(f.pos, f.navn); return toast("Adressen er gemt"); }
  if (d.zip) { const h = prefs.zips.includes(d.zip); if (h && prefs.zips.length === 1) return toast("Vælg mindst ét sted"); prefs.zips = h ? prefs.zips.filter((x) => x !== d.zip) : [...prefs.zips, d.zip]; prefs.km = null; prefs.byOk = true; return bred() ? nySoegning() : (save("prefs", prefs), sync(), render()); }
  if (d.kravn) return nytKrav({ n: Math.min(40, Math.max(1, (prefs.krav?.n || 2) + +d.kravn)) });
  if (d.kravpr) return nytKrav({ pr: d.kravpr });
  if (d.logv) { const [a, b] = d.logv.split(":"); setLog(cur, { [a]: b }); return drawSheet(); }
  if (d.st !== undefined) { setMark(cur, { status: d.st, ...(SOGT.includes(d.st) && !marks[cur]?.log ? { log: nyLog(jobById(cur)) } : {}) }); if (d.st === "fik") { ringBell(); toast("Tillykke med jobbet!"); } drawSheet(); return render(); }
  if (d.tone) { setAi(cur, { tone: d.tone }); return drawSheet(); }
  if (d.way) { setMark(cur, { skriv: d.way, status: marks[cur]?.status || "gemt" }); drawSheet(); if (d.way === "selv" && !ai[cur]?.coach) doCoach(); return render(); }
});
document.addEventListener("change", (e) => { if (e.target.id === "kmTal") saetAfstand(e.target.value); });
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "km") { // tegner live, mens man trækker
    prefs.km = +t.value; prefs.zips = inden(prefs.km);
    $("#kmUd").textContent = prefs.km; $("#kmAntal").textContent = radiusTekst(); $("#rCirkel").setAttribute("r", prefs.km);
    for (const g of document.querySelectorAll("[data-prik]")) g.classList.toggle("med", prefs.zips.includes(g.dataset.prik));
    for (const b of document.querySelectorAll("[data-zip]")) b.setAttribute("aria-pressed", prefs.zips.includes(b.dataset.zip));
  }
  if (t.dataset.me) { me[t.dataset.me] = t.value; save("me", me); }
  if (t.id === "draft") setAi(cur, { draft: t.value });
});
document.addEventListener("change", (e) => {
  const L = e.target.dataset.log;
  if (e.target.id === "kravPaa") nytKrav({ paa: e.target.checked });
  if (e.target.id === "hjOp") nytHj({ op: e.target.checked });
  if (e.target.id === "hjRap") nytHj({ rap: e.target.checked });
  if (L) {
    if (L === "dato" && !(e.target.value && e.target.value <= dagIso())) { e.target.value = marks[cur]?.log?.dato || dagIso(); return toast("Vælg en dato til og med i dag"); }
    setLog(cur, { [L]: e.target.value.trim() }); const f = $("#logBoks p.s"), m = manglerI(marks[cur].log); if (f) f.textContent = m.length ? `Mangler: ${m.join(", ")}` : "Alt er udfyldt.";
  }
  if (e.target.dataset.logc) setLog(cur, { [e.target.dataset.logc]: e.target.checked });
  if (e.target.id === "km") { nytOmraade(); $("#km")?.focus({ preventScroll: true }); } if (e.target.id === "hjem" && POS[e.target.value]) saetHjem(e.target.value); if (e.target.id === "ufag") { prefs.ufag = e.target.checked; nySoegning(); } if (e.target.id === "cvmed") { design.cv = e.target.checked; save("design", design); drawDesign(); } if (/^foto/.test(e.target.id) && e.target.files[0]) readFoto(e.target.files[0]); if (e.target.id === "cv" && e.target.files[0]) readCv(e.target.files[0]); });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "kode") DO.kode(); if (e.key === "Enter" && e.target.id === "ordInp") DO.ordPlus(); if (e.key === "Enter" && e.target.id === "adrInp") DO.findAdr(); });
$("#sheet").addEventListener("close", () => { cur = null; designId = null; render(); });
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; render(); });
addEventListener("appinstalled", () => { installEvt = null; render(); });
document.addEventListener("visibilitychange", async () => { if (document.hidden) return flush(); await refresh(); hentKonto(); autopilot(); });

(async () => {
  render();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", async (e) => { if (e.data?.open) { await refresh(); openHash(e.data.open); } });
    navigator.serviceWorker.register("sw.js").then((r) => r.pushManager?.getSubscription()).then((s) => { sub = s || null; render(); }).catch(() => {});
  }
  // Giver hun lov i telefonens indstillinger, slår klokken sig selv til
  navigator.permissions?.query({ name: "notifications" }).then((p) => { p.onchange = async () => { if (p.state === "granted" && !sub) { try { await subscribe(); ringBell(); toast("Beskeder er slået til"); } catch (e) { toast(e.message); } } render(); }; }).catch(() => {});
  await refresh(); save("visit", new Date().toISOString());
  const g = new URLSearchParams(location.hash.slice(1));
  if (g.get("id_token") || g.get("error")) { history.replaceState(null, "", "/"); if (g.get("id_token")) { loginToken = g.get("id_token"); await faerdigLogin(); } else toast("Login blev afbrudt"); return; }
  hentKonto();
  const h = location.hash; openHash(h); if (!h) autopilot();
})();
