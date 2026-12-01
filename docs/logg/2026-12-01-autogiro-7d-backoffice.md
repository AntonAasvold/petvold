# Autogiro, steg 7d: medgivanden i back office (PR #202)

**Datum:** 2026-12-01 **ADR:** 0042 **Moduler:** `apps/backoffice`

## Vad
Partens sida i back office visar partens medgivanden för Autogiro. Med `payments:mandates` går det att registrera ett medgivande, till exempel ett på papper, och att makulera ett. Därmed är steg 7d klart.

## Hur det fungerar
- **`mandate-logic.ts`** (ren, med tester):
  - formuläret för registrering och kontrollerna: betalarkonto, svenskt konto och signeringstid som inte ligger i framtiden
  - kroppen till `POST /v1/mandates`
  - makuleringens kontroller: bolagets eget skäl kräver en anteckning och 30 dagar
  - betalarnumret i grupper om fyra, för att läsa upp i telefon
- **`<pv-mandates>`** i `components/mandates.ts`:
  - hämtar `/v1/mandates?partyId=…` och partens betalarkonton i SE
  - väljer betalarkontot av sig själv när det bara finns ett
  - visar status med märket för väntande när medgivandet väntar på Bankgirot
- **Partens sida** visar kortet för en part i SE med `payments:read`, under betaluppgifterna.

## Val och avvägningar
- **Bara i SE.** Autogiro finns bara där. SEPA får sitt kort i 7g.
- **Dokumentet anges med id.** Det laddas upp bland partens dokument med den uppladdning som redan finns, i stället för en egen uppladdning i kortet.

## Att känna till
- **Det lokala dev-läget** hade en sparad rollinställning utan `payments:mandates`. `npm run roles:sync -- --apply` lade till den.
- **En part utan betalarkonto** kan inte få ett medgivande. Exempeldatan från före faktureringen saknar betalarkonton, så där syns bara förklaringen.

## Filer
- `apps/backoffice/src/mandate-logic.ts` (ny), `components/mandates.ts` (ny), `views/party-detail.ts`, `locales/sv.ts`
- `apps/backoffice/test/mandate-logic.test.ts` (ny)
- `docs/funktion/backoffice.md`, `premier.md`, `docs/roadmap.md`
