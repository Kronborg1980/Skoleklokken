// "Alle slags job": alle opslag i området, sorteret i brancher og efter om der kræves uddannelse.
export const BRANCHER = {
  "Rengøring": /rengør|vaskeri|stuepige|housekeep/i,
  "Butik": /butik|sælger|salgsassistent|salgsmedarbejder|kassemedarbejder|supermarked|circle k|rema 1000|netto|føtex|bilka|lidl|coop|superbrugsen/i,
  "Lager": /lager|pakker|pakkeri|terminal|logistik|truck/i,
  "Køkken og café": /køkken|café|cafe|tjener|opvask|restaurant|bager|kantine|(^|\W)kok(ke)?(\W|$)|pizza|grill/i,
  "Hotel og ferie": /hotel|stuepige|reception|camping|feriecent|sommerland|badeland/i,
  "Fabrik": /produktion|fabrik|operatør|slagte|industri|fiske|montage/i,
  "Omsorg": /omsorg|hjemmepleje|helhedspleje|pleje(hjem|center|medhjælp)|ældrecenter|sosu|handicap|hjælper|bosted|botilbud/i,
  "Børn": /medhjælper.*(børn|vugge|sfo)|pædagogmedhjælper|dagplejer|børnehave|vuggestue|børnehus|(^|\W)sfo(\W|$)/i,
  "Kørsel og bud": /chauffør|(^|\W)bud(\W|$)|omdeler|avisbud|taxa|flytte/i,
  "Kontor og service": /kontor|administrativ|sekretær|kundeservice|telefon|booking/i,
  "Ude og håndværk": /gartner|anlæg|tømrer|murer|beton|maler|montør|vicevært|pedel|ejendomsservice|håndværk|landbrug|landmand|stald|skov/i,
};
const KRAV = /sygeplejerske|(^|\W)(over|afdelings|special|tand|dyr)?læge(\W|$)|lærer(?!ig)|pædagog(?!medhjælp|isk medhjælp)|ingeniør|revisor|jurist|advokat|rådgiver|psykolog|terapeut|elektriker|svend|vvs|(^|\W)smed|mekaniker|tandplejer|bioanalytiker|radiograf|arkitekt|konsulent|leder|chef|sosu|social- og sundhed|lægesekretær|(^|\W)kok(\W|$)|frisør|specialist|controller|økonom|udvikler|programmør|farma|jordemoder|fysio|ergo|adjunkt|lektor|maskinmester|koordinator|bogholder/i;
const FRIT = /ufaglært|medhjælper|rengøringsassistent|rengøringsmedarbejder|stuepige|opvask|omdeler|avisbud|ungarbejder|fritidsjob|pakkemedarbejder|uden (uddannelse|erfaring)|(ingen|intet) (krav|erfaring)|kræver ikke (uddannelse|erfaring)/i;

export const brancher = (j) => Object.keys(BRANCHER).filter((b) => BRANCHER[b].test(`${j.title} ${j.employer || ""}`));
// nej = ingen uddannelse nødvendig · ja = kræver uddannelse · måske = vides ikke
export function krav(j) {
  if (FRIT.test(`${j.title} ${j.teaser || ""}`)) return "nej";
  return KRAV.test(j.title) ? "ja" : "måske";
}
const rens = (w) => String(w).toLowerCase().replace(/[<>"]/g, "").trim().slice(0, 30);
export const bredPrefs = (p) => ({ mode: "bred", br: (Array.isArray(p.br) ? p.br : []).filter((b) => BRANCHER[b]), ord: [...new Set((Array.isArray(p.ord) ? p.ord : []).map(rens).filter((w) => w.length > 1))].slice(0, 12), ufag: p.ufag !== false });
export function passer(p, j) {
  if (!p.zips.includes(j.zip) || (p.ufag && j.krav === "ja")) return false;
  if (!p.br.length && !p.ord.length) return true;
  const t = `${j.title} ${j.employer || ""} ${j.teaser || ""}`.toLowerCase();
  return j.br.some((b) => p.br.includes(b)) || p.ord.some((w) => t.includes(w));
}
export const nytBred = (f, iso) => ({ id: f.id, source: f.source, title: f.title, employer: f.employer, teaser: (f.teaser || "").slice(0, 160), url: f.url, zip: f.zip, deadline: f.deadline, tid: f.tid, readable: !!f.readable, sure: f.sure, bred: true, firstSeen: iso, lastSeen: iso, br: brancher(f), krav: krav(f) });
