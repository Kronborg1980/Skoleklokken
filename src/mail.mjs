// Job på mail via Gmail (SMTP med app-adgangskode).
import { ZIPS, wants, cleanPrefs, mine, hoved } from "./match.mjs";
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (s) => { const u = enc.encode(s); let o = ""; for (let i = 0; i < u.length; i += 3000) o += String.fromCharCode(...u.subarray(i, i + 3000)); return btoa(o); };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const mailReady = (env) => !!(env.GMAIL_USER && env.GMAIL_KODE && (env.APP_KODE || env.KODE_HASH));
export const validMail = (s) => typeof s === "string" && s.length < 200 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(s);

export function buildMime({ from, to, subject, html, text }) {
  const words = []; let w = "";
  for (const ch of subject.replace(/[\r\n]+/g, " ")) { if (enc.encode(w + ch).length > 42) { words.push(w); w = ""; } w += ch; }
  words.push(w);
  const fold = (s) => b64(s).replace(/.{76}/g, "$&\r\n"), B = "klokke" + crypto.randomUUID();
  const part = (type, body) => `--${B}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${fold(body)}\r\n`;
  return [`From: Skoleklokken <${from}>`, `To: <${to}>`, `Subject: ${words.map((x) => `=?UTF-8?B?${b64(x)}?=`).join("\r\n ")}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${crypto.randomUUID()}@skoleklokken>`, "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${B}"`, "", part("text/plain", text) + part("text/html", html) + `--${B}--`, ""].join("\r\n");
}

// socket: {readable, writable} som fra cloudflare:sockets
export async function smtpSend(socket, { user, pass, ...msg }) {
  const rd = socket.readable.getReader(), wr = socket.writable.getWriter(); let buf = "";
  const timer = setTimeout(() => { rd.cancel().catch(() => {}); }, 25000);
  const reply = async (want) => {
    for (;;) {
      const m = buf.match(/^(?:\d{3}-[^\n]*\n)*(\d{3}) [^\n]*\n/);
      if (m) { buf = buf.slice(m[0].length); if (!want.includes(m[1])) throw Error(m[1] === "535" ? "Gmail afviste koden. Lav en ny app-adgangskode, og sæt den ind under Mig." : `Mailserveren svarede ${m[1]}`); return; }
      const { value, done } = await rd.read(); if (done) throw Error("Mailserveren svarede ikke"); buf += dec.decode(value, { stream: true });
    }
  };
  const cmd = async (s, ...want) => { await wr.write(enc.encode(s + "\r\n")); await reply(want); };
  try {
    await reply(["220"]); await cmd("EHLO skoleklokken", "250");
    await cmd("AUTH PLAIN " + b64(`\0${user}\0${pass}`), "235");
    if (!msg.to) return void await wr.write(enc.encode("QUIT\r\n")).catch(() => {}); // kun test af login
    await cmd(`MAIL FROM:<${user}>`, "250"); await cmd(`RCPT TO:<${msg.to}>`, "250", "251"); await cmd("DATA", "354");
    await cmd(buildMime({ from: user, ...msg }).replace(/\r\n\./g, "\r\n..") + "\r\n.", "250");
    await wr.write(enc.encode("QUIT\r\n")).catch(() => {});
  } finally { clearTimeout(timer); try { await socket.close?.(); } catch {} }
}

const fdate = (d) => d ? `${+d.slice(8)}/${+d.slice(5, 7)} ${d.slice(0, 4)}` : "";
export function jobMail(jobs_, { base, token, first, prefs = {} }) {
  const jobs = jobs_, L = prefs.mode === "bred" ? "job" : "lærerjob", n = jobs.length, stop = `${base}/api/mail/afmeld?t=${token}`;
  const subject = first ? (n ? `${n} ${L} lige nu` : "Skoleklokken er klar") : n === 1 ? `Nyt ${L}: ${jobs[0].title}`.slice(0, 120) : `${n} nye ${L}`;
  const intro = first ? (n ? "Her er de job, der er lige nu. Fra nu af skriver jeg, når der kommer nye." : "Der er ingen job til dig lige nu. Jeg skriver, så snart der kommer et.") : n === 1 ? "Der er kommet et job, som passer til dig." : "Der er kommet job, som passer til dig.";
  const card = (j) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;background:#ffffff;border-radius:18px;border-left:4px solid #5b8def"><tr><td style="padding:18px 20px">${mine(prefs, j).length ? `<p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#2f5fb8">${esc(mine(prefs, j).map((f) => hoved(prefs, j).includes(f) ? f : "gerne " + f.toLowerCase()).join(" · "))}</p>` : ""}<p style="margin:0;font-size:19px;line-height:1.3;font-weight:bold;color:#14163a">${esc(j.title)}</p><p style="margin:8px 0 14px;font-size:15px;line-height:1.5;color:#4a4f78">${esc([j.employer, ZIPS[j.zip]].filter(Boolean).join(", "))}${j.deadline ? `<br><b style="color:#14163a">Frist ${fdate(j.deadline)}</b>` : ""}${j.sure === false ? "<br>Fundet på nettet. Tjek selv, at det stadig er aktivt." : ""}</p><a href="${esc(/^https?:/.test(j.url) ? j.url : base)}" style="display:inline-block;background:#14163a;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:12px">Se opslaget</a> &nbsp; <a href="${base}/#job=${encodeURIComponent(j.id)}" style="color:#14163a;font-size:15px;font-weight:bold">Åbn i Skoleklokken</a></td></tr></table>`;
  const html = `<!DOCTYPE html><html lang="da"><body style="margin:0;background:#eef0f5;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="background:#11141d;border-radius:18px;padding:22px"><img src="${base}/icon-192.png?v=2" width="60" height="60" alt="" style="border-radius:14px;vertical-align:middle"><span style="color:#ffffff;font-size:24px;font-weight:bold;padding-left:14px;vertical-align:middle">Skoleklokken</span></td></tr><tr><td style="padding:20px 6px;font-size:17px;line-height:1.5;color:#14163a">${intro}</td></tr><tr><td>${jobs.map(card).join("")}</td></tr><tr><td style="padding:14px 6px;font-size:14px;color:#4a4f78"><a href="${stop}" style="color:#4a4f78">Stop mails</a></td></tr></table></td></tr></table></body></html>`;
  const text = `${intro}\n\n${jobs.map((j) => `${j.title}\n${[j.employer, ZIPS[j.zip]].filter(Boolean).join(", ")}${j.deadline ? `\nFrist ${fdate(j.deadline)}` : ""}\n${j.url}`).join("\n\n")}\n\nStop mails: ${stop}`;
  return { subject, html, text };
}

const key = async (to) => "mail:" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(to.toLowerCase())))].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
export async function saveMail(env, { to, prefs, mode, quiet, ejer }, jobs, send, base) {
  const k = await key(to), old = await env.KV.get(k, "json");
  if (!old && (quiet || (await env.KV.list({ prefix: "mail:" })).keys.length >= 30)) return quiet ? {} : { error: "Der kan højst tilmeldes 30 mailadresser" };
  const m = { notified: [], ...old, to, prefs: cleanPrefs(prefs), mode: mode === "daglig" ? "daglig" : "straks", token: old?.token || crypto.randomUUID(), base, ejer };
  if (!quiet) { const now = jobs.filter((j) => wants(m.prefs, j)).slice(0, 25); await send({ to, ...jobMail(now, { base, token: m.token, first: true, prefs: m.prefs }) }); m.notified = jobs.filter((j) => !j.bred).map((j) => j.id); m.since = new Date().toISOString(); }
  else if (JSON.stringify(old.prefs) !== JSON.stringify(m.prefs)) m.since = new Date().toISOString();
  await env.KV.put(k, JSON.stringify(m)); return {};
}
export const stopMail = async (env, to) => env.KV.delete(await key(to));
export async function stopByToken(env, t) {
  for (const { name } of (await env.KV.list({ prefix: "mail:" })).keys) if (t && (await env.KV.get(name, "json"))?.token === t) { await env.KV.delete(name); return true; }
  return false;
}
export async function mailRound(env, jobs, send, now, hour) {
  const alive = new Set(jobs.map((j) => j.id)), today = now.toISOString().slice(0, 10);
  for (const { name } of (await env.KV.list({ prefix: "mail:" })).keys) {
    const m = await env.KV.get(name, "json"); if (!m) continue;
    if (m.mode === "daglig" && (hour < 7 || m.day === today)) continue;
    const fresh = jobs.filter((j) => !m.notified.includes(j.id) && wants(m.prefs, j) && (!j.bred || j.firstSeen > (m.since || ""))).slice(0, 25);
    if (!fresh.length) continue;
    try { await send({ to: m.to, ...jobMail(fresh, { base: m.base, token: m.token, prefs: m.prefs }) }); await env.KV.put(name, JSON.stringify({ ...m, day: today, notified: [...m.notified, ...fresh.map((j) => j.id)].filter((i) => alive.has(i)) })); }
    catch (e) { console.error("mail", e); } // prøves igen ved næste tjek
  }
}
