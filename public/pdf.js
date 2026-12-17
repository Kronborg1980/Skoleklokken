"use strict";
// Ansøgning og CV som PDF. Siden beregnes én gang som en liste af streger, tekst og billeder,
// og tegnes både som forhåndsvisning (SVG) og som rigtig PDF – så det hun ser, er det hun får.
const KlokkePdf = (() => {
  let lib;
  const jsPDF = () => (lib ||= new Promise((ok, no) => { const s = document.createElement("script"); s.src = "jspdf.js"; s.onload = () => ok(window.jspdf.jsPDF); s.onerror = () => { lib = null; no(Error("jspdf")); }; document.head.append(s); }));
  const PT = 0.352778;
  const clean = (t) => String(t || "").replace(/\r/g, "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[^\n\u0020-\u007e\u00a1-\u00ff–—‘’“”„•…€]/g, "");
  async function round(src, bg, ring) { // rundt billede på farvet bund
    const i = new Image(); i.src = src; await i.decode();
    const c = document.createElement("canvas"); c.width = c.height = 600; const x = c.getContext("2d");
    x.fillStyle = bg; x.fillRect(0, 0, 600, 600); x.fillStyle = ring; x.beginPath(); x.arc(300, 300, 298, 0, 7); x.fill();
    x.beginPath(); x.arc(300, 300, 280, 0, 7); x.clip(); x.drawImage(i, 20, 20, 560, 560); return c.toDataURL("image/jpeg", 0.92);
  }
  const mix = (hex, k) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + 255 * k).toString(16).padStart(2, "0")).join("");

  function split(text, me) {
    const l = clean(text).trim().split("\n"), head = l[0].trim().length < 90 && !/^(kære|hej|til )/i.test(l[0]) && l.length > 2 && !l[1].trim() ? l.shift().trim() : "";
    return { head, body: l.join("\n").trim() };
  }
  async function build(d) {
    const J = await jsPDF(), doc = new J({ unit: "mm", format: "a4" }), me = Object.fromEntries(Object.entries(d.me).map(([k, v]) => [k, clean(v)]));
    const tavle = d.tpl === "tavle", col = tavle ? "#23463c" : d.color, ink = "#22252e", pages = []; let pg;
    const W = (t, size, b) => { doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(size); return doc.getTextWidth(t); };
    const wrap = (t, size, w, b) => { doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(size); return doc.splitTextToSize(t, w); };
    const text = (t, x, y, size, o = {}) => { if (t) pg.push({ k: "t", t, x: o.right ? x - W(t, size, o.b) : o.mid ? x - W(t, size, o.b) / 2 : x, y, size, b: !!o.b, c: o.c || ink, w: W(t, size, o.b) }); };
    const rect = (x, y, w, h, c) => pg.push({ k: "r", x, y, w, h, c });
    const img = async (x, y, s, bg, ring) => { if (d.foto) pg.push({ k: "i", x, y, s, src: await round(d.foto, bg, ring) }); };
    const contact = [me.telefon, me.email, me.adresse].filter(Boolean);
    const fit = (t, size, w, b) => { while (size > 12 && W(t, size, b) > w) size -= 0.5; return size; };

    // Sidens ramme. Returnerer området, hvor teksten må stå.
    async function frame(first, label) {
      pg = []; pages.push(pg);
      if (d.tpl === "side") {
        rect(0, 0, 64, 297, col); if (!first) return { x: 76, w: 118, y: 26 };
        let y = 24; if (d.foto) { await img(12, 18, 40, col, "#ffffff"); y = 72; }
        for (const l of wrap(me.navn || "Dit navn", 17, 46, true)) { text(l, 32, y, 17, { b: 1, c: "#ffffff", mid: 1 }); y += 7.5; }
        y += 3; if (d.rolle) for (const l of wrap(d.rolle, 11, 46)) { text(l, 32, y, 11, { c: mix(col, 0.8), mid: 1 }); y += 6; }
        y += 8; for (const c of contact) for (const l of wrap(c, 9.5, 48)) { text(l, 32, y, 9.5, { c: "#ffffff", mid: 1 }); y += 5.4; }
        return { x: 76, w: 118, y: 30 };
      }
      if (d.tpl === "klassisk") {
        if (!first) return { x: 24, w: 162, y: 26 };
        const w = d.foto ? 118 : 162, s = fit(me.navn || "Dit navn", 25, w, true); text(me.navn || "Dit navn", 24, 31, s, { b: 1, c: col });
        let y = 39; for (const l of wrap(contact.join("   ·   "), 9.5, w)) { text(l, 24, y, 9.5, { c: "#555b6b" }); y += 5; }
        await img(152, 14, 34, "#ffffff", col); rect(24, 53, 162, 0.9, col); return { x: 24, w: 162, y: 68 };
      }
      // topbånd og tavle
      const h = first ? 50 : 10; rect(0, 0, 210, h, col);
      if (tavle) { rect(0, h, 210, 2.6, "#a9713d"); rect(0, h + 2.6, 210, 0.5, "#7d4f26"); } else rect(0, h, 210, 1.6, mix(col, 0.55));
      if (!first) return { x: 24, w: 162, y: h + 20 };
      const x = d.foto ? 68 : 24, w = 186 - x; await img(22, 6, 38, col, tavle ? "#f3ead2" : "#ffffff");
      const s = fit(me.navn || "Dit navn", 25, w, true); text(me.navn || "Dit navn", x, 22, s, { b: 1, c: tavle ? "#fdf6e0" : "#ffffff" });
      if (tavle) rect(x, 25.5, Math.min(W(me.navn || "Dit navn", s, true), w), 0.7, "#ffd76a");
      let y = 33; for (const l of wrap(contact.join("   ·   "), 9.5, w).slice(0, 3)) { text(l, x, y, 9.5, { c: tavle ? "#e9efe6" : mix(col, 0.85) }); y += 5; }
      return { x: 24, w: 162, y: h + 20 };
    }
    // Brødtekst i afsnit. limit = nederste kant
    async function flow(a, body, size) {
      let y = a.y; const lh = size * PT * 1.48;
      for (const para of body.split("\n")) {
        if (!para.trim()) { y += lh * 0.62; continue; }
        for (const l of wrap(para.trim(), size, a.w)) { if (y > 277) { a = await frame(false); y = a.y; } text(l, a.x, y, size); y += lh; }
      }
      return y;
    }
    const measure = (a, body, size) => body.split("\n").reduce((y, p) => y + (p.trim() ? wrap(p.trim(), size, a.w).length * size * PT * 1.48 : size * PT * 1.48 * 0.62), a.y);

    const { head, body } = split(d.text, me);
    let a = await frame(true);
    const dato = new Date().toLocaleDateString("da-DK", { day: "numeric", month: "long", year: "numeric" });
    text(clean(d.job?.employer || "").slice(0, 60), a.x, a.y - 4, 9.5, { c: "#555b6b" }); text(dato, a.x + a.w, a.y - 4, 9.5, { c: "#555b6b", right: 1 }); a.y += 7;
    if (head) { for (const l of wrap(head, 16, a.w, true)) { text(l, a.x, a.y, 16, { b: 1, c: col }); a.y += 7.4; } a.y += 3; }
    let size = 11; while (size > 10 && measure(a, body, size) > 279) size -= 0.25;
    if (measure(a, body, size) > 279) size = 10.5;
    await flow(a, body, size);

    if (d.cv) {
      a = await frame(true); text("CV", a.x, a.y, 19, { b: 1, c: col }); a.y += 11;
      for (const [t, v] of [["Uddannelse", me.uddannelse], ["Erfaring", me.erfaring], ["Styrker", me.styrker]]) if (v?.trim()) {
        if (a.y > 262) a = await frame(false);
        text(t, a.x, a.y, 12.5, { b: 1, c: col }); rect(a.x, a.y + 2, a.w, 0.3, mix(col, 0.6)); a.y += 9;
        const before = pages.length; a.y = (await flow(a, v.trim(), 10.5)) + 6; if (pages.length > before) a = { ...a };
      }
    }
    return { doc, pages };
  }
  const x = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return {
    // Oversigt over søgte job
    async log({ navn, titel, rows }) {
      const J = await jsPDF(), doc = new J({ unit: "mm", format: "a4" }); let y = 24;
      const skriv = (t, size, b, c, dx = 0) => { doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(c); for (const l of doc.splitTextToSize(clean(t), 170 - dx)) { if (y > 280) { doc.addPage(); y = 22; } doc.text(l, 20 + dx, y); y += size * 0.5; } };
      skriv("Søgte job", 22, true, "#1d4f8c"); skriv([navn, titel].filter(Boolean).join("  ·  "), 11, false, "#555b6b"); y += 5;
      for (const r of rows) { if (y > 252) { doc.addPage(); y = 22; } doc.setDrawColor("#c9d3e2"); doc.line(20, y - 4, 190, y - 4); y += 2; skriv(r.titel, 12.5, true, "#22252e"); for (const l of r.linjer) skriv(l, 10, false, "#444a59"); y += 5; }
      doc.setProperties({ title: "Søgte job", author: navn || "" }); return doc.output("blob");
    },
    async preview(d) {
      const { pages } = await build(d);
      return pages.map((p) => `<svg viewBox="0 0 210 297" role="img" aria-label="Side"><rect width="210" height="297" fill="#fff"/>${p.map((o) => o.k === "r" ? `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${o.c}"/>` : o.k === "i" ? `<image href="${o.src}" x="${o.x}" y="${o.y}" width="${o.s}" height="${o.s}"/>` : `<text x="${o.x}" y="${o.y}" font-family="Helvetica,Arial,sans-serif" font-size="${(o.size * PT).toFixed(3)}" ${o.b ? 'font-weight="700"' : ""} fill="${o.c}" textLength="${o.w.toFixed(2)}" lengthAdjust="spacingAndGlyphs">${x(o.t)}</text>`).join("")}</svg>`);
    },
    async blob(d) {
      const { doc, pages } = await build(d); doc.setProperties({ title: `Ansøgning ${d.me.navn || ""}`.trim(), author: d.me.navn || "" });
      pages.forEach((p, n) => { if (n) doc.addPage(); for (const o of p) { if (o.k === "r") { doc.setFillColor(o.c); doc.rect(o.x, o.y, o.w, o.h, "F"); } else if (o.k === "i") doc.addImage(o.src, "JPEG", o.x, o.y, o.s, o.s); else { doc.setFont("helvetica", o.b ? "bold" : "normal"); doc.setFontSize(o.size); doc.setTextColor(o.c); doc.text(o.t, o.x, o.y); } } });
      return doc.output("blob");
    },
  };
})();
