# Autogiro, steg 7e: betalsätt och besked om dragningen (PR #204)

**Datum:** 2026-12-01 **ADR:** 0042 **Moduler:** `billing`, `payments`, `communications`, `documents`, `api`, `webhooks`

## Vad
Ett betalarkonto kan byta till autogiro när det har ett aktivt medgivande. Det har följande följder:
- **Fakturorna** till kontot dras sedan med Autogiro.
- **Kunden** får ett besked om dragningen i stället för en faktura att betala.
- **En faktura som betalas eller krediteras** på annat sätt får sin dragning makulerad.

Därmed är steg 7e klart.

## Hur det fungerar
- **`billing`:**
  - `PayerAccount.paymentMethod` kan vara `invoice` eller `autogiro`.
  - `changePaymentMethod` sparar varje byte i `billing.payment_method_change`.
  - Porten `mandates.hasActiveMandate` frågar `payments` om kontot har ett aktivt medgivande.
  - Fakturakörningen sätter `paymentMethod: autogiro` på fakturan, och `invoice.issued` har betalsättet.
  - Migration 0077.
- **`payments.handleInvoiceEvent`:**
  - `invoice.issued` med autogiro beställer dragningen.
  - `invoice.paid` och `invoice.credited` makulerar den. En dragning som redan har ett svar från Bankgirot rörs inte, så en betalning som kommer från själva dragningen makulerar ingenting.
- **`communications`** ger fakturans meddelande `collection` med betalningsdagen, alltså nästa bankdag.
- **Mallen** säger "… dras via Autogiro den …" och visar inte vart man betalar.
- **API:t:** `POST` och `GET /v1/payer-accounts/{id}/payment-method-changes`.

## Val och avvägningar
- **`invoice.issued` i stället för en ny händelse** `collection.ordered`. Händelsen bär redan belopp, förfallodag och OCR, och betalsättet blir ett fält till. ADR:en har en anteckning om det.
- **Fakturan behåller sitt betalsätt.** Ett byte efteråt ändrar inte vad som redan sagts till kunden.
- **En delvis kreditering makulerar hela dragningen.** Att beställa en ny dragning med det som är kvar hade krävt att beskedet till kunden ändras, så det som är kvar följer fakturans påminnelser.

## Att känna till
- **Back office** kan inte byta betalsätt än. Det görs med API:t.
- **Ett medgivande som makuleras** byter inte tillbaka betalsättet av sig självt. Dragningar efter det misslyckas med `no-mandate`, och det hanteras med Bankgirots svar i 7f.

## Filer
- `modules/billing/src/index.ts`, `postgres.ts`, `test/payment-method.test.ts` (ny), `test-suites/billing-store.ts`, `test-db/billing-store.test.ts`
- `db/migrations/0077_billing_autogiro.sql` (ny)
- `modules/payments/src/index.ts`, `test/collections.test.ts`
- `modules/communications/src/index.ts`, `test/communications-service.test.ts`
- `modules/documents/src/templates/index.ts`, `texts-sv.ts`, `texts-en.ts`, `test/templates.test.ts`
- `modules/api/openapi.yaml`, `asyncapi.yaml`, `src/app.ts`, `src/composition.ts`, `src/wiring.ts`
- `modules/webhooks/src/index.ts`
- `docs/funktion/premier.md`, `docs/roadmap.md`, ADR 0042
