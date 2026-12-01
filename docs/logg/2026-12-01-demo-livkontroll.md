# Demotjänsten: kontroll S4 för livskadornas ersättning (PR #199)

**Datum:** 2026-12-01 **ADR:** 0043, 0041 **Moduler:** `api`, `webhooks`, `apps/demo`

## Vad
Händelsen `claim.decided` har nu livets underlag för en livskada: beloppet, djurets ålder och andelen. Demotjänstens nya kontroll S4 räknar om ersättningen från dem och jämför beloppet med policyns livbelopp dagen djuret dog.

## Hur det fungerar
- **Händelsen:** `claimsEventForWebhooks` lägger till `life: { sum, ageYears, valueBp }` från beslutets beräkning. Kontraktet `ClaimDecidedData` har fältet, och webhooks släpper igenom det.
- **S4** i `apps/demo/src/checks.ts`:
  - **Livet på policyn:** följs dag för dag ur `policy.issued` och `policy.renewed` (`startDate`) och `policy.changed` (`from`). En händelse utan `life` betyder inget liv från den dagen. En senare händelse ersätter allt från sin dag.
  - **Dödsdagen** är `treatmentFrom` i `claim.registered`.
  - **Fel som ger utslag:**
    - ett beslut på en livskada utan underlag
    - ett avslag som betalar
    - ingen livförsäkring på dödsdagen
    - ett belopp över policyns
    - en ersättning som inte är beloppet gånger andelen, avrundat en gång halvt uppåt
  - **Ett lägre belopp** godtas, eftersom en höjning i sin karens ger beloppet före.

## Val och avvägningar
- **Underlaget i händelsen** i stället för att demon räknar ut åldern. Demon har inte djurets födelsedag och produktens avtrappning, och kontrollen ska bara använda kontraktet.
- **Policyns belopp som tak, inte exakt.** Händelserna visar inte höjningarnas karens, så ett lägre belopp kan vara rätt.

## Att känna till
- **Äldre `policy.changed`** från före F4d saknar `life` även när policyn hade det. En demo med äldre data kan därför visa "ingen livförsäkring" för en livskada efter en sådan ändring. Med `./reset.sh` finns inga sådana.

## Filer
- `modules/api/src/wiring.ts`, `asyncapi.yaml`, `test/demo-data.test.ts`
- `modules/webhooks/src/index.ts`
- `apps/demo/src/checks.ts`, `texts-sv.ts`, `test/checks.test.ts`
- `docs/teknik/demotjanst.md`, `docs/end-to-end-scenario.md`, ADR 0043
