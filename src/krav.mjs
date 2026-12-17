// "Mit krav": huskebeskeder til dem, der skal søge et bestemt antal job. Tallet er personens eget fra "Krav til jobsøgning".
const dk = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((p) => [p.type, p.value]));
export const dagDK = (d) => { const p = dk(d); return `${p.year}-${p.month}-${p.day}`; };
const plus = (dag, n) => new Date(Date.parse(dag + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const ugedag = (dag) => (new Date(dag + "T12:00:00Z").getUTCDay() + 6) % 7; // 0 = mandag
export const mandag = (dag) => plus(dag, -ugedag(dag));

export function cleanKrav(k) {
  if (!k || k.paa !== true) return null;
  const n = Math.min(40, Math.max(1, Math.round(+k.n) || 1)), dato = (x) => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x);
  return { n, pr: k.pr === "4uger" ? "4uger" : "uge", datoer: (Array.isArray(k.datoer) ? k.datoer : []).filter(dato).slice(-80), ulog: Math.min(99, Math.max(0, Math.round(+k.ulog) || 0)) };
}
// Torsdag: mangler der job? Søndag: er det skrevet i jobloggen? Hver besked højst én gang om ugen.
export function kravBesked(k, sendt, now, time) {
  if (!k || time < 10 || time >= 20) return null;
  const dag = dagDK(now), u = ugedag(dag), uge = mandag(dag), faa = (n) => `${n} job`;
  if (u === 3) {
    const fra = k.pr === "uge" ? uge : plus(plus(uge, 6), -27), antal = k.datoer.filter((d) => d >= fra && d <= dag).length, id = "to-" + uge;
    if (antal < k.n && !(sendt || []).includes(id)) return { id, title: `Du mangler ${faa(k.n - antal)} ${k.pr === "uge" ? "i denne uge" : "på 4 uger"}`, body: `Du har noteret ${antal} af ${k.n}. Skal vi finde et, der passer?`, tag: "krav", url: "./" };
  }
  if (u === 6 && k.ulog > 0) { const id = "so-" + uge; if (!(sendt || []).includes(id)) return { id, title: "Husk jobloggen 📋", body: `${faa(k.ulog)} er ikke skrevet i jobloggen endnu.`, tag: "krav", url: "./#krav" }; }
  return null;
}
