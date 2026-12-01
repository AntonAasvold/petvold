# En hel kull i ett anrop (PR #209)

**Datum:** 2026-12-01 **ADR:** 0007, 0027, 0029 **Moduler:** `policies`, `api`

## Vad
`POST /v1/litters/{litterId}/policies` försäkrar en hel kull på en gång:
- en policy per valp, med uppfödaren som försäkringstagare
- en ny kullgrupp för policyerna, så att grupprabatten gäller från andra valpen

## Hur det fungerar
- **`PolicyService.issueLitter`** hämtar kullen genom en ny metod på djurporten, `AnimalPort.litter`. Den ger uppfödaren och valparna ur djurregistret.
  - **Valparna:** som förval de som lever på startdagen. En vald valp som har dött är ett fel.
  - **Kontrollen först:** varje valp går genom samma kontroll som ett vanligt tecknande (`planIssue`), utan grupp. Kontrollen säger också om produkten har hälsofrågor eller om valpen redan är försäkrad. Felen samlas, och ett enda fel ger `422` med alla skäl.
  - **Sedan skapas** kullgruppen, och valparna tecknas en i taget med `groupId`. Prissättningen ser då hur många som redan är med i gruppen, och grupprabatten följer prisvillkoren.
- **API:t:** `IssueLitterRequest` har samma fält som ett tecknande, utan djur, försäkringstagare och grupp, men med `animalIds`.

## Val och avvägningar
- **Kontrollera alla, sedan teckna en i taget,** i stället för en transaktion över alla policyer. Lagret tecknar en policy per transaktion, och kontrollen fångar det som kan gå fel. Ett fel som ändå uppstår efter kontrollen, till exempel ett databasfel, lämnar de valpar som redan tecknats i gruppen. Idempotensnyckeln gör att samma anrop inte tecknar dem två gånger.
- **Uppfödaren** som försäkringstagare. Kullen ägs av uppfödaren från födelsedagen (ADR 0027). Vid försäljning tar den nya ägaren över policyn med överlåtelsen (ADR 0029).

## Att känna till
- **Back office** har ingen knapp för det än. Kullens sida kan få en senare.

## Filer
- `modules/policies/src/index.ts`
- `modules/api/src/wiring.ts`, `app.ts`, `openapi.yaml`, `test/policies.test.ts`
- `docs/funktion/policyer.md`, `docs/roadmap.md`
