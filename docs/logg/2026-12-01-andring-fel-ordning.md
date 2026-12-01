# Ändring i fel ordning (PR #210)

**Datum:** 2026-12-01 **ADR:** 0006 (tillägg), 0029, 0030, 0043 **Moduler:** `policies`, `api`

## Vad
En ändring kan nu registreras med en dag före en ändring som redan finns. Förut skrev den över den senare ändringen från sin dag. Nu gäller den fram till den senare ändringens dag, och den senare ändringen läggs om ovanpå och behåller det den ändrade.

## Hur det fungerar
- **`change`** i `policies` hittar de senare ändringar som gäller nu: ändringar med en dag efter den nya, som har aktiva versioner från sin dag.
- **För varje senare ändring** räknas ut vad den ändrade jämfört med versionen före den: försäkringsbelopp, självrisk och livbelopp. Det läggs ovanpå det den nya ändringen satte, och tariffen prissätter resultatet.
  - Varje omlagd ändring blir en ny `TermChange` med nytt nummer, i samma transaktion.
  - `change.rebased` visar vilka som lades om.
- **Versionerna** från den nya dagen ersätts och delas där varje ändring börjar. Varje del följer ändringen som gäller där.
- **Premiejusteringen** räknas per del mot den gamla versionen som delen ligger i.
- **Livförsäkringen** anges uttryckligen på den nya ändringen och de omlagda. `effectiveLife` går igenom ändringarna i nummerordning, och en äldre ändring med lägre nummer kan nu ligga senare i tid. Med livet utskrivet på varje ny ändring tar versionen alltid sitt eget liv.

## Val och avvägningar
- **Lägga om i stället för att neka.** Att neka en ändring före en senare hade tvingat kundtjänst att ta bort och lägga in ändringar i rätt ordning. ADR 0006 sa redan att ändringar kommer i fel ordning och ska hanteras med sammansatta transaktioner.
- **Bara med tariff.** Utan tariff kan Petvold inte veta premien för en omlagd ändring, och då är det bättre att neka än att gissa.
- **Vad en ändring "ändrade"** räknas fram genom att jämföra med versionen före den. En ändring som satte samma värde som innan räknas inte som en ändring av det värdet.

## Att känna till
- **Ändringar bakåt före i dag** nekas fortfarande. Det är ett eget beslut, eftersom det påverkar skador som redan bedömts och fakturor som redan gått ut.
- **`policy.changed`** skickas för den nya ändringen. De omlagda ändringarna syns i transaktionen och i terminens ändringar, och versionerna som ersätts ger `policy.version_superseded` som förut.

## Filer
- `modules/policies/src/index.ts`, `test/policy-service.test.ts`
- `modules/api/openapi.yaml`
- `docs/adr/0006-bitemporala-policyversioner.md`, `docs/funktion/policyer.md`, `docs/roadmap.md`
