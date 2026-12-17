// Efterligner kildesidernes opbygning, som den så ud 17. december 2026. Opslagene er opdigtede.
import http from "node:http";
export const world = { kommune: [], laererjob: [], jobnet: [], down: new Set(), hits: [] };
const ld = (j) => `<div class="b"><h2 class="t"><a href="/job/region-nordjylland/?jobnet=${j.id}&amp;offset=0">${j.title}</a></h2><div>${j.employer}</div><div>Folkeskolelærer</div><div>Permanent ans&aelig;ttelse &nbsp;|&nbsp; ${j.town} &nbsp;|&nbsp; Ans&oslash;gningsfrist: ${j.frist}</div><a href="/job/region-nordjylland/?jobnet=${j.id}&amp;offset=0">Læs mere om jobbet →</a></div>`;
const SELECT = `<select><option>Dansk</option><option>Engelsk</option><option>Tysk og Fransk</option></select>`;
export function serve() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x"); world.hits.push(u.pathname + u.search);
      const send = (b, c = 200) => { res.writeHead(c, { "Content-Type": "text/html; charset=utf-8" }); res.end(b); };
      if (u.pathname.startsWith("/virksomheder/")) {
        if (world.down.has("kommune")) return send("fejl", 503);
        return send(`<h1>Aktuelle job hos Hjørring Kommune</h1>${world.kommune.map((j) => `<a class="x" href="/job/${j.id}/hjorring-kommune/${j.slug}?utm_source=JB&amp;utm_medium=web"><div><img><div><h3 class="h">${j.title}</h3><p>${j.title} ${j.teaser}</p><p><i></i> Læs mere</p></div></div></a>`).join("")}<p>Hovedkontor: Springvandspladsen 5, 9800 Hjørring</p>`);
      }
      let m;
      if ((m = u.pathname.match(/^\/job\/(\d+)\/hjorring/))) { const j = world.kommune.find((x) => x.id == m[1]); return send(`<h1>${j.title}</h1><p>${j.text}</p><h3>Hovedkontor: Springvandspladsen 5, 9800 Hjørring</h3>`); }
      if (u.pathname === "/job/region-nordjylland/") {
        const id = u.searchParams.get("jobnet");
        if (id) { const j = world.laererjob.find((x) => x.id == id); return send(`${SELECT}<h1>${j.title}</h1><p>${j.text}</p><div>Hot jobs</div><p>Lærer til engelsk i København</p>`); }
        const off = +(u.searchParams.get("offset") || 0);
        return send(`${SELECT}<h1>Aktuelle skole- og lærerjob i Region Nordjylland</h1><div>${world.laererjob.length} job matcher din søgning</div>${world.laererjob.slice(off, off + 10).map(ld).join("")}<div>Hot jobs</div>`);
      }
      if (u.pathname === "/find-job") {
        if (world.down.has("jobnet")) return send("<main><h1>Vi har tekniske problemer</h1></main>");
        const q = u.searchParams.get("searchString");
        const list = q === "lærer" || !q ? world.jobnet : [];
        return send(`<main><h1></h1><div role="progressbar"><h2>\u200c</h2></div></main><script>
          const L=${JSON.stringify(list)};let n=0;
          const c=j=>'<li><div><div><a href="'+(j.ext||'/find-job/'+j.uuid+'?kilde=FindJob')+'"><h2>'+j.title+'</h2><p>'+j.employer+'</p></a><div>Ny</div></div><p>'+j.teaser+'</p><div><div><time>Frist: '+j.frist+'</time></div><div><span>Fuldtid</span></div><div><span>'+j.place+'</span></div><button>Kopiér annonce-ID</button><div><time>Publiceret '+j.pub+'</time></div></div></div></li>';
          const draw=()=>{n+=10;document.querySelector('main').innerHTML='<h1>Find dit nye job</h1><div role="status">'+(L.length?L.length+(L.length===1?' stilling':' stillinger'):'Ingen stillinger')+'</div><section aria-label="Søgeresultater"><ul>'+L.slice(0,n).map(c).join('')+'</ul></section>'+(n<L.length?'<button onclick="setTimeout(draw,200)">Indlæs flere job</button>':'')};
          setTimeout(draw,500)</script>`);
      }
      if ((m = u.pathname.match(/^\/find-job\/([0-9a-f-]{36})/))) { const j = world.jobnet.find((x) => x.uuid === m[1]); return send(`<main></main><script>setTimeout(()=>{document.querySelector('main').innerHTML=${JSON.stringify(`<h1>${j.title}</h1><p>${j.text}</p><div><strong>Publiceret</strong><br><time>15. december 2026</time></div><div><strong>Ansøgningsfrist</strong><br><time>${j.full}</time></div>`)}},400)</script>`); }
      send("nej", 404);
    });
    s.listen(+process.env.MOCK_PORT || 0, () => ok({ base: `http://localhost:${s.address().port}`, close: () => s.close() }));
  });
}
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const filler = "Du bliver en del af et stærkt fællesskab, hvor vi hjælper hinanden og løfter sammen. ".repeat(4);
export const noise = (n, pub = "14. dec.") => Array.from({ length: n }, (_, i) => ({ uuid: uid(1000 + i), title: `Butiksmedarbejder nr. ${i}`, employer: "Butikken", teaser: "…, lærer vi dig – vi skal nok gøre dig skarp", frist: "11. feb.", place: "9800 Hjørring", pub, text: filler, full: "11. februar 2027" }));
export const teacherJN = (n, o = {}) => ({ uuid: uid(n), title: "Lærer til udskolingen", employer: "Vestbyens Friskole", teaser: "Vi søger en lærer", frist: "15. jan.", place: "9800 Hjørring", pub: "16. dec.", text: "Du underviser i engelsk og tysk. " + filler, full: "15. januar 2027", ...o });
export const teacherK = (id, o = {}) => ({ id, slug: "laerer", title: "Lærer til mellemtrinnet på Bakkeskolen", teaser: "Vil du være med?", text: "Du har linjefag i dansk. Ansættelsessted: Bakkeskolen, Skolevej 1, 9800 Hjørring. Ansøgningsfrist: 10. januar 2027", ...o });
export const nurse = { id: 1, slug: "sygeplejerske", title: "Sygeplejerske søges", teaser: "", text: "" };
