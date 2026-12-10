# Ny produkt i back office (PR #216)

**Datum:** 2026-12-08 **ADR:** 0021, 0023, 0035 **Moduler:** back office

## Vad
En produkt kan börjas från tomt i back office. Tidigare gick det bara att kopiera en version av en produkt som redan fanns.

## Hur det fungerar
- **Listan** (`pv-products` i `views/catalog-views.ts`) har knappen **Ny produkt** för den som har `catalog:write`. Koden kontrolleras med `newProductCodeProblem` i `catalog-logic.ts` mot API:ts mönster och mot produkterna i listan, och sedan öppnas `/products/{kod}`.
- **Produktens sida** läser versionerna med `GET /v1/products/{kod}/versions`, som ger en tom lista för en kod utan versioner. `pv-versions-panel` visar då kortet "Inga versioner än" och **Skriv den första versionen**.
- **Det tomma formuläret** kommer från adapterns nya `blank()`, som för en produkt är `{}`. Produktformuläret fyller i förvalen och visar vad som saknas. Det första utkastet sparas med samma `POST /v1/products/{kod}/versions` som andra utkast.

## Val och avvägningar
- **Ingen ändring i API:t.** En produkt finns när den har en version, så "ny produkt" är bara ett första utkast med en ny kod. Ett eget anrop för att skapa en tom produkt skulle ge produkter utan innehåll.
- **Koden väljs i listan, innehållet på produktens sida.** Då används versionspanelen, med formulär, JSON och fyra ögon, och inget nytt formulär behövs.
- **Formuläret öppnas inte av sig självt** när en produkt saknar versioner. `me` kan komma efter att versionerna lästs, och en felskriven adress ska inte öppna ett formulär.

## Att känna till
- En kod som bara finns på en sida, utan sparat utkast, syns inte i listan. Ingenting finns kvar om man går därifrån.
- Regelserier kan fortfarande inte börjas i back office. Där avgör beräkningsmodellen innehållet, så en ny serie behöver ett val av sort och ett tomt innehåll per sort.

## Filer
- `apps/backoffice/src/views/catalog-views.ts`
- `apps/backoffice/src/components/versions-panel.ts`
- `apps/backoffice/src/catalog-logic.ts`, `apps/backoffice/test/catalog-logic.test.ts`
- `apps/backoffice/src/locales/sv.ts`
- `docs/funktion/backoffice.md`
