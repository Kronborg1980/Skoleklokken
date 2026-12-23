// Møder, opfølgning, CV-tjek og ugerapport. Alt er personens egne oplysninger fra appen.
import { dagDK, mandag } from "./krav.mjs";
const plus = (dag, n) => new Date(Date.parse(dag + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const erDag = (x) => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x);
const tekst = (x, n) => String(x || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
export const HVEM = { akasse: "a-kassen", jobcenter: "jobcentret", samtale: "jobsamtale", andet: "møde" };
const hvemTxt = (m) => m.hvem === "samtale" ? `Jobsamtale${m.note ? " · " + m.note : ""}` : `Møde med ${HVEM[m.hvem]}${m.note ? " · " + m.note : ""}`;

export function cleanHj(h) {
  if (!h || typeof h !== "object") return null;
  const moder = (Array.isArray(h.moder) ? h.moder : []).filter((m) => m && erDag(m.dato)).map((m) => ({ dato: m.dato, tid: /^\d\d:\d\d$/.test(m.tid) ? m.tid : "", hvem: HVEM[m.hvem] ? m.hvem : "andet", note: tekst(m.note, 80) })).slice(0, 20);
  const folg = (Array.isArray(h.folg) ? h.folg : []).filter((f) => f && erDag(f.dato) && f.id).map((f) => ({ id: tekst(f.id, 200), titel: tekst(f.titel, 120), dato: f.dato })).slice(0, 30);
  const frister = (Array.isArray(h.frister) ? h.frister : []).filter(erDag).slice(0, 30);
  return { moder, folg, frister, cv: erDag(h.cv) ? h.cv : "", rap: h.rap !== false, op: h.op !== false };
}

// Én besked ad gangen, vigtigste først. Hver besked sendes kun én gang.
export function hjBesked(h, k, sendt = [], now, time) {
  if (!h) return null;
  const dag = dagDK(now), imorgen = plus(dag, 1), har = (id) => sendt.includes(id), uge = mandag(dag), ud = (new Date(dag + "T12:00:00Z").getUTCDay() + 6) % 7;
  for (const m of h.moder) {
    const t = m.tid ? +m.tid.slice(0, 2) : 9, id = "m-" + m.dato + m.tid + m.hvem;
    if (m.dato === dag && time >= 7 && time < t && !har(id + "d")) return { id: id + "d", title: `I dag${m.tid ? " kl. " + m.tid.replace(":", ".") : ""}: ${hvemTxt(m)}`, body: m.hvem === "samtale" ? "Du kan øve samtalen i appen først." : "Hav din joblog og dit CV klar.", tag: "mode", url: "./" };
    if (m.dato === imorgen && time >= 17 && time < 21 && !har(id + "f")) return { id: id + "f", title: `I morgen${m.tid ? " kl. " + m.tid.replace(":", ".") : ""}: ${hvemTxt(m)}`, body: m.hvem === "samtale" ? "Vil du øve samtalen i appen i aften?" : "Tjek, at jobloggen er opdateret.", tag: "mode", url: "./" };
  }
  if (time < 10 || time >= 20) return null;
  if (h.op) for (const f of h.folg) {
    const id = "f-" + f.id.slice(0, 60);
    if (dag >= plus(f.dato, 7) && dag <= plus(f.dato, 14) && !har(id)) return { id, title: "Tid til at følge op", body: `Ring eller skriv om “${f.titel || "jobbet"}”. Det viser, at du stadig er interesseret.`, tag: "folg", url: `./#job=${encodeURIComponent(f.id)}` };
  }
  if (h.rap && ud === 6 && time >= 17) {
    const id = "rap-" + uge;
    if (!har(id)) {
      const sogt = (k?.datoer?.length ? k.datoer : h.folg.map((f) => f.dato)).filter((d) => d >= uge && d <= dag).length;
      const frist = h.frister.filter((d) => d > dag && d <= plus(dag, 7)).length;
      return { id, title: "Ugens jobsøgning", body: `Søgt ${sogt}${k?.pr === "uge" ? " af " + k.n : ""} job i denne uge.${frist ? ` ${frist} ${frist === 1 ? "gemt job har" : "gemte job har"} frist i næste uge.` : ""}${k?.ulog ? ` ${k.ulog} mangler i jobloggen.` : ""}`, tag: "rap", url: "./" };
    }
  }
  if (ud === 0) {
    const id = "cv-" + dag.slice(0, 7);
    if ((!h.cv || h.cv < plus(dag, -30)) && !har(id)) return { id, title: "Tjek dit CV på Jobnet", body: h.cv ? "Det er over en måned siden, du sidst opdaterede det." : "Dit CV på Jobnet skal være opdateret. Tryk, når du har tjekket det.", tag: "cv", url: "./#moder" };
  }
  return null;
}
