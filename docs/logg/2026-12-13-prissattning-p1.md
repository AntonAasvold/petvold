# Generell prissättning, P1: uppgiftskatalogen och egna fält (PR #230)

**Datum:** 2026-12-13 **ADR:** 0045, 0022 **Moduler:** `common`, `pricing-core`, `catalog`, `animals`, `policies`, `api`

## Vad
ADR 0045 är beslutad med förslagen på de tre öppna frågorna: ingen skadehistorik nu, och beloppsrabatter och egna fält på policyn ingår. P1 lägger grunden: katalogen över de uppgifter ett pris får bero på, och bolagets egna fält som sorten `price-field` i referensdatan, med värden på djuret och policyn. Ingen tariff läser uppgifterna än. Det kommer i P2 till P4.

## Hur det fungerar
- **Ett eget fält** är en referensdatakod med en `definition`: `appliesTo` (`animal` eller `policy`), `type` (`integer`, `boolean` eller `code`), koder, gränser och arter. Migration 0087 lägger till kolumnen, en check-constraint och regler i triggern: `appliesTo` och `type` ändras aldrig, och en kod tas aldrig bort.
- **Värdena** sparas som jsonb på djurets revision (migration 0088) och på policyns term och ändring (migration 0089). Vid tecknande och ändring kontrolleras de mot definitionerna. En ändring av bara fälten är en ändring, och förnyelsen tar med fälten som de var i slutet av termen.
- **Kontrollerna** är rena funktioner i `common/src/price-fields.ts`. `catalog`, `animals` och `policies` använder dem, och de två senare läser fälten genom porten `priceFields`.
- **Katalogen** är ren data i `pricing-core/src/facts.ts`: de inbyggda uppgifterna i ADR:ens tabell, och `factCatalog(fields)` som lägger till de egna fälten med nycklarna `animal.field.<kod>` och `policy.field.<kod>`. `GET /v1/price-facts` visar den med etiketter.

## Val och avvägningar
- **Policyns fält på termen, inte på versionen.** ADR:en säger "policyns version", men det som påverkar priset ligger på termen och dess ändringar, som självrisken och livet. Versionerna handlar om giltighetstid och försäkringstagare. Därför följer fälten samma väg som valen: tecknande, ändring från en dag, ändringar före senare ändringar och förnyelse.
- **Alla fält i varje revision och ändring.** `fields` är alltid hela mängden. Utelämnat vid rättelse eller ändring betyder "som förut", och `{}` tar bort alla.
- **Ett avaktiverat fält eller värde** vägras för nya värden men får stå kvar där det redan finns. Annars skulle en rättelse av djurets namn stoppas av ett fält som bolaget slutat använda.
- **Kontrollen i `common`.** `animals` beror inte på `pricing-core`, och kontrollen behövs i tre moduler. Katalogen i `pricing-core` tar emot fälten med en egen strukturell typ och beror inte på `common`.
- **Alla inbyggda uppgifter vid alla fyra tillfällen.** Prisindikationen kan få kund och grupp, så inget är uteslutet i dag. Fältet `occasions` finns för uppgifter som kommer senare.
- **ADR 0045 tas in i den här PR:en** från #214, som därmed inte behöver slås ihop för sig.

## Att känna till
- Egna fält redigeras bara med API:t tills P5. Back office visar inte heller värdena än.
- Offerter (ADR 0047) bär inga egna fält. När ett pris i P4 beror på ett fält på policyn behöver offerten spara det, annars stämmer inte offertens pris vid tecknande.
- Fälten är personuppgifter bara om bolaget gör dem till det. Gallringen rör dem inte.

## Filer
- `modules/common/src/price-fields.ts`, `modules/pricing-core/src/facts.ts`
- `modules/catalog/src/index.ts`, `postgres.ts`, `modules/animals/src/index.ts`, `postgres.ts`, `modules/policies/src/index.ts`, `postgres.ts`
- `modules/api/src/app.ts`, `composition.ts`, `openapi.yaml`, och genererade typer i back office och demon
- `db/migrations/0087_catalog_price_fields.sql`, `0088_animals_price_fields.sql`, `0089_policies_price_fields.sql`
- Tester: `common/test/price-fields.test.ts`, `pricing-core/test/facts.test.ts`, `catalog`, `animals` och `policies` (tjänst, svit och databas), `api/test/price-fields.test.ts`
