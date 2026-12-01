# Autogiro, steg 7f: Bankgirots rapporter in (PR #205)

**Datum:** 2026-12-01 **ADR:** 0042 **Moduler:** `payments`, `billing`, `api`, `webhooks`

## Vad
Bankgirots rapporter kan läsas in, och de ger följande:
- **Medgivanden** blir aktiva, avvisade eller makulerade.
- **Dragningar** som går igenom blir inbetalningar som kopplas till fakturan.
- **Dragningar** utan täckning eller koppling, och avvisade dragningar, misslyckas.
- **Ett medgivande som upphör** sätter tillbaka betalarkontot på faktura.

Återbetalningar (TK77) kommer i nästa PR.

## Hur det fungerar
- **`importAutogiroReport`** i `payments` läser rapporten med `readAutogiroReport` och kontrollerar bankgironumret.
  - Samma kontrollsumma läses inte igen.
  - Vad rapporten gav sparas i `payments.autogiro_report` (migration 0078).
- **Medgivanden:** en notis kopplas till medgivandet med samma betalarnummer, i första hand det som inte har upphört.
  - Koderna enligt manualens tabell (8.3.3) ger status och `statusCode`, till exempel `04/23`.
  - Händelserna `mandate.activated` och `mandate.ended` skrivs i samma transaktion som statusen.
- **Dragningar** kopplas med betalarnummer, referens och betalningsdag.
  - **Status 0** ger en `Payment` med leverantören `autogiro` och `providerRef` av betalarnummer, referens och dag, så att den aldrig läggs in två gånger. Den ger `payment.succeeded`, som `billing` kopplar med OCR och `accounting` bokför som förut.
  - **Status 1 och 2, och avvisade dragningar,** ger `collection.failed`.
  - **Status 9** ger `retrying`, och svaret får ändras en gång till.
- **`billing.handleMandateEvent`:** `mandate.ended` sätter ett konto med autogiro till faktura, med skälet och koden.
- **Händelserna är publika:** `mandate.activated`, `mandate.ended` och `collection.failed` finns i `asyncapi.yaml` och i katalogen för webhooks. Outbox har kolumnerna `mandate_id` och `collection_id`, med kravet att varje händelse har exakt ett subjekt.
- **`writeAutogiroReport`** skriver rapporter som Bankgirot gör, för tester och för låtsasbanken i demon. Den prövas mot läsaren.

## Val och avvägningar
- **Ingen egen händelse för en betald dragning.** `payment.succeeded` med referensen räcker för `billing` och `accounting`, och dragningen får sitt `paymentId`.
- **En okänd betald dragning blir en inbetalning.** Pengarna har kommit, och `billing` kan koppla dem med OCR eller lämna dem bland de okopplade.
- **Medgivandet hittas på betalarnumret.** Ett betalarkonto har samma nummer för alla sina medgivanden, så det senaste som inte har upphört är det Bankgirot svarar om.

## Att känna till
- **Återbetalningar (TK77)** sparas med rapporten men vänds inte än. Det kommer i nästa PR.
- **Rapporten om makuleringar och ändringar** (8.5 i manualen) läses inte.
- **Kunden får inget eget meddelande** när en dragning misslyckas. Påminnelsen kommer som för andra obetalda fakturor.
- **CI föll först** på svaret 413, som pekade på en komponent som inte finns. `lint:openapi` hittar inte sådana referenser, men typgenereringen för back office och demon gör det. Den ska köras med synlig utdata före push.

## Filer
- `modules/payments/src/autogiro-file.ts` (`writeAutogiroReport`), `collections.ts`, `index.ts`, `postgres.ts`
- `modules/payments/test/autogiro-reports.test.ts` (ny), `autogiro-file.test.ts`, `test-suites/payments-store.ts`, `test-db/payments-store.test.ts`
- `db/migrations/0078_payments_autogiro_reports.sql` (ny)
- `modules/billing/src/index.ts`, `test/payment-method.test.ts`
- `modules/api/openapi.yaml`, `asyncapi.yaml`, `src/app.ts`, `src/composition.ts`, `test/mandates.test.ts`
- `modules/webhooks/src/index.ts`
- `docs/funktion/premier.md`
