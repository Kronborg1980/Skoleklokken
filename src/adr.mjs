// Adresser og køreafstand via openrouteservice (HeiGIT, Heidelberg). Gratis nøgle: account.heigit.org
const base = (env) => env.ORS_BASE || "https://api.heigit.org";
export const adrKlar = (env) => !!env.ORS_KEY;
const TRAVLT = "Adressetjenesten svarer ikke lige nu. Prøv igen om lidt.";

// Jobnet skriver adressen nederst: "Adresse / Jens Thisevej, 26 / 9700 Brønderslev"
export function adresseI(text) {
  const m = String(text || "").match(/(?:^|\n)\s*Adresse\s*\n\s*([^\n]{3,80}?)\s*\n\s*(\d{4})\s+([^\n]{2,40})/);
  if (!m || /^\d{4}\s/.test(m[1])) return "";
  return `${m[1].replace(/,\s*(?=\d)/g, " ").replace(/\s+/g, " ").trim()}, ${m[2]} ${m[3].trim()}`;
}

async function hent(env, path, init = {}) {
  const r = await fetch(base(env) + path, { ...init, headers: { Authorization: env.ORS_KEY, Accept: "application/json", "User-Agent": "Skoleklokken/1.0 (privat jobagent)", ...(init.body ? { "Content-Type": "application/json" } : {}) }, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r?.ok) { console.error("adresse", r?.status); await r?.body?.cancel().catch(() => {}); throw Object.assign(Error(r?.status === 429 ? "Adressetjenesten er brugt nok for nu. Prøv igen senere." : TRAVLT), { status: r?.status }); }
  return r.json();
}

// Højst 4 forslag i Danmark. Position rundes til ca. 10 m.
export async function findAdresse(env, q) {
  const u = new URLSearchParams({ text: String(q).slice(0, 120), "boundary.country": "DK", "focus.point.lat": "57.4", "focus.point.lon": "10.05", layers: "address,street,venue", size: "6" });
  const d = await hent(env, "/pelias/v1/search?" + u), set = new Set();
  return (d.features || []).map((f) => {
    const p = f.properties || {}, c = f.geometry?.coordinates || [];
    const vej = p.street ? [p.street, p.housenumber].filter(Boolean).join(" ") : p.name;
    return { navn: [vej, [p.postalcode, p.locality || p.localadmin].filter(Boolean).join(" ")].filter(Boolean).join(", "), pos: [+(+c[1]).toFixed(4), +(+c[0]).toFixed(4)], hus: !!p.housenumber };
  }).filter((x) => x.navn && x.pos.every(Number.isFinite) && !set.has(x.navn) && set.add(x.navn)).slice(0, 4);
}

// Arbejdsstedets position. Bruges kun, når husnummeret faktisk er fundet i det rigtige område.
export async function stedPos(env, adr) {
  const x = (await findAdresse(env, adr)).find((a) => a.hus); if (!x) return null;
  const nr = adr.match(/\s(\d+)/)?.[1], vej = adr.split(/[\s,]/)[0].toLowerCase();
  return x.navn.toLowerCase().includes(vej) && (!nr || new RegExp(`\\s${nr}(?!\\d)`).test(x.navn)) && x.pos[0] > 56.8 && x.pos[0] < 57.9 ? x.pos : null;
}

const punkt = (p) => Array.isArray(p) && p.length === 2 && p[0] > 54 && p[0] < 58.5 && p[1] > 7.5 && p[1] < 15.8;
// Km og minutter i bil fra ét sted til mange. Vejnettet, ikke trafikken.
export async function koer(env, fra, til) {
  if (!punkt(fra) || !Array.isArray(til) || !til.length || til.length > 120 || !til.every(punkt)) return null;
  const d = await hent(env, "/openrouteservice/v2/matrix/driving-car", { method: "POST", body: JSON.stringify({ locations: [fra, ...til].map(([a, b]) => [b, a]), sources: [0], destinations: til.map((_, i) => i + 1), metrics: ["distance", "duration"] }) });
  return til.map((_, i) => { const m = d.distances?.[0]?.[i], s = d.durations?.[0]?.[i]; return m == null || s == null ? null : [Math.round(m / 100) / 10, Math.round(s / 60)]; });
}
