# Autogiro, steg 7e: dragningar och filen till Bankgirot (PR #203)

**Datum:** 2026-12-01 **ADR:** 0042 **Moduler:** `payments`, `api`

## Vad
Den första av fyra PR:er för steg 7e och 7f:
- **Formatet:** Bankgirots Autogiro-format, med filen till Bankgirot och läsning av tre av Bankgirots rapporter.
- **Dragningar** i `payments`.
- **Filen** med medgivanden, dragningar och makuleringar, och API:t för den.

Faktureringen beställer inga dragningar än. Det kommer i nästa PR.

## Hur det fungerar
- **`payments/src/autogiro-file.ts`** är ren kod efter Bankgirots tekniska manual (november 2021), med den nya layouten.
  - **Skrivaren** gör ett avsnitt var med egen öppningspost (TK01) för:
    - medgivanden: TK04 och TK03
    - dragningar: TK82, periodkod 0
    - makulerade dragningar: TK25
  - **Läsaren** tar medgivandeaviseringen (`AG-MEDAVI`, TK73), betalningsspecifikationen (`BET. SPEC & STOPP TK`, TK82 med status och TK77 återbetalning) och avvisade betalningar (`AVVISADE BET UPPDR`). Den kontrollerar antalet mot slutposten (TK09).
- **`Collection`** (`collections.ts`): en dragning per faktura.
  - Betalningsdagen är nästa bankdag.
  - Dragningen får betalarnumret från det aktiva medgivandet. Utan ett aktivt medgivande misslyckas den direkt med `no-mandate`.
  - Status räknas fram: `ordered`, `sent` om en fil har den, `cancelled`, eller Bankgirots svar.
- **`makeAutogiroFile`** tar med det som ingen fil har haft: nya medgivanden, makuleringar som gäller, dragningar och dragningar makulerade efter att de skickats. Personnumret kommer från `parties` genom porten `personalNumbers`.
- **Lagringen:** `payments.collection` och `payments.autogiro_file` (migration 0076), med en trigger som bara tillåter makulering och svar.
- **API:t:**
  - `POST /v1/autogiro-files` och `GET /v1/autogiro-files/{id}/file` med `payments:export`
  - `GET /v1/autogiro-files` och `GET /v1/collections` med `payments:read`
- **Inställningarna:** `PETVOLD_AUTOGIRO_CUSTOMER_NUMBER` och `PETVOLD_AUTOGIRO_BANKGIRO`.

## Val och avvägningar
- **TK25 i stället för TK23.** ADR:en sa TK23, men den makulerar alla betalningar för betalarnumret. TK25 makulerar en dragning med dag, belopp och referens. ADR:en är rättad.
- **Femsiffriga clearingnummer:** fältet har fyra positioner. Swedbanks femte siffra är en kontrollsiffra och utelämnas, enligt Bankgirots blankett och manualen om bankernas kontonummer.
- **Vad som skickats** räknas från filerna, som för utbetalningsfilen. Medgivanden och dragningar behöver då inga fält som ändras.
- **Tre avsnitt i en fil.** Manualen avråder från att skicka ett uppdrag och en ändring av samma uppdrag samma dag. Petvold skickar en dragnings makulering först i en senare fil än dragningen.

## Att känna till
- **Inga riktiga filer prövade.** Formatet är prövat mot positionerna i manualen, inte mot Bankgirot, så det behöver provas när ett bolag kopplar in sitt Autogiroavtal.
- **Rapporten om makuleringar och ändringar** från Bankgirot (8.5 i manualen) läses inte. Den behövs bara om bolaget ändrar betalningar på andra sätt.
- **Databastesterna** tömmer nu också tabellerna för medgivanden. De gjorde det inte förut, så testerna gick igenom bara mot en ny databas.

## Filer
- `modules/payments/src/autogiro-file.ts`, `collections.ts` (nya), `index.ts`, `postgres.ts`
- `modules/payments/test/autogiro-file.test.ts`, `collections.test.ts` (nya), `test-suites/payments-store.ts`, `test-db/payments-store.test.ts`
- `db/migrations/0076_payments_autogiro.sql` (ny)
- `modules/api/openapi.yaml`, `src/app.ts`, `src/composition.ts`, `src/server.ts`, `src/dev-server.ts`, `test/mandates.test.ts`
- `docs/funktion/premier.md`, `docs/teknik/drift.md`, ADR 0042
