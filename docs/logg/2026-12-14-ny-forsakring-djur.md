# Ny försäkring: djuret väljs inte två gånger (PR #NNN)

**Datum:** 2026-12-14 **ADR:** 0029 **Moduler:** back office

## Vad
I Ny försäkring kom djuret upp två gånger. Steg 1 frågade efter art, ras och födelsedag, och steg 3 bad om djuret igen. Därför valde man ett djur som redan var valt, eller skrev in samma uppgifter en gång till i registreringen. Nu:
- **Kunden och djuret som följde med sidan hoppas över.** Det gäller djurets eller kundens sida, och kunden från en offert. Stegen står som avklarade och kan öppnas i steglistan.
- **Steg 3 väljer själv** kundens enda djur av arten med födelsedagen från steg 1.
- **Registreringen öppnas direkt** om kunden inte har något djur av arten. Den frågar inte igen efter art, födelsedag och ras (om rasen angavs).

## Hur det fungerar
- `sales-logic.ts` har `stepAfter` och `stepBefore`. De går förbi de steg som var givna när sidan öppnades, så länge `stepProblems` inte hittar något i dem. Ett givet djur som redan är försäkrat stannar alltså kvar.
- `animalStepStart` avgör vad steg 3 börjar med: välja, registrera eller låta kundtjänst välja.
- `animalFields` har valet `fromPrice`, som döljer art, födelsedag och ras när rasen redan är angiven. Vid registreringen tas de från prissteget som det ser ut då.

## Val och avvägningar
- **Prissteget behåller art, ras och födelsedag.** Priset ska kunna ges innan något sparas om kunden.
- **Bara ett djur med samma födelsedag väljs självt.** Två syskon ur samma kull är lika, så då väljer kundtjänst.
- **Stegen hoppas över men tas inte bort,** så att man ser att de finns och kan byta kund eller djur.
- **Ändras uppgifterna i prissteget** blir registreringen en ny begäran med en ny idempotensnyckel.

## Filer
- `apps/backoffice/src/sales-logic.ts`, `src/views/policy-issue.ts`, `src/components/animal-fields.ts`, `src/locales/sv.ts`
- Tester: `test/sales-logic.test.ts`, `e2e/policy-issue.spec.ts`, `e2e/applications-groups.spec.ts`
