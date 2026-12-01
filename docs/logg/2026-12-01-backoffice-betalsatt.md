# Betalsätt och dragningar i back office (PR #208)

**Datum:** 2026-12-01 **ADR:** 0042 **Moduler:** `apps/backoffice`

## Vad
Betalarkontots sida i back office visar och byter hur betalaren betalar, med faktura eller autogiro. En faktura som dras med autogiro visar sin dragning.

## Hur det fungerar
- **`payment-method-logic.ts`** (ren, med tester):
  - `switchTo` ger vilket betalsätt kontot kan byta till, eller varför inte: autogiro kräver ett aktivt medgivande och SE med SEK, och faktura går alltid.
  - `switchBody` kräver ett skäl.
- **`payer-account.ts`:**
  - **Märket i rubriken** visar "Betalar med faktura" eller "Betalar med autogiro".
  - **Kortet "Hur betalaren betalar"** syns med `billing:write`. Det hämtar kontots medgivanden med `payments:read` och anropar `POST /v1/payer-accounts/{id}/payment-method-changes`.
  - **En vald faktura med autogiro** hämtar sin dragning (`GET /v1/collections?invoiceId=…`) och visar status, betalningsdag och Bankgirots kod.

## Att känna till
- **Prövat i webbläsaren:** mot dev-servern med en testkund, en av Skatteverkets testpersoner, med ett aktivt medgivande. Bytet till autogiro gav nytt märke, kort och meddelande.
- **Historiken över byten** syns inte på sidan. Den finns i `GET …/payment-method-changes`.

## Filer
- `apps/backoffice/src/payment-method-logic.ts` (ny), `views/payer-account.ts`, `locales/sv.ts`
- `apps/backoffice/test/payment-method-logic.test.ts` (ny)
- `docs/funktion/backoffice.md`, `premier.md`
