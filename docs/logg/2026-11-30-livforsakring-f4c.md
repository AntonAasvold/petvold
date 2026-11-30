# Livförsäkring, steg F4c: livet i back office och i demodatan (PR #196)

**Datum:** 2026-11-30 **ADR:** 0043 **Moduler:** `apps/backoffice`, `api` (demodatan)

## Vad
Livförsäkringen går nu att hantera i back office:
- **Tecknandet:** livförsäkringen kan väljas.
- **Policyns sida och skademotorns bild:** livet visas.
- **Registreringen:** en livskada kan registreras.
- **Formulären:** produkt och tariff ställer in livet.

Demodatan har hundar med livförsäkring, och några av dem får en livskada.

## Hur det fungerar
- **Tecknandet** (`policy-form.ts`, `policy-issue.ts`):
  - Livet väljs bland produktens belopp, eller inget.
  - `lifeOpen` jämför djurets ålder på startdagen med `maxEntryAgeYears`. Utan födelsedag avgör API:t.
  - Livets premie per år tas ur prisets underlag. Varje steg där har beloppet efter steget, så premien är livsteget minus steget före (`lifePremiumOf`).
- **Policyns sida:** terminen visar belopp, period, andel efter ålder och karens. Tabellen med terminer har en kolumn för liv.
- **Registreringen** (`claim-form.ts`, `claim-register.ts`):
  - Valet mellan veterinärvård och livskada visas bara när policyn har liv.
  - En livskada har en dag och ingen faktura.
  - Veterinärens bedömning skickas bara som sann när djuret avlivades.
  - En rättelse skickar inga rader för en livskada.
- **Skadans sida:**
  - Uppgifterna om dödsfallet visas.
  - Vattenfallet har stegen livbelopp, andel efter ålder och ersättning (`waterfall.ts`).
- **Formulären:**
  - Produkten har en del för livet (`product-form.ts`). Andelen efter ålder skrivs `0: 100; 6: 75`, och de andra åldrarna per ras `dog-great-dane: 8`.
  - Tariffen har livpriser per rad (`pricing-form.ts`).
  - Ett tomt fält tar bort livet ur innehållet.
- **Demodatan** (`demo-data.ts`):
  - Ungefär var fjärde hund som är högst sex år tecknar `SE-HUND-VV-LIV` med liv och premie för hand.
  - Någon gång dör en sådan hund. Då kommer en livskada, och policyn avslutas från dagen efter.
  - Livet har en egen slumpföljd, så resten av demon blir densamma för ett frö.

## Val och avvägningar
- **Policyn avslutas från dagen efter dödsdagen.** Med dödsdagen själv var policyn inte aktiv den dagen, och skadan fick avslag när den bedömdes igen vid beslutet.
- **Ingen ändring av självrisken** för policyer med premie för hand i demon, eftersom en ändring då kräver en ny premie.
- **Sannolikheten för en livskada** är ett val i `runDemo`, så att testet kan pröva hela flödet.

## Att känna till
- **Ingen kontroll i demotjänsten än** som prövar att en livskadas ersättning är beloppet gånger andelen. Händelsen `claim.decided` har inte livets underlag.
- **En livskada visas inte i sin helhet på policyns sida.** Den syns bland skadorna som andra skador.

## Filer
- `apps/backoffice/src/policy-form.ts`, `claim-form.ts`, `product-form.ts`, `pricing-form.ts`, `waterfall.ts`
- `apps/backoffice/src/views/policy-issue.ts`, `policy-detail.ts`, `claim-register.ts`, `claim-detail.ts`, `labels.ts`
- `apps/backoffice/src/components/content-forms.ts`, `policy-snapshot.ts`, `waterfall.ts`
- `apps/backoffice/src/locales/sv.ts`
- `apps/backoffice/test/`: tester för formulären och vattenfallet
- `modules/api/src/demo-data.ts`, `test/demo-data.test.ts`
- `docs/funktion/backoffice.md`, `produktkonfiguration.md`, `docs/teknik/demo.md`, `docs/roadmap.md`, ADR 0043
