# Simulering av tariffer och prisvillkor mot sparade priser (PR #239)

**Datum:** 2026-12-18 **ADR:** 0018, 0030, 0045 **Moduler:** `pricing-core`, `policies`, `api`, back office

## Vad
En tariff eller prisvillkor, vanligtvis ett utkast, kan prövas mot de priser som sparats på termer och ändringar som börjar i en period. Svaret visar hur många priser som ändras eller inte går att räkna ut, och årspremierna per valuta före och efter. Det går att göra både i API:t och i back office.

## Hur det fungerar
- **Anropet** är samma som för skaderegler: `POST /v1/rule-sets/{serie}/versions/{v}/simulations` i `app.ts`. Seriens sort (`seriesKindOf`) avgör vägen. Skaderegler går som förut, men svaret har nu `kind: "claims"`. Teckningsregler svarar `422`.
- **Perioden** kommer som tidpunkter. `firstDayFrom` gör om dem till dagar: den första dag vars början, kl. 00:00 UTC, ligger på eller efter tidpunkten. Back office skickar hela dagar, så det blir samma dagar som där valts.
- **Priserna:** `PolicyService.pricesForSimulation(from, to)` frågar porten `startingBetween` efter policyer med en nuvarande version som gäller från en dag i perioden. Det blir en version per term och per ändring. Därefter tar den `pricing` från varje term och ändring som börjar i perioden. Postgres läser `policies.policy_version`, och minnesbutiken filtrerar sina versioner.
- **Versionerna:** API-lagret samlar referenserna (`result.tariff` och `result.priceTerms`) och hämtar innehållet från `decisioning.get`. Ingen modul läser den andras tabeller.
- **Räkningen:** `simulatePrices` i `pricing-core/src/simulate.ts` är ren. Den behåller bara priser från den serie som prövas, och ersätter versionen av samma sort med den som prövas. Sedan anropar den `price` med det sparade underlaget, där zonen står i stället för postnumret. Ett `PricingError` blir `failed` med skälet och stoppar inte resten.

## Val och avvägningar
- **Samma anrop, svaret skiljs med `kind`.** Anropet fanns redan och svarade `422` för tariffer i väntan på det här. Kontraktet har `oneOf` med `discriminator`, så att genererade typer kan skilja svaren åt. `kind` i skadornas svar är ett nytt fält i ett svar, inte i en förfrågan, så befintliga klienter påverkas inte.
- **Prisets startdag, inte när priset räknades.** En förnyelse prissätts ofta 45 dagar före start. Den som ändrar en tariff från ett datum vill se termerna som börjar då.
- **Den andra sorten ligger kvar.** När en tariff prövas räknas prisvillkoren med den version priset hade, och tvärtom. Så syns bara effekten av versionen som prövas.
- **Manuella priser räknas om men märks.** Premien som debiteras står kvar, på samma sätt som ett skadebeslut som avvek från förslaget behåller sitt utfall. Summorna gäller de uträknade priserna, så att de går att jämföra.
- **Jämför årspremien.** Termer har olika längd, så summorna gäller premien per år. Ett pris räknas som ändrat också om premien för termen ändras.
- **Inget tak på antalet priser.** Skadorna har ett tak på 5 000 beslut. Priserna hämtas policy för policy, och för stora installationer behövs en fråga som bara hämtar priserna. Det tas när det behövs.

## Att känna till
- **Uppgifter som priset inte läste sparades inte** (ADR 0045). Den publicerade `tariff.v2` för Hund Extra läser kastrering. Prövad mot priser från `tariff.v1` ser den därför kastreringen som okänd och ger samma pris.
- **Bara termer och ändringar med `pricing`.** En produkt utan tariff och priser som angetts av anroparen saknar underlag och tas inte med.
- **Back office:** kortet väljer rubrik och text efter versionens `calculationModel` (`seriesSimulation`). För teckningsregler visas inget kort.

## Filer
- `modules/pricing-core/src/simulate.ts`, `modules/pricing-core/test/simulate.test.ts`
- `modules/policies/src/index.ts` (`pricesForSimulation`, `startingBetween`), `modules/policies/src/postgres.ts`, `modules/policies/test-suites/policy-store.ts`
- `modules/api/src/app.ts` (anropet och `firstDayFrom`), `modules/api/openapi.yaml` (`PriceSimulationResult`), `modules/api/test/price-simulation.test.ts`
- `apps/backoffice/src/components/rule-simulation.ts`, `apps/backoffice/src/simulation-logic.ts`
