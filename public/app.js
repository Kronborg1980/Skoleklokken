"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Telefonen kunne ikke gemme det"); } };

/* ---------- Tilstand: alt personligt bor kun på telefonen ---------- */
let prefs = load("prefs", { zips: ["9800"] });
let marks = load("marks", {});      // id → {status, skriv, skjult, job}
let ai = load("ai", {});            // id → {match, coach, feedback, draft, tone}
let own = load("own", []);          // job hun selv har lagt ind + uopfordrede
let me = load("me", { navn: "", uddannelse: "Læreruddannet med linjefag i dansk, engelsk og tysk", erfaring: "", styrker: "", vigtigt: "", stil: "" });
const AI_FELTER = ["navn", "uddannelse", "erfaring", "styrker", "vigtigt", "stil"]; // telefon, mail, adresse og foto sendes aldrig til AI'en
let design = load("design", { tpl: "top", color: "#1d4f8c", cv: true }), foto = load("foto", ""), mail = load("mail", { to: "", mode: "straks", on: false });
let kode = load("kode", "");
let chat = { hjaelp: [], samtale: [] }, mode = "hjaelp", samtaleJob = null;
let data = { jobs: [], sources: {}, zips: { 9800: "Hjørring" }, ai: false }, loaded = false, view = "job", sub = null, cur = null, installEvt = null;
const lastVisit = load("visit", null);
document.documentElement.dataset.led = load("led", "regnbue");
for (const m of Object.values(marks)) if (!m.status) m.status = m.sogt ? "sogt" : m.gemt ? "gemt" : "";

const STATUS = { gemt: "Gemt", sogt: "Søgt", samtale: "Til samtale", fik: "Fik jobbet 🎉" };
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
const aiOn = () => data.ai && !!kode;
async function ask(task, extra = {}) {
  document.body.classList.add("busy");
  try { return await call("/api/ai", { kode, task, profile: Object.fromEntries(AI_FELTER.map((k) => [k, me[k]])), ...extra }); }
  catch (e) { if (e.status === 401) { kode = ""; save("kode", ""); } throw e; }
  finally { document.body.classList.remove("busy"); }
}
const slim = (j) => ({ id: j.id, title: j.title, employer: j.employer, town: j.town, deadline: j.deadline, text: j.text, uop: j.uop });
const jobById = (id) => data.jobs.find((j) => j.id === id) || own.find((j) => j.id === id) || marks[id]?.job;
const wants = (j) => prefs.zips.includes(j.zip || "9800"); // alle fag er med
const tysk = (j) => (j.mine || []).includes("Tysk");
const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 2 ? "lige nu" : m < 60 ? `for ${m} min. siden` : m < 1440 ? `for ${Math.round(m / 60)} t. siden` : `for ${Math.round(m / 1440)} dage siden`; };
const M = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
function left(d) { const n = new Date(); return Math.round((Date.parse(d) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); }
function frist(j) {
  if (j.uop) return "Uopfordret ansøgning";
  if (!j.deadline) return "Ingen frist oplyst";
  const n = left(j.deadline), w = n < 0 ? "udløbet" : n === 0 ? "i dag" : n === 1 ? "i morgen" : `om ${n} dage`;
  return `<span class="frist ${n <= 5 ? "snart" : ""}">Frist ${+j.deadline.slice(8)}. ${M[+j.deadline.slice(5, 7) - 1]}</span> (${w})`;
}
const tjek = (j) => j.sure === false ? `<br>Fundet på nettet. Tjek selv, at det stadig er aktivt.` : "";
const where = (j) => [j.employer, j.town ? `${j.zip || ""} ${j.town}`.trim() : ""].filter(Boolean).join(" · ");
const list = (a) => `<ul>${(Array.isArray(a) ? a : []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
const thinking = (t) => `<div class="think"><i></i><i></i><i></i>${esc(t)}</div>`;

/* ---------- Visninger ---------- */
function setMark(id, patch) { marks[id] = { status: "", ...marks[id], job: slimKeep(jobById(id)), ...patch }; save("marks", marks); sync(); }
const slimKeep = (j) => j && { ...j, text: undefined };
function card(j) {
  const m = marks[j.id] || {}, a = ai[j.id]?.match, isNew = lastVisit && j.firstSeen > lastVisit && !m.status;
  const chips = [isNew ? `<span class="chip ny">Ny</span>` : "", a ? `<span class="chip niv">${esc(a.niveau)} match</span>` : "", m.status ? `<span class="chip">${STATUS[m.status]}</span>` : "", ...(j.mine || []).map((s) => `<span class="chip mine">${esc(s)}</span>`), ...(j.other || []).slice(0, 3).map((s) => `<span class="chip">${esc(s)}</span>`)].join("");
  return `<button class="job glass ${j.level === "top" || a?.niveau === "stærkt" ? "led" : ""}" data-job="${esc(j.id)}">${chips ? `<span class="chips">${chips}</span>` : ""}<h2>${esc(j.title)}</h2><p class="meta">${esc(where(j))}<br>${frist(j)}${tjek(j)}</p>${a ? `<p class="dom">${esc(a.kort)}</p>` : ""}</button>`;
}
function pushCard() {
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (sub) return `<div class="ok glass"><b>Klokken ringer ved nye job</b><button class="plain" data-do="pushOff">Slå fra</button></div>`;
  const inst = installEvt ? `<button class="main" data-do="install">Installér som app</button>` : "";
  if (!can) return ios ? `<div class="card glass led"><h2>Læg appen på hjemmeskærmen</h2><p class="s">Tryk på Del i Safari, og vælg “Føj til hjemmeskærm”. Åbn den derfra, så kan du slå klokken til.</p></div>` : `<div class="card glass"><h2>Åbn appen i Chrome</h2><p class="s">Denne browser kan ikke vise notifikationer.</p></div>`;
  if (Notification.permission === "denied") return `<div class="card glass led"><h2>Lås op for notifikationer</h2><p class="s">Telefonen har sagt nej på forhånd, så du skal give lov ét sted:</p>${standalone()
    ? `<ol class="trin"><li>Hold fingeren på app-ikonet på hjemmeskærmen</li><li>Tryk på ⓘ og så <b>Notifikationer</b></li><li>Slå dem til, og kom tilbage hertil</li></ol>`
    : `<ol class="trin"><li>Tryk på ikonet til venstre for webadressen øverst</li><li>Tryk på <b>Tilladelser</b> og så <b>Notifikationer</b></li><li>Vælg <b>Tillad</b>, og kom tilbage hertil</li></ol>`}${inst || `<button class="main" data-do="pushOn">Prøv igen</button>`}</div>`;
  return `<div class="card glass led"><h2>Få besked med det samme</h2><p class="s">Klokken ringer, når der kommer et nyt job til dig, og når en frist nærmer sig.</p><button class="main" data-do="pushOn">Tillad notifikationer</button>${installEvt ? `<button class="plain" style="width:100%;margin-top:6px" data-do="install">Installér som app</button>` : ""}</div>`;
}
/* ---------- Indstillinger og tjekliste ---------- */
let side = null; // åben underside
const felt = (k, t, h, big) => `<label class="f">${t}<small>${h}</small>${big ? `<textarea data-me="${k}">${esc(me[k])}</textarea>` : `<input data-me="${k}" value="${esc(me[k])}" autocomplete="${k === "navn" ? "name" : "off"}">`}</label>`;
const SIDER = {
  nogler: ["Kode og nøgler", () => setupCard()],
  besked: ["Notifikationer", () => pushCard() + (sub ? `<div class="card glass"><h2>Virker det?</h2><p class="s">Send en prøve til denne telefon.</p><button class="main" data-do="proeve">Send en prøve</button></div>` : "")],
  profil: ["Profil og CV", () => `<div class="card glass"><h2>Din profil</h2><p class="s">Jo mere du skriver her, jo mere lyder ansøgningerne som dig. Profilen gemmes kun på telefonen og sendes til Googles AI, når Klokken hjælper dig.</p>
      ${aiOn() ? `<label class="file" style="width:100%;margin-top:14px">Læs mit CV (PDF eller foto)<input id="cv" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden></label><div id="cvs"></div>` : ""}
      ${felt("navn", "Navn", "Som det skal stå i ansøgningen")}${felt("uddannelse", "Uddannelse", "Linjefag og kurser", 1)}${felt("erfaring", "Erfaring", "Skoler, klassetrin og opgaver", 1)}${felt("styrker", "Det er jeg god til", "Gerne med en lille historie", 1)}${felt("vigtigt", "Det er vigtigt for mig", "Fx timer, klassetrin, afstand", 1)}${felt("stil", "Sådan skriver jeg", "Indsæt en gammel ansøgning, så rammer Klokken din tone", 1)}</div>`],
  ansog: ["Billede og kontakt", () => `<div class="card glass"><h2>Til dine ansøgninger</h2><p class="s">Bruges kun i PDF'en. Det bliver på telefonen og sendes ikke til AI'en.</p><div class="foto">${foto ? `<img src="${esc(foto)}" alt="Dit billede">` : `<i></i>`}<label class="file">${foto ? "Skift billede" : "Vælg billede"}<input id="foto" type="file" accept="image/*" hidden></label>${foto ? `<button class="plain" data-do="fotoVaek">Fjern</button>` : ""}</div>${felt("telefon", "Telefon", "")}${felt("email", "Mail", "")}${felt("adresse", "Adresse", "")}</div>`],
  byer: ["Byer", () => `<div class="card glass"><h2>Hvor må jobbet ligge?</h2><p class="s">Vælg alle de byer, du gerne vil køre til.</p><div class="grid">${Object.entries(data.zips).sort((a, b) => (b[0] === "9800") - (a[0] === "9800") || a[1].localeCompare(b[1], "da")).map(([z, t]) => `<button class="valg" data-zip="${z}" aria-pressed="${prefs.zips.includes(z)}">${esc(t)}</button>`).join("")}</div></div>`],
  mail: ["Job på mail", () => mailCard()],
  led: ["LED-farver", () => `<div class="card glass"><h2>LED-farver</h2><div class="grid">${[["regnbue", "Regnbue"], ["solnedgang", "Solnedgang"], ["hav", "Hav"], ["slik", "Slik"]].map(([k, t]) => `<button class="valg led-valg" data-ledv="${k}" data-led="${k}" aria-pressed="${document.documentElement.dataset.led === k}"><i></i>${t}</button>`).join("")}</div></div>`],
  kilder: ["Her leder jeg", () => { const names = { kommune: "Hjørring Kommune", laererjob: "lærerjob.dk", jobnet: "Jobnet", deep: "Hele nettet" }; return `<div class="card glass"><h2>Her leder jeg</h2><ul class="kilder">${Object.entries(names).filter(([k]) => k !== "kommune" || data.sources.kommune).map(([k, n]) => { const s = data.sources[k]; return `<li class="${!s?.triedAt ? "nej" : s.failSince ? "fejl" : ""}"><span>${n}</span><span>${!s?.triedAt ? "ikke tjekket endnu" : s.failSince ? "kan ikke læses nu" : ago(s.okAt)}</span></li>`; }).join("")}</ul></div>`; }],
};
// [side, titel, klar?, hvad mangler, valgfri]
const punkter = () => [
  ["besked", "Appen ligger på hjemmeskærmen", !!standalone(), "Installér den, så virker beskeder bedst"],
  ["besked", "Notifikationer er slået til", !!sub, "Tryk for at give lov"],
  ["nogler", "Familiens kode er valgt", !!(data.kodeSat && kode), "Låser AI og mail op"],
  ["nogler", "AI er slået til", !!data.ai, "Mangler en Gemini-nøgle"],
  ["byer", "Byer er valgt", load("prefs", null) !== null, `Lige nu kun ${data.zips[prefs.zips[0]] || "Hjørring"}`],
  ["profil", "Profilen er udfyldt", !!(me.navn?.trim() && me.erfaring?.trim()), me.navn?.trim() ? "Mangler erfaring" : "Mangler navn og erfaring"],
  ["ansog", "Telefon og mail til ansøgningen", !!(me.telefon?.trim() && me.email?.trim()), "Står øverst i PDF'en"],
  ["ansog", "Billede til ansøgningen", !!foto, "Gør ansøgningen personlig", true],
  ["mail", "Job på mail", !!mail.on, data.mail ? "Skriv din mail" : "Kræver Gmail under nøgler", true],
];
function tjekliste() {
  if (!loaded) return "";
  const p = punkter(), n = p.filter((x) => x[2]).length, next = p.find((x) => !x[2] && !x[4]);
  return `<div class="card glass ${next ? "led" : ""}"><h2>${n === p.length ? "Alt er sat op ✨" : next ? `${n} af ${p.length} er klar` : "Klar til brug"}</h2><div class="maaler" role="img" aria-label="${n} af ${p.length} er klar">${p.map((x) => `<i class="${x[2] ? "on" : ""}"></i>`).join("")}</div>
    <ul class="tjek">${p.map(([s, t, ok, h, opt]) => `<li><button data-side="${s}" class="${ok ? "ok2" : ""}"><span class="flue">${ok ? `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>` : ""}</span><span><b>${t}</b>${ok ? "" : `<small>${esc(h)}${opt ? " · valgfrit" : ""}</small>`}</span></button></li>`).join("")}</ul>
    ${next ? `<button class="main" data-side="${next[0]}">Næste trin</button>` : ""}</div>`;
}
const migMenu = () => `<div class="card glass menu"><h2>Indstillinger</h2>${Object.entries(SIDER).map(([k, [t]]) => `<button data-side="${k}">${t}<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>`).join("")}</div>`;
function goSide(k) { side = k; if (history.state?.side) history.replaceState({ side: k }, ""); else history.pushState({ side: k }, ""); go("mig"); }
addEventListener("popstate", (e) => { if ($("#sheet").open) $("#sheet").close(); side = e.state?.side && SIDER[e.state.side] ? e.state.side : null; if (view === "mig") go("mig"); });

const VIEWS = {
  job() {
    const r = { top: 0, god: 1, andre: 2 }, n = { "stærkt": 0, godt: 1, "måske": 2, svagt: 3 };
    const jobs = data.jobs.filter((j) => wants(j) && !marks[j.id]?.skjult).sort((a, b) => tysk(b) - tysk(a) || (n[ai[a.id]?.match?.niveau] ?? 1.5) - (n[ai[b.id]?.match?.niveau] ?? 1.5) || r[a.level] - r[b.level] || (a.deadline || "9").localeCompare(b.deadline || "9"));
    const places = prefs.zips.map((z) => data.zips[z]).join(", ").replace(/, ([^,]*)$/, " og $1");
    const near = {}; for (const j of data.jobs) if (j.zip && !prefs.zips.includes(j.zip) && !marks[j.id]?.skjult) (near[j.zip] ||= []).push(j);
    for (const z in near) near[z].sort((a, b) => tysk(b) - tysk(a));
    const nz = Object.keys(near), nn = nz.reduce((s, z) => s + near[z].length, 0);
    const nearCard = nn ? `<div class="card glass led"><h2>${nn === 1 ? "1 job" : nn + " job"} lige i nærheden</h2><p class="s">${esc(nz.map((z) => data.zips[z]).join(", "))}: ${esc(near[nz[0]][0].title)}${nn > 1 ? " m.fl." : ""}</p><button class="main" data-near="${nz.join(",")}">Vis og hold øje der også</button></div>` : "";
    const mgl = loaded ? punkter().filter((x) => !x[2] && !x[4] && x[0] !== "besked").length : 0;
    const opsCard = mgl ? `<button class="ops glass" data-go="mig"><span><b>Opsætning mangler ${mgl} ting</b><small>Se tjeklisten</small></span><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>` : "";
    return pushCard() + opsCard + nearCard + (jobs.map(card).join("") || (loaded ? `<div class="card glass"><h2>Ingen opslag lige nu</h2><p class="s">Jeg holder øje med ${esc(places)}. Skal vi bruge tiden på at skrive til en skole, du gerne vil arbejde på?</p><button class="main" data-do="uop">Skriv uopfordret</button></div>` : ""))
      + (aiOn() ? `<button class="dyb glass" data-do="deep" ${deepBusy ? "disabled" : ""}><b>${deepBusy ? "Dykker ned i hele nettet …" : "Dybdesøg nu"}</b><span>${deepBusy ? "Det tager op til et minut." : "Jeg søger på Google, skolernes egne sider og jobportaler, og tjekker hvert fund."}</span></button>` : "")
      + `<div class="row">${jobs.length ? `<button data-do="uop">Skriv uopfordret</button>` : ""}<button data-do="egen">Indsæt et job selv</button></div>`;
  },
  mine() {
    const all = [...new Set([...own.map((j) => j.id), ...Object.keys(marks)])].filter((id) => (marks[id]?.status || own.some((o) => o.id === id)) && !marks[id]?.skjult && jobById(id));
    const g = [["samtale", "Til samtale"], ["fik", "Fik jobbet"], ["gemt", "I gang"], ["sogt", "Søgt"]].map(([s, t]) => { const x = all.filter((id) => (marks[id]?.status || "gemt") === s); return x.length ? `<h3>${t}</h3>${x.map((id) => card(jobById(id))).join("")}` : ""; }).join("");
    return g || `<div class="card glass"><h2>Her samler vi dine ansøgninger</h2><p class="s">Gem et job, så husker jeg dig på fristen.</p><button class="main" data-go="job">Se job</button></div>`;
  },
  chat() {
    if (!aiOn()) return lockCard();
    const c = chat[mode];
    const sug = mode === "samtale" ? ["Start samtalen"] : ["Hvad gør en lærer-ansøgning god?", "Hvilket job skal jeg søge først?", "Hvad skal jeg spørge om til samtalen?"];
    return `<div class="row"><button class="valg" data-mode="hjaelp" aria-pressed="${mode === "hjaelp"}">Spørg om alt</button><button class="valg" data-mode="samtale" aria-pressed="${mode === "samtale"}">Øv jobsamtale</button></div>
    <div class="msgs">${c.length ? c.map((m) => `<div class="m ${m.role === "ai" ? "ai" : "du"}">${esc(m.text)}</div>`).join("") : `<div class="m ai">${mode === "samtale" ? `Jeg spiller skoleleder${samtaleJob ? ` for “${esc(samtaleJob.title)}”` : ""}. Svar, som du ville gøre det i virkeligheden. Du får ærlig feedback undervejs.` : `Hej${me.navn ? " " + esc(me.navn.split(" ")[0]) : ""}! Jeg kender dine job og din profil. Hvad skal vi have styr på?`}</div>`}<div id="tw"></div></div>
    ${c.length ? "" : `<div class="forslag" style="margin-bottom:12px">${sug.map((s) => `<button data-say="${esc(s)}">${esc(s)}</button>`).join("")}</div>`}
    <div class="skriv"><textarea id="inp" rows="1" placeholder="Skriv eller tal …" aria-label="Besked"></textarea>${"webkitSpeechRecognition" in window ? `<button id="mic" data-do="mic" aria-label="Tal" aria-pressed="false"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>` : ""}<button data-do="send" aria-label="Send"><svg viewBox="0 0 24 24"><path d="M12 20V5M6 11l6-6 6 6"/></svg></button></div>
    ${c.length ? `<button class="plain" data-do="nyChat">Start forfra</button>` : ""}`;
  },
  mig() {
    if (data.kodeSat && !kode) return lockCard() + migMenu();
    return side ? `<button class="tilbage" data-do="migTilbage"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Indstillinger</button>` + SIDER[side][1]() : tjekliste() + migMenu();
  },
};
const unlock = `<label class="f">Kode<input id="kode" type="password" autocomplete="current-password" style="margin-top:6px"></label><button class="main" data-do="kode">Lås op</button>`;
const lockCard = () => `<div class="card glass led"><h2>Væk Klokkens hjerne</h2>${!loaded || (data.kodeSat && !kode) ? `<p class="s">Skriv familiens kode, så kan jeg vurdere job, skrive udkast og øve samtaler med dig.</p>${unlock}` : `<p class="s">Sæt AI til, så kan jeg vurdere job, skrive udkast og øve samtaler med dig.</p><button class="main" data-do="opsaet">Sæt op nu</button>`}</div>`;
// Nøgler skrives her, sendes til serveren og vises aldrig igen
function setupCard() {
  if (!loaded || (data.kodeSat && !kode)) return "";
  const done = data.ai && data.mail;
  const ok = (x) => x ? `<span class="chip ny">Virker</span>` : "";
  return `<details class="card glass ${done ? "" : "led"}" id="opsaet" ${done && side !== "nogler" ? "" : "open"}><summary><h2>${done ? "Nøgler" : "Sæt Klokken op"}</h2></summary>
    ${data.kodeSat ? "" : `<label class="f">Vælg en kode<small>Mindst 6 tegn. I skal bruge den på begge telefoner.</small><input id="sKode" type="text" autocomplete="off" autocapitalize="off"></label>`}
    <label class="f">Gemini-nøgle ${ok(data.ai)}<small>Til AI og dybdesøgning. Hent den på <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a></small><input id="sGem" type="password" autocomplete="off" placeholder="${data.ai ? "Sæt en ny ind for at skifte" : ""}"></label>
    <label class="f">Gmail ${ok(data.mail)}<small>Adressen, der sendes job fra. Kan vente.</small><input id="sUser" type="email" autocomplete="off"></label>
    <label class="f">App-adgangskode<small>16 bogstaver fra <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a>. Ikke din normale kode.</small><input id="sPass" type="password" autocomplete="off"></label>
    <button class="main" data-do="gemSetup">Tjek og gem</button></details>`;
}
async function gemSetup() {
  const b = document.querySelector('[data-do="gemSetup"]'), v = (x) => $(x)?.value.trim() || "", k = data.kodeSat ? kode : v("#sKode");
  if (!data.kodeSat && k.length < 6) return toast("Vælg en kode på mindst 6 tegn");
  if (data.kodeSat && !v("#sGem") && !v("#sUser") && !v("#sPass")) return toast("Sæt en nøgle ind først");
  b.disabled = true; b.textContent = "Tjekker …";
  try { const r = await call("/api/setup", { kode: k, gemini: v("#sGem"), gmail: v("#sUser"), gmailKode: v("#sPass") }); kode = k; save("kode", k); Object.assign(data, r); ringBell(); document.activeElement?.blur?.(); gemt = true; render(); gemt = false; toast("Gemt! Der kan gå et minut, før det virker."); }
  catch (e) { toast(e.message); b.disabled = false; b.textContent = "Tjek og gem"; }
}
function mailCard() {
  if (!data.mail) return `<div class="card glass"><h2>Job på mail</h2><p class="s">Først skal der en Gmail ind, som jobbene kan sendes fra.</p><button class="main" data-side="nogler">Sæt Gmail ind</button></div>`;
  if (!kode) return `<div class="card glass"><h2>Job på mail</h2><p class="s">Skriv familiens kode under Indstillinger, så kan du få job på mail.</p></div>`;
  return `<div class="card glass"><h2>Job på mail</h2><p class="s">${mail.on ? `Jeg skriver til ${esc(mail.to)}.` : "Jeg sender dig jobbene, så de også ligger i indbakken."}</p>
    <label class="f">Din mail<input id="mailto" type="email" inputmode="email" autocomplete="email" value="${esc(mail.to || me.email)}" style="margin-top:6px"></label>
    <div class="grid">${[["straks", "Med det samme"], ["daglig", "Samlet hver morgen"]].map(([k, t]) => `<button class="valg" data-mm="${k}" aria-pressed="${mail.mode === k}">${t}</button>`).join("")}</div>
    <button class="main" data-do="mailOn">${mail.on ? "Gem og send listen igen" : "Send mig job på mail"}</button>${mail.on ? `<button class="plain" style="width:100%;margin-top:6px" data-do="mailOff">Stop mails</button>` : ""}</div>`;
}
let deepBusy = false, gemt = false;
async function deep() {
  if (deepBusy) return; deepBusy = true; document.body.classList.add("busy"); $("#bell").classList.add("busy"); $("#status").textContent = "Dykker ned i hele nettet …"; render();
  try { const r = await call("/api/deep", { kode }); await refresh(); toast(r.nye ? `Jeg fandt ${r.nye} ${r.nye === 1 ? "nyt job" : "nye job"}!` : "Hele nettet er gennemsøgt. Ingen nye denne gang."); } catch (e) { toast(e.message); }
  deepBusy = false; document.body.classList.remove("busy"); $("#bell").classList.remove("busy"); render(); autopilot();
}
async function mailOn() {
  const to = $("#mailto").value.trim(), b = document.querySelector('[data-do="mailOn"]'); if (!to) return toast("Skriv din mail");
  b.disabled = true; b.textContent = "Sender …";
  try { await call("/api/mail", { kode, to, prefs, mode: mail.mode }); mail = { ...mail, to, on: true }; save("mail", mail); toast("Sendt! Tjek indbakken, og kig i spam første gang."); } catch (e) { toast(e.message); }
  render();
}
function render() {
  const keep = document.activeElement?.matches?.("[data-me],#inp,#kode,#sKode,#sGem,#sUser,#sPass") && $("#view").contains(document.activeElement);
  if (!keep) {
    const ud = Object.fromEntries(["sKode", "sGem", "sUser", "sPass", "mailto"].map((i) => [i, $("#" + i)?.value]).filter(([, v]) => v)), aaben = $("#opsaet")?.open;
    $("#view").innerHTML = VIEWS[view]();
    for (const i in ud) if ($("#" + i) && !gemt) $("#" + i).value = ud[i];
    if (aaben && $("#opsaet") && !gemt) $("#opsaet").open = true;
  }
  document.querySelectorAll("#nav button").forEach((b) => b.dataset.go === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  if (loaded && !$("#bell").classList.contains("busy")) { const n = data.jobs.filter((j) => wants(j) && !marks[j.id]?.skjult).length; $("#status").textContent = !data.lastRun ? "Gør mig klar til første tjek" : `${n ? (n === 1 ? "1 job til dig" : n + " job til dig") : "Holder øje"} · tjekket ${ago(data.lastRun)}`; }
}
function go(v) { view = v; document.activeElement?.blur?.(); render(); scrollTo(0, 0); }

/* ---------- Job-ark ---------- */
function openJob(id, start) {
  const j = jobById(id); if (!j) return toast("Jobbet findes ikke længere");
  cur = id; drawSheet(); if (!$("#sheet").open) $("#sheet").showModal();
  if (aiOn() && !ai[id]?.match && !j.uop) doMatch(id);
  if (start && aiOn()) { setMark(id, { skriv: "ai", status: marks[id]?.status || "gemt" }); drawSheet(); if (!ai[id]?.draft) doDraft(); }
}
const busy = {};
function drawSheet() {
  const j = jobById(cur); if (!j) return;
  const m = marks[cur] || {}, a = ai[cur] || {}, b = busy[cur] || {}, keepTop = $("#sheet .sheet")?.scrollTop || 0;
  const way = m.skriv, st = m.status;
  $("#sheet").innerHTML = `<div class="sheet"><button class="luk" data-do="luk" aria-label="Luk">✕</button>
    <h2>${esc(j.title)}</h2><p class="s" style="margin-top:6px">${esc(where(j))}<br>${frist(j)}${tjek(j)}</p>
    <div class="row">${/^https?:/.test(j.url || "") ? `<a class="btn" href="${esc(j.url)}" target="_blank" rel="noopener">Se opslaget</a>` : ""}<button data-st="${st === "gemt" ? "" : "gemt"}" aria-pressed="${!!st}" class="valg" style="font-size:16px">${st ? "Gemt ♥" : "Gem"}</button></div>
    ${!aiOn() ? `<div style="margin-top:14px">${lockCard()}</div>` : `
    ${j.uop ? "" : `<div class="box">${b.match ? thinking("Læser opslaget og din profil") : a.match ? `<div class="chips"><span class="chip niv">${esc(a.match.niveau)} match</span></div><p>${esc(a.match.kort)}</p><h3>Taler for</h3>${list(a.match.plus)}${a.match.minus?.length ? `<h3>Vær klar på</h3>${list(a.match.minus)}` : ""}<h3>Byg ansøgningen på</h3><p>${esc(a.match.vinkel)}</p><button class="plain" data-do="match" style="padding:0;margin-top:6px">Vurdér igen</button>` : `<p class="s">Skal jeg vurdere, om jobbet passer til dig?</p><button data-do="match" style="margin-top:10px">Vurdér jobbet</button>`}</div>`}
    <h3 style="font-size:20px;margin-top:24px">Hvem skriver?</h3>${a.match?.skriv_grund ? `<p class="s">${esc(a.match.skriv_grund)}</p>` : ""}
    <div class="veje"><button data-way="selv" aria-pressed="${way === "selv"}"><b>Drømmejob: jeg skriver selv</b><span>Klokken coacher, stiller spørgsmål og giver ærlig feedback.</span></button><button data-way="ai" aria-pressed="${way === "ai"}"><b>Klokken laver et udkast</b><span>Du retter til og sender selv.</span></button></div>
    ${way === "selv" ? `<div class="box">${b.coach ? thinking("Finder de gode spørgsmål") : a.coach ? `<h3 style="margin-top:0">Svar på dem for dig selv</h3>${list(a.coach.sporgsmaal)}<h3>Sådan kan den bygges</h3>${list(a.coach.disposition)}<h3>Det skal du svare på</h3>${list(a.coach.ord)}<h3>Undgå</h3><p>${esc(a.coach.undgaa)}</p>` : `<button data-do="coach" style="width:100%">Hjælp mig i gang</button>`}</div>` : ""}
    ${way === "ai" ? `<h3>Tone</h3><div class="grid" style="margin-top:0">${[["varm", "Varm"], ["faglig", "Faglig"], ["kort", "Kort"], ["modig", "Modig"]].map(([k, t]) => `<button class="valg" data-tone="${k}" aria-pressed="${(a.tone || "varm") === k}">${t}</button>`).join("")}</div>${b.draft ? thinking("Skriver – det tager lidt tid") : `<button class="main" data-do="draft" style="margin-top:14px">${a.draft ? "Skriv et nyt udkast" : "Skriv udkast"}</button>`}` : ""}
    ${way && (way === "selv" || a.draft) ? `<textarea id="draft" aria-label="Din ansøgning" placeholder="Skriv din ansøgning her. Den gemmes af sig selv.">${esc(a.draft || "")}</textarea>
      ${way === "ai" ? `<p class="hint">Læs den igennem, og udfyld det, der står i [klammer].</p><div class="skriv" style="margin-top:10px"><textarea id="wish" rows="1" placeholder="Fx: mere om tysk, kortere slutning" aria-label="Hvad skal rettes?"></textarea><button data-do="ret" style="width:72px">Ret</button></div>` : ""}
      <button class="main" data-do="pdf" style="margin-top:12px">Lav flot PDF med billede</button>
      <div class="row"><button data-do="kopi">Kopiér</button>${navigator.share ? `<button data-do="del">Del</button>` : ""}<button data-do="feedback">Feedback</button></div>
      ${b.feedback ? thinking("Læser som en skoleleder") : a.feedback ? `<div class="box"><h3 style="margin-top:0">Skolelederens indtryk</h3><p>${esc(a.feedback.indtryk)}</p><h3>Det virker</h3>${list(a.feedback.godt)}<h3>Ret det her</h3>${list(a.feedback.ret)}${a.feedback.stavefejl?.length ? `<h3>Stavefejl</h3>${list(a.feedback.stavefejl)}` : ""}</div>` : ""}` : ""}
    <button style="width:100%;margin-top:18px" data-do="oev">Øv samtalen til jobbet</button>`}
    <h3>Hvor langt er du?</h3><div class="grid" style="margin-top:0">${Object.entries(STATUS).map(([k, t]) => `<button class="valg" data-st="${st === k ? "" : k}" aria-pressed="${st === k}">${t}</button>`).join("")}</div>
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
const doMatch = (id) => think(id, "match", async () => ({ match: (await ask("match", { job: slim(jobById(id)) })).result }));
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
  for (const j of data.jobs.filter((x) => wants(x) && !marks[x.id]?.skjult && !ai[x.id]?.match).slice(0, 4)) { $("#status").textContent = "Læser nye opslag for dig …"; await doMatch(j.id); }
  render();
}

/* ---------- Små ark ---------- */
function smallSheet(html) { cur = null; $("#sheet").innerHTML = `<div class="sheet"><button class="luk" data-do="luk" aria-label="Luk">✕</button>${html}</div>`; if (!$("#sheet").open) $("#sheet").showModal(); }
const uopSheet = () => smallSheet(`<h2>Skriv uopfordret</h2><p class="s" style="margin-top:6px">Vælg en skole, så laver vi en kort, personlig henvendelse til skolelederen.</p><div class="grid" style="grid-template-columns:1fr">${SKOLER.map((s) => `<button class="valg" data-skole="${esc(s)}">${esc(s)}</button>`).join("")}</div><label class="f">En anden skole<input id="skole" style="margin-top:6px"></label><button class="main" style="margin-top:14px" data-do="skole">Gå i gang</button>`);
const egenSheet = () => smallSheet(`<h2>Indsæt et job</h2><p class="s" style="margin-top:6px">Har du set et job på Jobindex, Facebook eller et andet sted? Kopiér teksten herind, så hjælper jeg med resten.</p><label class="f">Titel<input id="eT" style="margin-top:6px"></label><label class="f">Skole<input id="eS" style="margin-top:6px"></label><label class="f">Frist<input id="eF" type="date" style="margin-top:6px"></label><label class="f">Opslagets tekst<textarea id="eX" style="margin-top:6px;min-height:180px"></textarea></label><button class="main" style="margin-top:14px" data-do="gemEgen">Gem jobbet</button>`);
function addOwn(j) { const have = own.find((o) => o.uop && j.uop && o.employer === j.employer); if (!have) { own.unshift(j); save("own", own); } const id = (have || j).id; setMark(id, { skjult: false, status: marks[id]?.status || "gemt" }); render(); openJob(id); }
const addSkole = (s) => s?.trim() ? addOwn({ id: "uop-" + Date.now(), title: `Uopfordret til ${s.trim()}`, employer: s.trim(), uop: true, firstSeen: new Date().toISOString() }) : toast("Skriv navnet på skolen");

/* ---------- Chat ---------- */
async function say(t) {
  t = (t || "").trim(); if (!t) return;
  const c = chat[mode], md = mode; c.push({ role: "du", text: t });
  if ($("#inp")) $("#inp").value = ""; document.activeElement?.blur?.(); render();
  $("#tw").innerHTML = thinking(""); $("#tw").scrollIntoView({ block: "center" });
  try {
    const r = await ask("chat", { mode: md, messages: c, job: md === "samtale" && samtaleJob ? slim(samtaleJob) : undefined, list: data.jobs.filter(wants).map((j) => `${j.title}, ${where(j)}, frist ${j.deadline || "ukendt"}`) });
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
const pdfData = () => { const j = jobById(designId); return { ...design, foto, me, job: j, text: ai[designId]?.draft || "" }; };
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
    await subscribe(); ringBell(); toast("Klokken er slået til 🔔");
  } catch (e) { toast(e.message); }
  render();
}
async function subscribe() {
  const reg = await navigator.serviceWorker.ready, { publicKey } = await call("/api/push/key");
  const b = publicKey.replace(/-/g, "+").replace(/_/g, "/"), key = Uint8Array.from(atob(b + "=".repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const r = await call("/api/push/subscribe", { subscription: s.toJSON(), prefs, follow: follow() }); sub = s; if (r.warning) toast(r.warning);
}
async function pushOff() { try { await call("/api/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); sub = null; toast("Klokken er slået fra"); } catch (e) { toast(e.message); } render(); }
let syncT, mailT;
function sync() { if (mail.on && kode) { clearTimeout(mailT); mailT = setTimeout(() => call("/api/mail", { kode, to: mail.to, prefs, mode: mail.mode, quiet: true }).catch(() => {}), 1200); } if (!sub) return; clearTimeout(syncT); syncT = setTimeout(() => call("/api/push/subscribe", { subscription: sub.toJSON(), prefs, follow: follow() }).catch((e) => toast("Valget nåede ikke frem: " + e.message)), 900); }
const ringBell = () => { const b = $("#bell"); b.classList.remove("ring"); void b.getBoundingClientRect(); b.classList.add("ring"); };

async function refresh() {
  try { data = await call("/api/jobs"); loaded = true; render(); }
  catch { $("#status").textContent = navigator.onLine ? "Kunne ikke hente job. Prøv igen." : "Ingen internet"; if (!loaded) render(); }
}
async function check() {
  const b = $("#bell"); if (b.classList.contains("busy")) return;
  b.classList.add("busy"); document.body.classList.add("busy"); $("#status").textContent = "Leder efter job …";
  try { const r = await call("/api/check", {}); await refresh(); toast(r.fresh ? "Jeg har lige tjekket" : "Færdig med at lede"); } catch (e) { toast(e.message); }
  b.classList.remove("busy"); document.body.classList.remove("busy"); render(); autopilot();
}
function openHash(h) { const m = (h || "").match(/^#(job|skriv)=(.+)$/); if (!m) return; history.replaceState(null, "", "./"); openJob(decodeURIComponent(m[2]), m[1] === "skriv"); }

/* ---------- Tryk ---------- */
const DO = {
  gemSetup, opsaet: () => { $("#sheet").close(); goSide("nogler"); }, migTilbage: () => history.state?.side ? history.back() : (side = null, go("mig")),
  proeve: async () => { try { await call("/api/push/test", { endpoint: sub.endpoint }); toast("Sendt! Kig øverst på skærmen."); } catch (e) { toast(e.message); } }, deep, mailOn, pdf: () => { if (!(ai[cur]?.draft || "").trim()) return toast("Skriv ansøgningen først"); designId = cur; drawDesign(true); }, tilbage: () => { cur = designId; drawSheet(); $("#sheet .sheet").scrollTop = 0; }, hent: () => outPdf(false), delPdf: () => outPdf(true),
  fotoVaek: () => { foto = ""; save("foto", ""); render(); },
  mailOff: async () => { try { await call("/api/mail/stop", { kode, to: mail.to }); mail.on = false; save("mail", mail); toast("Du får ikke flere mails"); } catch (e) { toast(e.message); } render(); },
  pushOn, pushOff, uop: uopSheet, egen: egenSheet, mic, send: () => say($("#inp").value), luk: () => $("#sheet").close(), coach: doCoach, feedback: doFeedback,
  match: () => doMatch(cur), draft: () => doDraft(), skole: () => addSkole($("#skole").value),
  ret: () => { const w = $("#wish").value.trim(); w ? doDraft(w) : toast("Skriv, hvad der skal ændres"); },
  install: async () => { installEvt.prompt(); const r = await installEvt.userChoice; if (r.outcome === "accepted") { installEvt = null; toast("Åbn Skoleklokken fra hjemmeskærmen, og tillad notifikationer der"); } render(); },
  kode: async () => { const el = [...document.querySelectorAll("#kode")].at(-1), k = el.value.trim(); if (!k) return; kode = k; try { await ask("ping"); save("kode", kode); el.blur(); toast("Klokken er vågen ✨"); ringBell(); if (cur && $("#sheet").open) drawSheet(); render(); autopilot(); } catch (e) { kode = ""; toast(e.message); } },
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
  if (d.side) return goSide(d.side);
  if (d.go) { if (side) { side = null; if (history.state?.side) history.replaceState(null, ""); } return go(d.go); }
  if (d.job) return openJob(d.job);
  if (d.skole) return addSkole(d.skole);
  if (d.say) return say(d.say);
  if (d.mode) { mode = d.mode; return render(); }
  if (d.mm) { mail.mode = d.mm; save("mail", mail); if (mail.on) { sync(); toast("Gemt"); } return render(); }
  if (d.tpl || d.color) { Object.assign(design, d.tpl ? { tpl: d.tpl } : { color: d.color }); save("design", design); return drawDesign(); }
  if (d.near) { prefs.zips = [...new Set([...prefs.zips, ...d.near.split(",")])]; save("prefs", prefs); sync(); render(); return autopilot(); }
  if (d.ledv) { document.documentElement.dataset.led = d.ledv; save("led", d.ledv); return render(); }
  if (d.zip) { const h = prefs.zips.includes(d.zip); if (h && prefs.zips.length === 1) return toast("Vælg mindst ét sted"); prefs.zips = h ? prefs.zips.filter((x) => x !== d.zip) : [...prefs.zips, d.zip]; save("prefs", prefs); sync(); return render(); }
  if (d.st !== undefined) { setMark(cur, { status: d.st }); if (d.st === "fik") { ringBell(); toast("TILLYKKE! 🎉"); } drawSheet(); return render(); }
  if (d.tone) { setAi(cur, { tone: d.tone }); return drawSheet(); }
  if (d.way) { setMark(cur, { skriv: d.way, status: marks[cur]?.status || "gemt" }); drawSheet(); if (d.way === "selv" && !ai[cur]?.coach) doCoach(); return render(); }
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.me) { me[t.dataset.me] = t.value; save("me", me); }
  if (t.id === "draft") setAi(cur, { draft: t.value });
});
document.addEventListener("change", (e) => { if (e.target.id === "cvmed") { design.cv = e.target.checked; save("design", design); drawDesign(); } if (/^foto/.test(e.target.id) && e.target.files[0]) readFoto(e.target.files[0]); if (e.target.id === "cv" && e.target.files[0]) readCv(e.target.files[0]); });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "kode") DO.kode(); });
$("#sheet").addEventListener("close", () => { cur = null; designId = null; render(); });
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; render(); });
addEventListener("appinstalled", () => { installEvt = null; render(); });
document.addEventListener("visibilitychange", async () => { if (!document.hidden) { await refresh(); autopilot(); } });

(async () => {
  render();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", async (e) => { if (e.data?.open) { await refresh(); openHash(e.data.open); } });
    navigator.serviceWorker.register("sw.js").then((r) => r.pushManager?.getSubscription()).then((s) => { sub = s || null; render(); }).catch(() => {});
  }
  // Giver hun lov i telefonens indstillinger, slår klokken sig selv til
  navigator.permissions?.query({ name: "notifications" }).then((p) => { p.onchange = async () => { if (p.state === "granted" && !sub) { try { await subscribe(); ringBell(); toast("Klokken er slået til 🔔"); } catch (e) { toast(e.message); } } render(); }; }).catch(() => {});
  await refresh(); save("visit", new Date().toISOString());
  const h = location.hash; openHash(h); if (!h) autopilot();
})();
