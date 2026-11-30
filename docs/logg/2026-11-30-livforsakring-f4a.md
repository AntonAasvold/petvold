# Livförsäkring, steg F4a: produkt, pris och policy (PR #194)

**Datum:** 2026-11-30 **ADR:** 0043 (ny), 0023, 0030 **Moduler:** `catalog`, `pricing-core`, `policies`, `communications`, `webhooks`, `api`

## Vad
Livförsäkring finns nu som ett valfritt moment, granskningens punkt F4.
- **Produkten** kan erbjuda den: belopp att välja, högsta ålder för att teckna, ålder då den upphör, avtrappning och karens.
- **Tariffen** prissätter den.
- **Policyn** får ett livbelopp när den tecknas, och behåller det vid förnyelse tills djuret fyllt åldern.

Livskadan och livet i back office är nästa steg.

## Hur det fungerar
- **ADR 0043** bestämmer modellen. Den bygger på Konsumenternas Försäkringsbyrås beskrivning av livförsäkring för hund.
- **`catalog`:** `LifeCover` på produktens innehåll, med kontroller i `validateLife`. Granskningen frågar tariffen om den har livsatser (`tariffProblems` med `life: true`).
- **`pricing-core`:** `price` tar `input.life`.
  - Livets årspremie är beloppet gånger `lifeRates` för åldern, avrundad. Den läggs till före prisvillkoren, så att en rabatt gäller hela premien.
  - Om skyddet upphör under termen betalas livets del bara för sina dagar.
  - `facts.life` och ett steg `life` i `breakdown` gör priset möjligt att förklara.
- **`policies`:**
  - `lifeTermsFor` räknar ut termens liv. `coverTo` är termens slut, eller dagen djuret fyller åldern, med `addMonths` från födelsedagen.
  - Tecknandet och prisindikationen kontrollerar beloppet och åldern.
  - Förnyelsen behåller beloppet och `coverFrom`, och släpper livet när djuret fyllt åldern.
  - En ändring av veterinärvården räknar med livet i priset.
  - Livet sparas som jsonb i `policies.term.life` (migration 0072).
- **Händelserna** `policy.issued` och `policy.renewed` har `life` med `sum` (Money), `coverFrom` och `coverTo`.
- **Förnyelsebeskedet** visar livet och listar `life` som en ändring när beloppet ändras eller livet upphör.

## Val och avvägningar
- **Villkoren kopieras till termen.** En livskada ska bedömas med de villkor termen hade, som veterinärvården, även om produkten senare får en ny version.
- **`coverFrom` följer med vid förnyelse**, så att karensen inte börjar om varje år.
- **Ändring av livet under termen** (lägga till, höja, sänka, ta bort) blev ett eget steg (F4d). Ändringen är den mest invecklade delen av policymodulen. Livet följer i stället med oförändrat när veterinärvården ändras.
- **Exempelprodukten `SE-HUND-VV-LIV` har ingen tariff,** så dess premie anges för hand som förut. Livet prövas med exempeltariffen i testerna, där en tvååring betalar 3 % och en sjuåring 4,5 % av beloppet per år.

## Att känna till
- **En produkt utan `life`** fungerar som förut, och gamla policyer får inget liv i efterhand.
- **Konsumenternas sidor är källan.** Inga bolags villkor har använts (ADR 0009).

## Filer
- `modules/catalog/src/products.ts`, `seed/products.json`, `test/product-service.test.ts`
- `modules/pricing-core/src/index.ts`, `src/fixtures.ts`, `test/price.test.ts`
- `modules/policies/src/index.ts`, `src/postgres.ts`, `test/policy-service.test.ts`, `test-suites/policy-store.ts`
- `modules/communications/src/index.ts`, `test/communications-service.test.ts`
- `modules/webhooks/src/index.ts`, `modules/api/openapi.yaml`, `asyncapi.yaml`, `src/wiring.ts`, `test/policies.test.ts`
- `db/migrations/0072_policies_term_life.sql` (ny)
- `apps/backoffice/src/api/schema.d.ts`, `apps/demo/src/api/schema.d.ts`
- `docs/adr/0043-livforsakring.md` (ny), `docs/adr/README.md`, `docs/funktion/produktkonfiguration.md`, `pris.md`, `policyer.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`
