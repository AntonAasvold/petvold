# Livförsäkring, steg F4b: livskadan (PR #195)

**Datum:** 2026-11-30 **ADR:** 0043, 0018, 0019 **Moduler:** `claims-core`, `claims-store-postgres`, `policies`, `api`, `webhooks`

## Vad
En skada kan nu gälla livförsäkringen. Djuret har dött eller måste avlivas, och skademotorn bedömer det:
- **Skyddet:** policyn måste ha livförsäkring dagen djuret dog.
- **Karensen:** vid sjukdom måste den ha gått.
- **Avlivning:** veterinärens bedömning ska finnas.
- **Ersättningen:** livbeloppet gånger andelen för djurets ålder.

Efter bedömningen är flödet detsamma som för veterinärvård: beslut, attest, skadebesked och utbetalning.

## Hur det fungerar
- **`Claim`** har `kind: 'life'` och `life` med orsak, avlivning och veterinärens bedömning. Dödsdagen är `treatmentFrom` och `treatmentTo`, så att policyn och reglerna hittas på rätt dag, och skadan har inga fakturarader. `validateClaim` kontrollerar det.
- **`PolicySnapshot`** har termens liv (`toSnapshot` i `policies`).
- **`assess`** går till `assessLife` för en livskada.
  - Samma regelkoder där de passar: `COVERAGE` med egna skäl, `WAITING_PERIOD`, `RIDER`, `DIAGNOSIS_KNOWN` och `POLICY_ACTIVE`.
  - En ny regelkod, `VET_STATEMENT`, för avlivning.
  - Beräkningen har samma form med `life` och nollor för veterinärvårdens fält, så att beslut, attest, reserv, utbetalningsorder och omräkning fungerar utan ändring.
- **Bokföringen:** `ClaimsService` hämtar inte förbrukat försäkringsbelopp för en livskada, och beslutets journal rör inte försäkringsbeloppets konton.
- **Förklaringen** har stegen `life_sum`, `life_value` och `payout`, med texter i `messages.ts` som skadebeskedets PDF också använder.
- **Lagringen:** `claims.claim` har `kind` och `life` (migration 0073), med en check att de hör ihop.
- **`claim.registered`** har `kind`.

## Val och avvägningar
- **Samma flöde, en egen bedömning.** En egen sorts ärende hade gett ett eget flöde för beslut och utbetalning. Med samma `Claim` och `Calculation` fungerar allt efter bedömningen som förut.
- **Dödsdagen i behandlingsdagarna** gör att policyn, reglerna och karensen hittas utan ändring i portarna.
- **`vetStatement` är kanalens uppgift** att bedömningen finns bifogad. Bilagan finns i skadans bilagor (ADR 0036), men bedömningen läser inte bilagorna. En handläggare kontrollerar den när den saknas.
- **Ett förbehåll för dödsorsaken gäller livet också.** Förbehållet säger att ett tillstånd inte är försäkrat, och det gäller hela policyn.

## Att känna till
- **En livskada kan inte rättas** till en skada för veterinärvård eller tvärtom. Den avvisas och registreras på nytt (ADR 0036).
- **Back office** kan inte registrera en livskada än (F4c). Det går med API:t.

## Filer
- `modules/claims-core/src/types.ts`, `assess.ts`, `service.ts`, `explain.ts`, `index.ts`, `test/life.test.ts` (ny), `test-suites/claims-store.ts`
- `modules/claims-store-postgres/src/index.ts`, `db/migrations/0073_claims_life.sql` (ny)
- `modules/policies/src/index.ts` (`toSnapshot`)
- `modules/api/src/messages.ts`, `src/wiring.ts`, `openapi.yaml`, `asyncapi.yaml`, `test/api.test.ts`, `test/policies.test.ts`
- `modules/webhooks/src/index.ts`
- `docs/funktion/skadereglering.md`, `produktkonfiguration.md`, `policyer.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`
