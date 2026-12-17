# Skoleklokken 🔔

Jobagent, der leder efter lærerjob omkring 9800 Hjørring og ringer på telefonen, når der kommer et nyt.

## Sådan virker den
- **Hver halve time:** lærerjob.dk.
- **Hver anden time kl. 6–23:** Jobnet, læst i Cloudflares browser. Her ligger også kommunernes opslag.
- Den finder lærerjob, læser opslaget og ser, om det nævner dansk, engelsk eller tysk.
- Kan en kilde ikke læses i et døgn, sender den en besked om det.

## Opsætning (én gang)
1. Cloudflare → Workers & Pages → Create → Import a repository → vælg dette repo.
2. Projektnavn: `skoleklokken`. Build command: tom. Deploy command: `npx wrangler deploy`.
3. Tryk Deploy. KV, tidsplan og nøgler oprettes af sig selv – der skal ikke lægges hemmeligheder ind.
4. Åbn `https://skoleklokken.kronborgnielsen.workers.dev` på telefonen, føj til hjemmeskærm og tryk **Slå klokken til**.

## AI-delen
**Nemmest:** åbn appen → Mig → Sæt Klokken op. Nøglerne tjekkes, gemmes i KV og vises aldrig igen. Alternativt kan de ligge som Secrets i Cloudflare (de vinder over appen):

Læg to hemmeligheder ind i Cloudflare (Settings → Variables and Secrets, type Secret):
- `GEMINI_API_KEY` – nøgle fra Google AI Studio
- `APP_KODE` – en kode, familien selv finder på. Den låser AI-delen op i appen.

Job på mail kræver to mere:
- `GMAIL_USER` – den Gmail-adresse, der sendes fra
- `GMAIL_KODE` – en app-adgangskode fra https://myaccount.google.com/apppasswords (ikke den normale kode)

Dybdesøgning: hver morgen søger AI'en hele nettet med Google. Hvert fund åbnes og tjekkes, før det vises.

Højst 120 AI-kald om dagen. Uden login gemmes profil og ansøgninger kun på telefonen, med login på brugerens konto.

## To slags søgning
Hver bruger vælger under Mig → Hvad du søger: **Lærerjob** (fag) eller **Alle slags job** (brancher, egne ord, med/uden krav om uddannelse). Jobnet-turen henter alle opslag inden for 45 km og gemmer dem i KV `bred`; `src/bred.mjs` filtrerer pr. bruger.

## Login og brugere
- Google-login kræver et OAuth-klient-id (Webapplikation) med omdirigerings-URI `https://skoleklokken.kronborgnielsen.workers.dev/`. Sættes ind i appen under Mig → Kode og nøgler.
- Første konto bliver administrator. Nye brugere skal kende invitationskoden én gang.
- Hver bruger har sit eget dokument i KV (`user:<id>`): profil, fag, byer, ansøgninger, billede.

## Filer
- `src/login.mjs` – login, sessioner, profiler · `src/setup.mjs` – nøgler fra appen
- `src/deep.mjs` – dybdesøgning · `src/mail.mjs` – job på mail · `public/pdf.js` – ansøgning som PDF (bruger jsPDF, MIT)
- `src/ai.mjs` – vurdering, udkast, coach, feedback, chat og øvesamtale
- `src/agent.mjs` – hent, vurdér, gem, ring
- `src/sources.mjs` – kilderne (jobbank.dk er slukket, fordi den afviser servere)
- `src/match.mjs` – hvad tæller som lærerjob, fag, postnumre
- `public/` – appen

`npm test` kører testene (Jobnet-testen kræver `puppeteer-core` og Chrome, ellers springes den over).
