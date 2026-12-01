# Autogiro, steg 7d: bankdagar, medgivanden och betalarnummer (PR #200)

**Datum:** 2026-12-01 **ADR:** 0042 (beslutad i den här PR:en), 0040, 0038 **Moduler:** `common`, `payments`, `api`

## Vad
ADR 0042 är beslutad. Första delen av steg 7d är byggd:
- **Bankdagar:** en kalender för svenska bankdagar.
- **Medgivanden** för Autogiro, som registreras, visas och makuleras.
- **Betalarnummer** ur installationens egen serie.

Medgivandet på partens sida i back office kommer i nästa PR.

## Hur det fungerar
- **Bankdagarna** i `common/src/bank-days.ts`:
  - Påsken räknas med Gregoriansk algoritm (Meeus, Jones och Butcher). Långfredagen, annandag påsk, Kristi himmelsfärd och pingst räknas från påsken.
  - Midsommardagen är lördagen 20–26 juni, och alla helgons dag lördagen 31 oktober – 6 november.
  - Julafton, nyårsafton och midsommarafton är inte bankdagar.
  - `addSwedishBankDays` räknar framåt eller bakåt utan dagen själv.
- **Medgivandet** i `payments/src/mandates.ts` har parten, betalarkontot (`bac_`), schemat `autogiro`, bankkontot, källan, när det signerades, dokumentet i arkivet, status och en makulering.
  - **Status:** den sparade är `pending`, och Bankgirot sätter den från steg 7f. I API:t visas status per dag: en makulering räknas från sin dag.
- **Betalarnumret** är 15 siffror ur serien och en Luhn-kontrollsiffra. Ett betalarkonto behåller sitt nummer: ett nytt medgivande tar numret från ett tidigare.
- **Makuleringen** (`cancellationDate`): kundens begäran och bolagets undantag gäller i dag. Bolagets egen makulering kräver en anteckning och gäller tidigast 30 dagar fram.
- **Radering:** `erasePayee` tömmer också medgivandenas bankkonton.
- **Lagringen:** `payments.mandate` och `payments.payer_number_series` (migration 0075). En trigger låter en rad ändras bara i status, en makulering och raderingen.
- **API:t:** `GET` och `POST /v1/mandates`, `GET /v1/mandates/{id}` och `POST /v1/mandates/{id}/cancellations`. Den nya rättigheten `payments:mandates` ingår i rollen `billing-clerk`.

## Val och avvägningar
- **Betalarkontot är en referens.** `payments` läser inte `billing`:s tabeller, så det kontrolleras inte här att kontot finns. `billing` gör det när betalsättet byts till autogiro i 7e.
- **Inga händelser än.** Medgivandet ändrar status först när Bankgirot svarar (7f). Då får händelserna sitt innehåll, och de läggs till där.
- **Ett nummer per betalarkonto ur en serie** i stället för ett unikt index i databasen. Serien ger aldrig ett nummer två gånger, och ett konto kan ha flera medgivanden över tid med samma nummer.

## Att känna till
- **Rollen:** den som har sparad rollinställning får `payments:mandates` med `npm run roles:sync -- --apply`.
- **Ingen kanal har rollen än.** En kanal som samlar in medgivanden med BankID behöver en roll med `payments:mandates`.
- **Medgivanden från internetbanken** (TK51–56) och meddelandet till kunden vid bolagets makulering kommer senare.
- **CI och sammanslagningen:** PR:en slogs ihop innan CI hade startat, och main blev röd av ett typfel i `modules/api/test/mandates.test.ts`. Det rättades i PR #201. Villkoret för sammanslagning kräver nu att alla kontroller finns och är gröna.

## Filer
- `modules/common/src/bank-days.ts`, `index.ts`, `test/bank-days.test.ts` (ny)
- `modules/payments/src/mandates.ts` (ny), `index.ts`, `postgres.ts`, `test/mandates.test.ts` (ny), `test-suites/payments-store.ts`
- `db/migrations/0075_payments_mandates.sql` (ny)
- `modules/api/openapi.yaml`, `src/app.ts`, `src/permissions.ts`, `test/mandates.test.ts` (ny)
- `docs/adr/0042-autogiro-sepa-och-swish.md`, `docs/adr/README.md`, `docs/funktion/premier.md`, `docs/funktion/behorighet.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`
