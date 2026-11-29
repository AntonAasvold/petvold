# Gemensamma kontraktsdelar (PR #190)

**Datum:** 2026-11-30 **ADR:** 0002, 0011 (tillägg), 0014, 0034 **Moduler:** `api` (kontrakten och kontrollen)

## Vad
`openapi.yaml` och `asyncapi.yaml` använder nu samma byggstenar överallt, och CI stoppar en kopia:
- listor med `limit`, `cursor` och `{ items, nextCursor? }`
- fel som de delade svaren med problem+json
- datum, tidpunkter, marknader, länder och valutor som delade scheman med samma definition i båda kontrakten

`Ref` blev ett beslut, inte ett schema: ett id med prefix är referensen.

## Hur det fungerar
- **`conventionProblems`** i `src/conventions.ts` har fått tre regler:
  - `list`: en `GET` som svarar med `items` ska ta `Limit` och `Cursor` och ha `nextCursor`.
  - `problem`: ett felsvar ska vara ett delat svar, och ett delat svar ska vara problem+json med `Problem`.
  - `value-type`: ett datum, en tidpunkt, en marknad eller en valuta skrivs som `$ref` till det delade schemat. Kontrollen går igenom hela kontraktet, också parametrar och nästlade scheman.
- **`valueTypeProblems`** och **`sharedSchemaProblems`** körs också på `asyncapi.yaml` i `scripts/check-contract.ts`. Den senare jämför definitionerna av `Date`, `DateTime`, `Market` och `Currency` i de två kontrakten, utom beskrivningen.
- **Ändrat i kontrakten:**
  - `openapi.yaml`: 67 datum och tidpunkter och 19 valutor och länder.
  - `asyncapi.yaml`: 23 fält.
  - Ett nytt schema, `Country`.
- **`api-konventioner.md`** har reglerna, märkta **(CI)**.

## Val och avvägningar
- **Mätning före ombyggnad.** Listorna och felsvaren följde redan reglerna överallt. Det som saknades var att CI stoppar en avvikelse. Värdetyperna var det som faktiskt var kopierat.
- **Inget gemensamt `Page`-schema.** OpenAPI 3.1 saknar generiska scheman. Ett `allOf` med ett omslag per lista hade gjort de genererade typerna och felmeddelandena svårare att läsa, utan att ändra vad en klient får. Regeln ger samma garanti.
- **`Country` är skilt från `Market`.** Formatet är detsamma, men landet som utfärdat ett nummer är inte en marknad Petvold säljer i.
- **Inget `Ref`.** Prefixet i id:t säger redan typen, och adressen följer av samlingen. Ett objekt runt id:t hade gjort varje svar större och varje klient mer omständlig. Där typen varierar finns `objectType` bredvid `objectId`.
- **Ett av två kontrakt hade kunnat vara källan** med `$ref` till en gemensam fil. Men kontrollen av anropen och händelserna läser varje kontrakt för sig, och verktygen för AsyncAPI och OpenAPI löser externa referenser olika. Samma definition i båda, jämförd i CI, gav samma resultat utan att röra dem.

## Att känna till
- **Datum i parametrar kontrolleras strängare.** `from`, `to`, `date` och `knownAt` i några listor hade bara `format`. Nu kontrolleras också mönstret. Alla tester går igenom, och det enda som skulle nekas är ett datum i fel form, som redan var fel enligt konventionen.
- **De genererade typerna** i back office och demotjänsten är omgjorda. Typerna är desamma (`string`), med namn i stället för att skrivas ut.

## Filer
- `modules/api/openapi.yaml`, `modules/api/asyncapi.yaml`, `modules/api/src/conventions.ts`, `modules/api/scripts/check-contract.ts`, `modules/api/test/conventions.test.ts`
- `apps/backoffice/src/api/schema.d.ts`, `apps/demo/src/api/schema.d.ts`
- `docs/teknik/api-konventioner.md`, `docs/adr/0011-gemensam-karna.md`, `docs/roadmap.md`
