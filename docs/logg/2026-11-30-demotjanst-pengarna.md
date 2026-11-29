# Demotjänsten, fas 3: kontrollerna för pengarna (PR #187)

**Datum:** 2026-11-30 **ADR:** 0037, 0040, 0041 **Moduler:** `apps/demo`, testdatan i `modules/api`

## Vad
Fas 3 är klar:
- **Kontrollerna:** demotjänsten kontrollerar premieplanerna (B1), fakturorna (B2), obetald premie (B5), återbetalningar av tillgodohavanden (B6) och dagsavsluten (B7). Tillsammans med B3, B4 och B8 från förra PR:en är alla kontroller i specen byggda.
- **Banken** kan betala automatiskt på förfallodagen, med en andel som aldrig betalas. Den kan också starta Petvolds fakturering, påminnelser och tillgodohavanden med en knapp.

## Hur det fungerar
- **`src/money-checks.ts`** är rena funktioner, som de andra kontrollerna.
  - **B1 och B2** jämför händelserna med premieplanerna och fakturorna från API:t.
  - **B5–B7** bygger bara på händelserna.
- **`src/app.ts`** läser fakturorna med de andra listorna, högst var 30:e sekund. Premieplanerna läses per policy och återanvänds i fem minuter, om ingen ny termin har kommit.
- **Automatiskt läge** (`autoPay`) körs en gång i minuten från `server.ts`. `dueToPay` väljer fakturorna, och `skipped` avgör ur fakturans id om den lämnas obetald, så att samma fakturor lämnas varje gång.
- **Knapparna för körningarna** postar till `/bank/jobs`. Tjänsten startar körningen med `DEMO_OPERATIONS_TOKEN`, och svarets antal visas på sidan.
- **Testdatan** sätter nu en kontoplan för demobolaget (`modules/api/seed/demo-chart-of-accounts.json`).

## Val och avvägningar
- **Kontoplanen i testdatan.** B7 visade att demon saknade kontoplan helt, så varje dag hade kontoslag utan kontonummer. Det är en inställning hos bolaget, men en demo ska se ut som ett riktigt bolag. Numren är påhittade, som exemplet i dokumentationen.
- **Kontoslag utan nummer räknas som fel** i B7, eftersom bolagets fil då saknar konton.
- **B5 kräver att betalningen kom efter uppsägningen.** En betalning före den är inte en som ska återkalla den. Felet syntes först mot testdatan.
- **Två delar av specen kontrolleras inte än:** hur stort tillgodohavandet blir efter ett avslut (B6), och att varje händelse med pengar har en verifikation (B7). Båda kräver anrop per objekt, och specen säger det.
- **Dagarna i B5** är Petvolds förval för SE. En installation med andra dagar får fel i B5 tills demon läser dem från Petvold.

## Att känna till
- **Prövat mot testdatan med Petvold i samma process.** Med sex och tretton månader (8 400 händelser, 884 fakturor) stämde B1–B8. Två utbetalningar till exempelkunderna väntade på betaluppgifter.
- **Automatiskt läge med 20 procent obetalda** betalade 4 av 5 förfallna fakturor, och nästa varv ingen.
- **Påminnelser och uppsägning** startade från knappen och gick igenom 54 fakturor.

## Filer
- `apps/demo/src/money-checks.ts` (ny), `app.ts`, `bank.ts`, `bank-views.ts`, `checks.ts`, `config.ts`, `petvold.ts`, `server.ts`, `texts-sv.ts`, `views.ts`, `demo.css`
- `apps/demo/test/money-checks.test.ts` (ny), `test/bank.test.ts`, `test/objects.test.ts`
- `modules/api/seed/demo-chart-of-accounts.json` (ny), `modules/api/src/demo-data.ts`, `scripts/check-language.ts`
- `docs/teknik/demotjanst.md`, `docs/teknik/demo.md`, `docs/roadmap.md`
