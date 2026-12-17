import { bredPrefs, passer } from "./bred.mjs";
// Afgør om et opslag er et lærerjob, og hvilke fag der nævnes.
const L = "a-zæøåéü";
const NOT_TEACHER = new RegExp(`(køre|svømme|ride|danse|yoga|fitness)lærer|lærer(studerende|elev|ig)|(^|[^${L}])lærer\\s+(du|dig|vi|at|børn|børnene|eleverne|man)(?![${L}])`, "i");
const TEACHER = new RegExp(`(^|[^${L}])[${L}]*(lærer(e|en|ne|vikar[${L}]*|stilling[${L}]*|job|kolleg[${L}]*)?|underviser(e)?)(?![${L}])`, "i");
const SCHOOL = new RegExp(`skole(?!tandlæge)|ungdomscenter|10\\.? ?klasse|udskoling|mellemtrin|indskoling|(^|[^${L}])(fgu|vuc)(?![${L}])`, "i");
const OTHER_JOB = /pædagog(?!isk)|leder|sekretær|rengøring|pedel|servicemedarbejder|køkken|kantine|assistent|elev(?!er)|studiejob|psykolog|plejerske|rådgiver|konsulent|chauffør|bibliotekar|tandlæge|læge/i;
const TEACHING_TEXT = /læreruddann|uddannet (folkeskole)?lærer|linjefag|undervisningskompetence|lærerstilling|lærerkolleg|(ny|nye|en|to|tre|dygtig|engageret) lærere?(?![a-zæøå])/i;

const DANSK_NOT = "(?!\\s+(friskole|kørekort|industri|statsborger|pas|overenskomst|lovgivning|sprog))";
const S = (name, re) => ({ name, re: new RegExp(`(^|[^${L}])(${re})`, "i") });
export const SUBJECTS = [
  S("Tysk", "tysk(?!land)"),
  S("Dansk", `dansk(?=lærer|undervis|faget|fag(?![${L}]))|dansk(?![${L}])${DANSK_NOT}`),
  S("Engelsk", "engelsk"),
  S("Matematik", "matematik"), S("Fysik/kemi", "fysik|kemi(?![a-zæøå])"), S("Biologi", "biologi"),
  S("Natur/teknologi", "natur/|naturfag|natur og teknologi|natur-"), S("Geografi", "geografi"), S("Historie", "historie(?![a-zæøå])"),
  S("Samfundsfag", "samfundsfag"), S("Kristendom", "kristendom"), S("Idræt", "idræt"), S("Musik", "musik"),
  S("Billedkunst", "billedkunst"), S("Håndværk/design", "håndværk"), S("Madkundskab", "madkundskab"), S("Fransk", "fransk"),
];

export const isTeacherTitle = (t) => TEACHER.test(t) && !NOT_TEACHER.test(t);

// Værd at åbne og læse hele opslaget?
export function isCandidate(job) {
  if (isTeacherTitle(job.title) || job.teacher) return true;
  return SCHOOL.test(`${job.title} ${job.employer || ""}`) && !OTHER_JOB.test(job.title);
}

export function classify(job, text = "") {
  const all = `${job.title}\n${job.teaser || ""}\n${text}`;
  const teacher = !!job.teacher || isTeacherTitle(job.title) || (isCandidate(job) && TEACHING_TEXT.test(all));
  const found = SUBJECTS.filter((s) => s.re.test(all));
  return { teacher, fag: found.map((s) => s.name) };
}

export const ZIPS = { 9800: "Hjørring", 9850: "Hirtshals", 9760: "Vrå", 9870: "Sindal", 9881: "Bindslev", 9830: "Tårs", 9480: "Løkken", 9700: "Brønderslev", 9740: "Jerslev", 9750: "Østervrå", 9300: "Sæby", 9900: "Frederikshavn", 9310: "Vodskov", 9320: "Hjallerup", 9330: "Dronninglund", 9340: "Asaa", 9352: "Dybvad", 9382: "Tylstrup", 9440: "Aabybro", 9460: "Brovst", 9490: "Pandrup", 9492: "Blokhus", 9493: "Saltum", 9970: "Strandby", 9981: "Jerup", 9982: "Ålbæk", 9990: "Skagen", 9380: "Vestbjerg", 9381: "Sulsted", 9400: "Nørresundby", 9430: "Vadum" };
export function zipFromTown(town) {
  const t = String(town || "").trim().toLowerCase();
  return Object.keys(ZIPS).find((z) => t === ZIPS[z].toLowerCase() || t.startsWith(ZIPS[z].toLowerCase() + " ")) || null;
}

// Hvert job kender alle sine fag. Hvilke der er "dine", afgøres af den enkelte brugers valg – det første er vigtigst.
export const FAG = SUBJECTS.map((s) => s.name);
// hoved = det skolen søger, gerne = en fordel. Kendes kun, når AI'en har læst opslaget.
export const jobFag = (j) => j.hoved ? [...j.hoved, ...(j.gerne || [])] : j.fag || [...(j.mine || []), ...(j.other || [])];
export const mine = (prefs, j) => (prefs.fag || []).filter((f) => jobFag(j).includes(f));
export const hoved = (prefs, j) => mine(prefs, j).filter((f) => !j.hoved || j.hoved.includes(f));

export function cleanPrefs(p = {}) {
  const bred = p.mode === "bred" ? bredPrefs(p) : {};
  const zips = Array.isArray(p.zips) ? p.zips.map(String).filter((z) => ZIPS[z]) : [];
  return { zips: zips.length ? [...new Set(zips)] : ["9800"], fag: Array.isArray(p.fag) ? [...new Set(p.fag.filter((f) => FAG.includes(f)))] : ["Tysk", "Dansk", "Engelsk"], ...bred };
}
export function wants(prefs, job) {
  if (prefs.mode === "bred") return !!job.bred && passer(prefs, job);
  if (job.bred) return false;
  return prefs.zips.includes(job.zip || "9800"); // alle fag er med
}

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
// "11. feb." · "17. januar 2027" · "31-12-2026" → "2027-02-11". Uden årstal vælges nærmeste dato i den ønskede retning.
export function parseDate(s, now = new Date(), dir = "future") {
  const t = String(s || "").toLowerCase();
  let m = t.match(/(\d{1,2})[-./](\d{1,2})[-./](\d{4})/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = t.match(/(\d{1,2})\.?\s+(jan|feb|mar|apr|maj|jun|jul|aug|sep|okt|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?/);
  if (!m) return null;
  const mo = MONTHS.indexOf(m[2]) + 1;
  if (m[3]) return iso(+m[3], mo, +m[1]);
  const today = now.toISOString().slice(0, 10);
  const y = now.getUTCFullYear();
  const d = iso(y, mo, +m[1]);
  if (dir === "future" && daysBetween(d, today) > 60) return iso(y + 1, mo, +m[1]);
  if (dir === "past" && daysBetween(today, d) > 2) return iso(y - 1, mo, +m[1]);
  return d;
}
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const normTitle = (t) => String(t).toLowerCase().replace(/[^a-z0-9æøå]+/g, " ").trim().slice(0, 110);
