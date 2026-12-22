# Policyer efter när de tecknades (PR #253)

**Datum:** 2026-12-22 **ADR:** – **Moduler:** policies, api, back office

## Vad
- `GET /v1/policies` utan `animalId` och `policyholderPartyId` ger de tecknade policyerna, de senaste först. Listan kan filtreras med `createdFrom`, `createdTo` och `market`.
- Sidan Policyer i back office visar de senast tecknade direkt, med fälten Tecknad från och Tecknad till, och "Visa fler". Kolumnen Tecknad finns också i sökresultatet.
- Migration 0097 lägger till ett index på `policies.policy (created_at desc, policy_id desc)`.

## Hur det fungerar
- **`PolicyStore.listIssued`** ger bara id, marknad och `createdAt`. Lagret filtrerar på UTC-dagar, en dag bredare åt båda hållen.
- **`PolicyService.listIssued`** prövar datumen och behåller de policyer vars dag i marknadens tid (`marketDate`) ligger i intervallet. Det är samma mönster som listan över offerter.
- **API:t** begränsar marknaderna efter omfånget redan i frågan och tar bort de policyer som en kanal med `policyIds` inte får se. Sedan sidindelas listan, och bara sidans policyer läses hela. En användare som är knuten till en klinik får en tom lista, fast rollen `clinic` saknar redan `policies:read`.

## Val och avvägningar
- **Samma anrop, inte ett nytt.** Listan är en tredje variant av `GET /v1/policies`. Om man blandar varianterna blir svaret 422, så att det är tydligt vilken av dem som gäller. Tidigare gav ett anrop utan filter 422, och det anropet ger nu listan.
- **`createdAt` och inte `inceptionDate`.** Önskemålet gällde när policyn tecknades. En policy som börjar gälla om två månader syns alltså överst samma dag som den tecknas.
- **Sidindelningen sker i minnet** efter lagrets lista, som för de andra listorna i API:t. Listan har bara tre fält per policy, så det räcker en bra bit. Med ett mycket stort bestånd behövs en markör i lagret.

## Att känna till
- **Importerade policyer** räknas från när de lästes in, så efter en import ligger hela beståndet överst med samma dag.
- `data-grid.ts` hade fått dubbla citattecken i #252, eftersom Prettier kördes utan repots inställningar. Filen är återställd här, och bara stilen med `pvComponents` från #252 är kvar.

## Filer
- `modules/policies/src/index.ts`, `postgres.ts`, `test/policy-service.test.ts`, `test-suites/policy-store.ts`
- `modules/api/src/app.ts`, `openapi.yaml`, `test/policies.test.ts`
- `apps/backoffice/src/views/policies-search.ts`, `policy-logic.ts`, `test/policy-logic.test.ts`, `locales/sv.ts`, `components/data-grid.ts`
- `db/migrations/0097_policies_issued_index.sql`
- Dokumentation: `docs/funktion/policyer.md`, `docs/funktion/backoffice.md`, `docs/teknik/arkitektur.md`, färdplanen
