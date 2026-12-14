# Generell prissättning, P2: `tariff.v2` med faktorer som tabeller (PR #231)

**Datum:** 2026-12-14 **ADR:** 0045, 0030, 0018 **Moduler:** `pricing-core`, `decisioning`, `policies`, `api`

## Vad
En ny tariffmodell, `tariff.v2`, där faktorerna är data. Grundpremien är en tabell över en eller två uppgifter ur katalogen, och faktorerna är tabeller (`bands`, `map`, `grid`) med villkor. En uppgift kan grupperas först till en härledd uppgift. `tariff.v1` är kvar, och `tariffV2From` gör om den till en `tariff.v2` som ger samma pris. Tariffen kontrolleras mot katalogen med bolagets egna fält när versionen sparas, och priset sparar de uppgifter tariffen läste.

## Hur det fungerar
- **Villkoren** (`pricing-core/src/conditions.ts`) är ett jämförande eller `all`, `any` och `not`, högst tre nivåer. `holds` läser uppgifterna i ordning och bara så långt som behövs. `conditionProblems` kontrollerar uppgift, operator och värden mot katalogen. P3 använder samma villkor för rabatterna.
- **Tariffen** (`tariff-v2.ts`): `applyTariffV2` ger grundpremien, faktorerna som gäller och `used`, alltså varje uppgift som lästes. Räkningen är kvar i `price`: baspunkter med BigInt, lägsta premie, avrundning en gång, liv och prisvilkor. Den är gemensam för båda modellerna, så bara uppslaget skiljer sig.
- **Uppgifterna** kommer från `PriceInput`. `inputFacts` gör om det som prisindikationen och policyn redan har till katalogens nycklar, och `input.facts` tar fler. En uppgift som input redan ger kan inte ges igen.
- **`decisioning`** tar emot `tariff.v2` och kontrollerar den mot `priceFacts`, som `composition.ts` fyller med `factCatalog(priceFieldsFrom(referenceStore))`. `tariffInForce` ger innehållet för båda modellerna, och `price` och `tariffCoverage` ser på innehållet vilken modell det är.
- **Kontraktet** har `TariffV2Content`, `TariffFactor`, `PriceCondition` och `FactValue`. I svaret har ett steg `code: factor` och faktorns kod, och `facts.used` har uppgifterna.

## Val och avvägningar
- **Modellen syns på innehållet.** `price` ser att det är en `tariff.v2` på att den har `factors`, som en `tariff.v1` aldrig har, eftersom den kontrolleras mot okända fält. Det sparar en parameter genom `TariffPort` och policymodulen. Versionens `calculationModel` styr fortfarande kontrollen, så innehåll av den ena modellen under den andras namn vägras.
- **`prefix` är zontabellen, inte en sorts faktor.** ADR:en nämner `prefix` som en faktorsort för postnummer till zon. Men postnumret finns inte i katalogen, bara `holder.zone`, och det är bara zonen som sparas. Därför har tariffen en zontabell (`zones`) som ger `holder.zone`, och faktorn för zonen är en vanlig `map`.
- **`grid` tar koder, inte band.** Samverkan med ålder går genom en härledd uppgift med `bands` till en åldersgrupp, och sedan `grid` över grupperna. Det håller tabellen läsbar och gör sorterna färre.
- **Saknat värde utan förval är ett fel**, som en okänd självrisk i `tariff.v1`. Med `default` blir det faktorn i stället. Härledda `map` har också förval. Det är så `tariff.v1`:s förvalda rasgrupp blir.
- **`used` har `null` för en uppgift som lästes men inte var känd.** Det kan ha avgjort priset, till exempel genom förvalet, och måste ge samma utfall vid omräkning.
- **`inputHash` för `tariff.v2`** räknas över `used` och inte över art, belopp och självrisk för sig, eftersom de finns i `used` när tariffen läser dem. För `tariff.v1` är hashen oförändrad.
- **Etiketterna är valfria.** Omvandlingen från `tariff.v1` kan inte hitta på text, och kärnan har ingen text för användare. Back office kan fylla i dem i P5.
- **Kontrollen när versionen sparas**, som för `tariff.v1`, och inte först vid granskning. Koder kontrolleras där de är kända: fasta listor, tariffens zoner och härledda koder. Om en ras eller art finns i referensdatan kontrolleras inte än.

## Att känna till
- **Bara uppgifterna från `PriceInput` finns i dag:** art, ras, ålder, försäkringsbelopp, självrisk, liv, termens längd, zon, grupp och kampanjkod. Kastrering, betalningssätt, egna fält och kundens uppgifter samlas i P4. Till dess gäller förvalet, och en faktor utan förval på en sådan uppgift går inte att prissätta.
- **Omräkningen** fungerar som förut, från den sparade `input`. När P4 lägger uppgifterna i `input.facts` sparas de där också.
- **`GET` på tariffen** ger ännu inte de uppgifter tariffen läser. Funktionen `tariffV2Facts` finns, och kopplas in med P4 eller P5.
- **Back office** visar en `tariff.v2` som JSON, eftersom formuläret känner igen `tariff.v1` på fälten.

## Filer
- `modules/pricing-core/src/conditions.ts`, `tariff-v2.ts`, `index.ts`, `fixtures.ts` (`TARIFF_V2`)
- `modules/decisioning/src/index.ts`, `modules/policies/src/index.ts` (typen på porten), `modules/api/src/composition.ts`, `openapi.yaml`, och genererade typer i back office och demon
- Tester: `pricing-core/test/tariff-v2.test.ts`, och i `decisioning`, `api.test.ts` och `policies.test.ts`
