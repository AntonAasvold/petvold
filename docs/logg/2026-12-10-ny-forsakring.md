# Ny försäkring, steg för steg för kundtjänst (PR #220)

**Datum:** 2026-12-10 **ADR:** 0029, 0030, 0031, 0032 **Moduler:** `apps/backoffice`

## Vad
Kundtjänst tecknar en försäkring i åtta steg: pris och jämförelse, kund, djur, hälsofrågor, information och godkännande, betalning, sammanfattning och resultat. Priset kommer först, innan något är registrerat. Kunden och djuret hittas eller registreras i flödet. Det gamla formuläret på `/policies/new` är ersatt.

## Hur det fungerar
- **`sales-logic.ts`** är ren logik:
  - `stepsFor(product)` ger stegen, med hälsofrågor bara för en produkt med `underwritingSeries`.
  - `stepProblems(step, state)` säger vad ett steg saknar, och `firstOpen` vilket tidigare steg Fortsätt stannar på.
  - `salesQuoteBody` bygger `POST /v1/quotes`. Innan djur och kund är valda skickas `animal` (art, ras och födelsedag) och `postalCode`. Efter det skickas `animalId` och `policyholderPartyId`, så att API:t läser ålder, ras, zon och grupp från dem.
  - Kontrollerna i sista steget är `issueProblems` och `answerProblems` från `policy-form.ts`, samma som förut.
- **`policy-issue.ts`** (`<pv-policy-issue>`) är vyn.
  - **Jämförelsen** hämtar produktversionerna som säljs (`GET /v1/product-versions?onSale=&market=&species=`) och gör ett prisanrop per produkt med produktens förval.
  - **Kunden** söks med `POST /v1/parties/searches` och registreras med `POST /v1/parties`.
  - **Djuret** registreras med `POST /v1/animals`, med kunden som ägare från i dag.
  - **Tecknandet** är `POST /v1/policies` eller `POST /v1/applications`. Resultatet för en ansökan läses med `GET /v1/applications/{id}`.
- **Prisanropen** har ett löpnummer, och bara svaret på det senaste räknas. Svaren på hälsofrågorna skickas med först när alla är besvarade, eftersom API:t avvisar en del av dem.
- **Stegen överst** följer designsystemet:
  - ett avklarat steg har hel ram och går att gå tillbaka till
  - det aktuella steget är svart
  - de steg som återstår har streckad ram.

## Val och avvägningar
- **Ett sätt att teckna.** Flödet ersätter formuläret i stället för att ligga bredvid. Allt som formuläret kunde finns med: manuell premie, kampanjkod, livförsäkring, kanal, referens och dokument.
- **Inget nytt i API:t.** `POST /v1/quotes` tog redan emot ett djur som inte är registrerat och ett postnummer. Sparade offerter skulle kräva en ADR och väntar.
- **Ingen summa per betalning.** Premieplanen delar terminens premie och lägger till skatt och avgift per delbetalning. En summa räknad i webbläsaren kunde bli fel, så sammanfattningen visar premien per år och för terminen, och hur ofta kunden betalar.
- **Autogiro i efterhand.** Ett medgivande kräver kundens underskrift och registreras på betalarkontot, så betalningssteget säger det i stället för att samla in kontouppgifter.
- **Registrering i flödet sparar direkt.** En kund eller ett djur som registreras finns kvar även om försäkringen inte tecknas. Det är samma sak som att registrera dem på deras egna sidor.

## Att känna till
- Knappen heter nu "Ny försäkring" på sidan Policyer, kundens sida och djurets sida, och `?animal=` och `?holder=` fyller i stegen.
- Ett djur som redan är försäkrat på startdagen stoppas i steget Djur. Startdagen ändras i första steget.
- En produkt utan tariff kräver premien redan i prissteget.
- Webbläsartesterna (`e2e/policy-issue.spec.ts`, `applications-groups.spec.ts`) går igenom stegen.
- En produkt utan dokument har bara kanal, tid och referens i informationssteget.

## Filer
- `apps/backoffice/src/sales-logic.ts`, `apps/backoffice/test/sales-logic.test.ts`
- `apps/backoffice/src/views/policy-issue.ts`
- `apps/backoffice/src/policy-form.ts` (`quoteBody` borttagen)
- `apps/backoffice/src/views/labels.ts`, `apps/backoffice/src/locales/sv.ts`
- `docs/processer/teckning.md`, `docs/funktion/backoffice.md`, `docs/teknik/backoffice.md`, `docs/end-to-end-scenario.md`
