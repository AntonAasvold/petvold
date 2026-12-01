# 0006. Bitemporala policyversioner och transaktionslivscykel

- Status: Beslutad
- Datum: 2026-11-14

## Sammanhang

En skada ska prövas mot det som gällde på skadedagen och som var känt vid beslutet. Ändringar kommer i fel ordning.

## Beslut

Policyversioner har giltighetstid och registreringstid. Ändringar går genom livscykeln utkast → initierad → validerad → prissatt → riskbedömd → accepterad → utfärdad. Reversering och sammansatta transaktioner för ändring i fel ordning. Term som egen entitet.

## Konsekvenser

Varje beslut går att återskapa och varje premiedifferens går att spåra. Mer komplex modell än enkla versioner.

## Alternativ

Bara giltighetstid: kan inte svara på vad vi visste vid ett visst tillfälle.

## Tillägg 2026-12-01: ändring i fel ordning

En ändring som registreras med en dag före en senare ändring som redan finns kommer före den. Det byggs så:
- **Den nya ändringen** gäller från sin dag fram till den senare ändringens dag.
- **Varje senare ändring läggs om ovanpå** från sin dag, som en ny ändring i samma transaktion. Den behåller det den själv ändrade, alltså försäkringsbelopp, självrisk och livbelopp jämfört med det som gällde före den. Resten följer den nya ändringen.
- **Tariffen prissätter** varje omlagd ändring. Premiejusteringen räknas dag för dag mot de versioner som ersätts.
- **Versionerna** från den nya dagen ersätts och delas där varje ändring börjar. De gamla finns kvar i registreringstiden, så det som var känt tidigare går att återskapa.
- **Transaktionen** listar de omlagda ändringarna i `change.rebased`.
- **Utan tariff, eller med ett manuellt pris på en senare ändring,** nekas ändringen (`409`). Premien för de senare ändringarna kan då inte räknas fram igen utan att någon anger den.
- **De nya ändringarna anger livförsäkringen uttryckligen,** som ett belopp eller som borttaget, så att en version aldrig tar livet från en ändring som ligger före den i nummer men efter den i tid.

En ändring bakåt före i dag nekas fortfarande.
