# Autogiro, steg 7f: återbetalningar vänder inbetalningen (PR #206)

**Datum:** 2026-12-01 **ADR:** 0042, 0040 **Moduler:** `payments`, `billing`, `accounting`, `api`, `webhooks`

## Vad
När kundens bank betalar tillbaka en dragning (TK77) vänds inbetalningen. Det fakturorna fick av den öppnas igen, och bokföringen vänder den. Därmed är steg 7f klart.

## Hur det fungerar
- **`payments`:**
  - Återbetalningen kopplas till inbetalningen med samma `providerRef` som dragningen gav: betalarnummer, referens och ursprunglig betalningsdag.
  - `payments.payment_reversal` (migration 0079) håller en återbetalning per inbetalning. Själva inbetalningen ändras aldrig.
  - Den publika händelsen `payment.reversed` har belopp, referens, dag och Bankgirots orsakskod.
  - Rapportens `refunds` visar vilken inbetalning varje återbetalning vände.
- **`billing.handlePaymentReversal`:**
  - Tar tillbaka inbetalningens fördelningar, de senaste först, upp till beloppet.
  - Sparar `ReceiptReversal` i `billing.payment_reversal` och ger `receipt.reversed`.
  - Reskontran (`ledger`) räknar vändningarnas fördelningar som negativa och drar beloppet från det mottagna. Därför blir fakturorna öppna, och kundens tillgodohavande minskar, utan att något ändras i efterhand.
  - En vänd inbetalning som inte har kopplats kan inte kopplas för hand.
- **`accounting`** bokför `receipt.reversed` på återbetalningsdagen:
  - kopplad: debet kundfordran för betalarkontot, kredit bank
  - okopplad: debet okopplade inbetalningar, kredit bank

## Val och avvägningar
- **Negativa fördelningar** i stället för att ta bort eller ändra fördelningar. Fördelningar ändras aldrig (ADR 0040), och vändningen syns som en egen rad med sin orsak.
- **`receipt.reversed` i `billing`** är en egen intern händelse, skild från den publika `payment.reversed`. `accounting` behöver veta vilket betalarkonto inbetalningen kopplades till, och det vet bara `billing`.
- **De senaste fakturorna först.** Det som betalades sist är det som var minst förfallet.

## Att känna till
- **Påminnelse:** en faktura som öppnas igen får en påminnelse först när påminnelsekörningen ser att den är förfallen. Kunden får inget eget meddelande om återbetalningen.
- **Dragningen** står kvar som betald, eftersom Bankgirots svar var att den gick igenom. Vändningen syns på inbetalningen och i rapporten.

## Filer
- `modules/payments/src/collections.ts`, `index.ts`, `postgres.ts`, `test/autogiro-reports.test.ts`, `test-suites/payments-store.ts`, `test-db/payments-store.test.ts`
- `modules/billing/src/receipts.ts`, `index.ts`, `postgres.ts`, `test/receipts.test.ts`, `test-suites/billing-store.ts`, `test-db/billing-store.test.ts`
- `modules/accounting/src/index.ts`, `test/rules.test.ts`
- `db/migrations/0079_autogiro_reversals.sql` (ny)
- `modules/api/openapi.yaml`, `asyncapi.yaml`, `src/composition.ts`, `test/mandates.test.ts`
- `modules/webhooks/src/index.ts`
- `docs/funktion/premier.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`
