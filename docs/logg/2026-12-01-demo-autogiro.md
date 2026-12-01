# Autogiro i demon: låtsasbanken spelar Bankgirot (PR #207)

**Datum:** 2026-12-01 **ADR:** 0042, 0041, 0009 **Moduler:** `payments`, `api` (demodatan), `apps/demo`, `deploy/demo`

## Vad
Autogiro syns nu i demon:
- **Medgivanden:** en del kunder skriver under ett medgivande.
- **Låtsasbanken spelar Bankgirot:** den läser Petvolds fil och svarar med medgivandeavisering och betalningsspecifikation.
- **Fakturorna** till de kunderna dras.
- **Demotjänsten** kontrollerar att varje dragning blir besvarad (A1).

## Hur det fungerar
- **`readAutogiroFile`** i `payments` läser Petvolds egen fil som Bankgirot skulle göra, med TK01, 03, 04, 82 och 25. Den prövas mot skrivaren.
- **Demodatan** (`demo-data.ts`) har en egen slumpföljd för Autogiro, så resten av demon blir densamma för ett frö.
  - Ungefär var tredje ny kund får ett personnummer ur `TEST_PERSONAL_NUMBERS`.
  - Några dagar senare, när betalarkontot finns, registreras ett medgivande från kanalen.
  - När medgivandet är aktivt byts kontot till autogiro.
- **Den dagliga Bankgirot-delen** (`autogiroDay`):
  - gör filen med `dev-billing` och läser den
  - lägger svar på medgivanden till nästa dag och på dragningar till betalningsdagen
  - stryker dragningar som makulerats
  - laddar upp rapporterna med `writeAutogiroReport`
  - Vid en dragning utan täckning eller en återbetalning får kunden en betalning med bankgiro i låtsasbankens plan. Fakturor med autogiro betalas annars inte av låtsasbanken.
- **Kontroll A1** i demotjänsten: en faktura med autogiro besvaras med `invoice.paid`, `collection.failed` eller `invoice.credited` inom fem dagar efter förfallodagen, och en misslyckad dragning gäller en faktura med autogiro.
- **`deploy/demo/compose.yaml`** ger demon påhittade värden för `PETVOLD_AUTOGIRO_CUSTOMER_NUMBER` och `PETVOLD_AUTOGIRO_BANKGIRO`.

## Val och avvägningar
- **Skatteverkets testpersoner** i stället för påhittade personnummer. Ett slumpat giltigt personnummer kan vara någons. Testpersonerna kommer från Skatteverkets testfall för det öppna API:t (inkomstår 2025) och är bara till för testmiljöer. De är 43, och personnummer är unika, så antalet kunder med autogiro är högst 43.
- **Låtsasbanken i demodatan, inte i demotjänsten.** Demodatan driver redan dagarna och har API:t i samma process, så Bankgirot kan svara på rätt dag utan en egen tjänst.

## Att känna till
- **Det tar tid innan dragningar syns:** en kunds första faktura går ut innan medgivandet är aktivt. Därför syns dragningar först efter någon månad. En körning på sex månader gav 33 medgivanden, 34 betalda dragningar, en misslyckad och en återbetalning.
- **Demotjänsten ser bara händelserna:** efter `./reset.sh` finns hela historiken. Med datan kvar syns autogiro först för nya kunder.

## Källor
- Skatteverket, *Testfall inkomstår 2025* (fråga om skatteavdrag via öppet API), utvecklarportalen: www7.skatteverket.se/portal-wapi/open/apier-och-oppna-data/utvecklarportalen/v1/getFile/testfall-fos-inkomstar-2025

## Filer
- `modules/payments/src/autogiro-file.ts` (`readAutogiroFile`), `test/autogiro-file.test.ts`
- `modules/api/src/demo-data.ts`, `scripts/demo-seed.ts`, `test/demo-data.test.ts`
- `apps/demo/src/checks.ts`, `texts-sv.ts`, `test/checks.test.ts`
- `deploy/demo/compose.yaml`
- `docs/teknik/demo.md`, `demotjanst.md`, `docs/end-to-end-scenario.md`
