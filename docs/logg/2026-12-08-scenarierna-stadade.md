# Scenarierna städade (PR #215)

**Datum:** 2026-12-08 **ADR:** 0042, 0044, 0006 **Moduler:** inga, bara dokumentation

## Vad
`docs/end-to-end-scenario.md` följer det som byggts sedan 30 november, och tabellerna visas rätt.

## Hur det fungerar
- **Scenario 3:** steg 11 stod efter en tom rad och föll ur tabellen. Ett nytt steg 12 visar en behandling över förnyelsen (ADR 0044).
- **Scenario 4:** steg 1b visar en ändring före en senare ändring (`change.rebased`).
- **Autogiro** ligger efter scenario 6 och heter fortfarande 6b, så att hänvisningen i status stämmer. Varianten om obetald premie i scenario 6 hette också 6b och heter nu "Variant, obetald premie".
- **Det som saknas i gränssnittet** är räknat igen: back office använder inte 31 av 211 operationer. Kull i ett anrop finns i API:t, och Autogiro är byggt utom filerna och rapporterna, som låtsasbanken sköter i demon.

## Val och avvägningar
Räkningen jämför operationerna i `apps/backoffice/src/api/schema.d.ts` med anropen `api.GET/POST/PUT/PATCH/DELETE` i back office. Ett anrop med en variabel som adress räknas inte, så siffran kan vara något för hög.

## Att känna till
Stegen för ADR 0044 och ändring i fel ordning bygger på `docs/funktion/` och är inte prövade för hand än.

## Filer
- `docs/end-to-end-scenario.md`
