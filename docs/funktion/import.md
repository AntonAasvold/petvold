# Import av befintligt bestånd

Ett bolag som börjar använda Petvold flyttar sitt bestånd från sitt gamla system med filer, en per del (ADR 0049). Filerna prövas först utan att något sparas. En annan person läser sedan in dem. Varje rad behåller det gamla systemets id, och kopplingen till Petvolds id sparas med körningen.

Alla steg, I1 till I5, är byggda: parter, djur, policyer med sin historik, betalare med öppna fakturor, avslutade skador, förbrukat försäkringsbelopp, öppna självriskperioder och öppna skador, med en ingående verifikation i bokföringen. Filerna har kontrollsummor, och körningen ger en avstämning. Back office har en vy för importer, och demon har [exempelfiler](#exempelfilerna).

## Filerna

En fil per del i formatet JSON Lines: ett JSON-objekt per rad. Första raden är huvudet, med delen och antalet rader som följer:

```json
{"part":"parties","rows":2}
{"externalId":"K-1001","kind":"person","givenName":"Anna","familyName":"Berg","language":"sv","identifiers":[{"type":"personal-number","country":"SE","value":"19800101-1231"}]}
{"externalId":"K-1002","kind":"organization","name":"Bergs Kennel AB","identifiers":[{"type":"organization-number","country":"SE","value":"556677-8899"}]}
```

```json
{"part":"animals","rows":1}
{"externalId":"D-77","species":"dog","breed":"dog-labrador-retriever","sex":"female","neutered":true,"name":"Molly","birthDate":"2021-04-02","identifiers":[{"type":"microchip","value":"752098100777001"}],"owner":{"party":"K-1001","from":"2021-06-01"}}
```

| Del | En rad | Hänvisar till |
| --- | --- | --- |
| `parties` | `ImportPartyRow`: som en registrering av en part (`POST /v1/parties`), utan marknad | – |
| `animals` | `ImportAnimalRow`: som en registrering av ett djur (`POST /v1/animals`), utan marknad. Ägaren anges med partens `externalId` och dagen djuret blev hens. | `parties` |
| `policies` | `ImportPolicyRow`: en policy med första dagen och varje term, med ändringar inom termen, undantag och en uppsägning. Se [Policyer](#policyer). | `animals`, `parties` |
| `payers` | `ImportPayerRow`: ett betalarkonto med vad som är kvar att fakturera av varje policys term och de öppna fakturorna. Se [Betalare](#betalare). | `parties`, `policies` |
| `claim-history` | `ImportClaimHistoryRow`: en avslutad skada som sammanfattning. Se [Skadehistorik](#skadehistorik). | `policies` |
| `limits` | `ImportLimitRow`: vad som är utbetalt av försäkringsbeloppet ett försäkringsår. Se [Förbrukat belopp](#förbrukat-belopp). | `policies` |
| `deductible-periods` | `ImportDeductiblePeriodRow`: en självriskperiod som är öppen. Se [Självriskperioder](#självriskperioder). | `policies`, `claim-history` |
| `claims` | `ImportClaimRow`: en skada som inte är avslutad. Se [Öppna skador](#öppna-skador). | `policies` |

- **`externalId`** är det gamla systemets id, högst 100 tecken, och unikt inom delen.
- **Kontrollsummor** kan stå i huvudet för de delar som har belopp. Se [Kontrollsummor](#kontrollsummor).
- **Marknaden** gäller hela körningen och anges med filerna.
- **En hänvisning** till en annan del görs med dess `externalId`. Raden kan finnas i samma körning eller ha lästs in i en tidigare körning.
- **Ägarens datum** behålls, så att ägarskapet börjar samma dag som i det gamla systemet. Bara den nuvarande ägaren tas med.

## Policyer

En policy tas med sin historik, så att väntetiden och det obrutna skyddet räknas från samma dag som i det gamla systemet:

```json
{"part":"policies","rows":1}
{"externalId":"F-501","animal":"D-77","policyholder":"K-1001","inceptionDate":"2023-01-15","terms":[{"startDate":"2026-01-15","endDate":"2027-01-15","productVersion":"SE-HUND-PLUS@2026.1","vetCare":{"deductible":"standard"},"premium":480000,"riders":[{"description":"Vänster höft","diagnosisCodes":["M16"],"validFrom":"2026-01-15"}],"changes":[{"from":"2026-07-15","vetCare":{"deductible":"high"},"premium":420000}]}]}
```

- **`inceptionDate`** är första dagen för den allra första termen. Den kan ligga före den första termen i filen, om äldre termer inte tas med.
- **`terms`** är termerna i ordning. Varje term börjar den dag den förra slutar (`endDate` räknas inte med). Det gamla systemets produkt anges som den produktversion i Petvold den motsvarar. Valen (`vetCare`) prövas mot produktversionen.
- **`premium`** är termens premie i det gamla systemet, i minsta enhet och utan skatt. Ingen tariff räknar om den. Termen och ändringarna får `pricing: {"source": "import", "from": "policies F-501"}` i stället för tariffens underlag. Därför kommer de inte med när en tariff simuleras mot sparade priser.
- **`changes`** är ändringar av valen inom termen. Varje ändring gäller från sin dag till nästa ändring eller till termens slut, och `premium` är premien för en hel term med de nya valen. Skaderegleringen ser ändringen från dess dag.
- **`riders`** är undantagen för djuret, med diagnoskoder och datum.
- **`cancellation`** anger att policyn är uppsagd, med första dagen den inte gäller och orsaken. En återbetalning gjordes i det gamla systemet, och ingen räknas här.

En inläst policy skickar inga händelser. Ingen bekräftelse skickas, ingen faktura görs och inga webhooks går ut. Termerna och ändringarna sparas med transaktioner som säger att de kommer från importen. När termen förnyas i Petvold görs det som för andra policyer, med tariffen som gäller då.

## Betalare

Ett betalarkonto tas med det som är kvar att fakturera och det som är obetalt:

```json
{"part":"payers","rows":1}
{"externalId":"B-501","party":"K-1001","currency":"SEK","plans":[{"policy":"F-501","invoicedTo":"2027-01-01","premium":15000,"interval":"month"}],"openInvoices":[{"number":"GS-2026-9911","reference":{"type":"ocr","value":"99110000017"},"issueDate":"2026-11-20","dueDate":"2026-12-31","amount":35000}]}
```

- **Betalaren är försäkringstagaren.** Varje policy i `plans` ska ha betalarens part som försäkringstagare, och en policy får bara stå på en rad.
- **`plans`** säger hur långt det gamla systemet har fakturerat varje policy. `invoicedTo` är första dagen som inte är fakturerad och ligger i den term som pågår. `premium` är premien för dagarna därifrån till termens slut, utan skatt. Petvold gör en premieplan för de dagarna med betalningsintervallet, och faktureringen tar dem som vanligt. Inget före `invoicedTo` faktureras igen. En policy som är fakturerad till termens slut lämnas utanför `plans`, och nästa term faktureras när den förnyas.
- **`openInvoices`** är fakturor som inte var betalda i det gamla systemet. De blir kontots ingående balans, med det gamla numret och betalreferensen och med `amount` som det som är kvar att betala. En betalning med referensen hamnar på fakturan. Fakturan har inga rader och tar inget nummer ur Petvolds serie. I `GET /v1/invoices` syns den med `imported`:

```json
{ "id": "inv_7", "number": "GS-2026-9911", "lines": [], "total": 35000, "open": 35000, "status": "open", "imported": { "source": "payers B-501" } }
```

- **Kontot betalar med faktura.** Medgivanden för Autogiro tas inte med i det här steget. När kontot har ett medgivande väljs betalsättet om (`POST /v1/payer-accounts/{id}/payment-method-changes`).
- **Påminnelser** går ut för en importerad faktura som för andra. Den har inga rader, så en obetald importerad faktura leder inte till att någon policy sägs upp. Det görs för hand om det behövs.
- Ingenting bokförs när betalaren läses in. Den ingående verifikationen kommer i steg I4.

## Skadehistorik

En skada som är avslutad i det gamla systemet tas med som en sammanfattning:

```json
{"part":"claim-history","rows":1}
{"externalId":"S-42","policy":"F-501","claimNo":"GS-2026-0042","treatmentFrom":"2026-10-01","diagnosisCode":"ORA-OTIT","currency":"SEK","claimed":400000,"paid":150000,"outcome":"partial","decidedOn":"2026-10-10"}
```

- **Det är historik, inget beslut.** Skadan bedöms aldrig igen, och motorn räknar inte om den.
- **Djuret är policyns.** Policyn ska ha gällt den dag behandlingen började, och valutan ska vara policyns.
- **`paid`** är högst `claimed`, och 0 när skadan är avvisad (`rejected`) eller återtagen (`withdrawn`).
- **Handläggaren ser historiken** med `GET /v1/claim-history?animalId=…` eller `?policyId=…`, med rättigheten `claims:read`. En roll bunden till en klinik ser ingen historik, eftersom kliniken inte skickade skadorna.

```json
{ "items": [{ "id": "chx_1", "policyId": "pol_7", "animalId": "ani_3", "claimNo": "GS-2026-0042", "treatmentFrom": "2026-10-01", "diagnosisCode": "ORA-OTIT", "currency": "SEK", "claimed": 400000, "paid": 150000, "outcome": "partial", "decidedOn": "2026-10-10", "source": "claim-history S-42", "importedBy": "migrering-b@bolaget.se", "importedAt": "2026-12-21T10:00:00.000Z", "market": "SE" }] }
```

Utbetalningarna i historiken räknas inte av försäkringsbeloppet. Det gör raderna i `limits`.

## Förbrukat belopp

Det som det gamla systemet har betalat ut av försäkringsbeloppet för veterinärvård ett försäkringsår tas med som en ingående balans:

```json
{"part":"limits","rows":1}
{"externalId":"L-1","policy":"F-501","policyYearStart":"2026-01-15","currency":"SEK","amount":1500000}
```

- **`policyYearStart`** är första dagen i en av policyns termer.
- **`amount`** räknas som förbrukat tillsammans med det Petvold betalar ut. Om försäkringsbeloppet är 6 000 000 öre och 1 500 000 öre är betalt i det gamla systemet, är 4 500 000 öre kvar för en ny skada samma år.
- **Ett försäkringsår har en balans.** En andra rad för samma policy och år är ett fel.
- **Beloppet** får inte vara större än försäkringsbeloppet.

Ett tidigare år behöver bara tas med om en skada från det året kan bedömas i Petvold.

## Självriskperioder

En självriskperiod som är öppen i det gamla systemet tas med, så att kunden inte betalar den fasta självrisken två gånger:

```json
{"part":"deductible-periods","rows":1}
{"externalId":"P-1","policy":"F-501","openedBy":"S-42","diagnosisGroup":"ora","validFrom":"2026-10-01","validTo":"2027-02-03","fixed":200000}
```

- **`openedBy`** är skadan som öppnade perioden, i delen `claim-history` och på samma policy.
- **`diagnosisGroup`** är en diagnosgrupp i produktens skaderegler, eller `*` för hela försäkringsåret.
- **`validTo`** räknas inte med. **`fixed`** är den fasta självrisk som perioden öppnades med.
- **Perioden hör till policyns obrutna skydd** (ADR 0044), som en period som Petvold öppnat. En ny skada i samma grupp inom perioden får ingen ny fast självrisk.
- Två perioder för samma djur och grupp får inte gälla samma dagar.

## Öppna skador

En skada som inte är avslutad i det gamla systemet blir en skada i Petvold som väntar på en handläggare:

```json
{"part":"claims","rows":1}
{"externalId":"S-77","policy":"F-501","claimNo":"GS-2026-0077","currency":"SEK","treatmentFrom":"2026-11-02","treatmentTo":"2026-11-02","diagnosisCode":"ORA-OTIT","lines":[{"description":"Undersökning","category":"examination","amount":65000},{"description":"Öronspolning","category":"medication","amount":335000}],"receivedAt":"2026-11-03T08:00:00.000Z","basisCompleteAt":"2026-11-10T08:00:00.000Z","reserve":150000,"attachments":[{"kind":"invoice","mediaType":"application/pdf","size":52000,"sha256":"…","url":"urn:gamlaarkivet:S-77-1"}]}
```

- **Kanalen är `import`.** Skadan bedöms inte när den läses in, och inget skickas. Den hamnar i kön `awaiting-decision`, och det första beslutet tas alltid av en person.
- **Skadenumret** är det gamla numret om det är ledigt, annars nästa i Petvolds serie. Det gamla numret sparas alltid i `imported.claimNo`, och `GET /v1/claims?claimNo=…` hittar skadan med båda.
- **Fristen** för ersättning räknas från `basisCompleteAt`, när underlaget blev komplett i det gamla systemet. Om underlaget inte var komplett utelämnas fältet. Handläggaren begär då det som saknas i Petvold, och fram till dess räknas fristen från `receivedAt`.
- **Reserven** (`reserve`) är den som det gamla systemet hade för skadan. Den bokförs i skadereskontran och släpps av det första beslutet, som för andra skador.
- **Bilagorna** är referenser till bolagets arkiv, med typ, storlek, sha256 och adress, som när en bilaga läggs till. Petvold sparar aldrig filen.
- **Djuret och valutan** är policyns. Policyn ska ha gällt den dag behandlingen började.

En importerad skada visas med `imported`:

```json
{ "id": "clm_9", "claimNo": "GS-2026-0077", "channel": "import", "basisCompleteAt": "2026-11-10T08:00:00.000Z", "imported": { "source": "claims S-77", "claimNo": "GS-2026-0077", "basisCompleteAt": "2026-11-10T08:00:00.000Z" } }
```

Kanalen går inte att rätta bort, och en skada som anmäls i Petvold kan inte få kanalen `import`.

## Bokföringen

När en körning har lästs in, eller har stoppat efter en del rader, bokförs en ingående verifikation per valuta:
- **Vad den tar med:** de öppna fakturorna på betalarkontona som körningen läste in, som premiefordran per betalarkonto, mot kontot `opening-balance`.
- **När en betalning kommer in** på en sådan faktura minskar premiefordran som vanligt.
- **Bara en gång.** Verifikationen bokförs en gång per körning och valuta, och en körning utan öppna fakturor bokför inget.
- **Hitta den:** `GET /v1/verifications?objectId=<importens id>`.

| Debet | Kredit |
| --- | --- |
| Premiefordran (betalaren), per betalarkonto | Ingående balans (`opening-balance`) |

Reserverna för öppna skador finns i skadereskontran och kommer inte med i verifikationen. Petvolds bokföring bokför inga reserver, inte heller för skador som anmäls i Petvold. Inga premier eller utbetalningar bokförs på nytt.

## Kontrollsummor

Huvudet kan ha kontrollsummor för en del med belopp: mått, valuta och summan i minsta enhet. Det gamla systemet räknar dem när filen tas ut:

```json
{"part":"policies","rows":3,"totals":{"premium":{"SEK":1260000}}}
```

| Del | Mått | Vad som summeras |
| --- | --- | --- |
| `policies` | `premium` | Premien som policyn slutar med: sista termens premie, efter den sista ändringen inom termen |
| `payers` | `openInvoices` | De öppna fakturornas belopp |
| `claim-history` | `paid` | Det utbetalda |
| `limits` | `consumed` | Det förbrukade beloppet |
| `claims` | `reserve` | Reserven |

- **Stämmer en kontrollsumma inte** med raderna blir körningen `invalid`, med felet på rad 1. Den kan då inte läsas in.
- **Ett mått som delen inte har** är också ett fel.
- **Utan kontrollsummor** räknas bara raderna. Summorna i filen visas ändå i avstämningen.

## Avstämning

Körningen har en avstämning (`reconciliation`), en rad per del, mått och valuta:

```json
{ "part": "claims", "measure": "reserve", "currency": "SEK", "declared": 255000, "inFile": 255000, "stored": 255000 }
```

- **`declared`** är kontrollsumman i huvudet. Den saknas om huvudet inte har någon.
- **`inFile`** är vad raderna summerar till.
- **`stored`** finns när körningen är `loaded` eller `failed`. Det är vad Petvold har sparat för filens rader, de som lästes in nu och de som lästes in förut. Varje modul läser tillbaka det från sitt eget lager:
  - premien från policyn
  - fakturornas belopp från betalarkontot
  - det utbetalda från historiken
  - balansen från skadereskontran
  - den reserv skadan har kvar

  Om en skada redan har fått ett beslut är reserven släppt. Då skiljer sig `stored` från filen, och det är rätt.
- **Avstämningen sparas** med körningen. I back office kan den hämtas som en CSV-fil.

## Pröva

`POST /v1/imports` tar filerna som `multipart/form-data`, med marknaden i fältet `market` och en fil per del i ett fält med delens namn.

```bash
curl -X POST https://petvold.bolaget.se/v1/imports \
  -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: flytt-2027-01-omg-1" \
  -F market=SE -F parties=@parties.jsonl -F animals=@animals.jsonl
```

Varje rad prövas mot sitt schema i kontraktet och sedan av modulen som äger den, precis som vid en registrering, men utan att något sparas. Prövningen tittar också efter:
- ett id-nummer som redan finns i Petvold, eller som står på två rader i filen
- en ägare som inte finns i delen `parties`, och inte heller har lästs in förut
- termer som inte följer på varandra, val som produktversionen inte har, och ett djur som har en annan policy samma tid, i Petvold eller i filen
- en betalare som inte är försäkringstagaren, ett betalarkonto som redan finns, och en betalreferens som redan används
- en skada, ett försäkringsår eller en självriskperiod som policyn inte gällde för, en diagnosgrupp som reglerna saknar, och en balans eller period som redan finns
- en öppen skada med ett skadenummer som står på två rader, en tid som inte stämmer eller en bilaga utan giltig referens
- ett huvud som säger ett annat antal rader än filen har, eller en kontrollsumma som inte stämmer

Körningen sparas med filerna och blir `validated` om inget är fel, annars `invalid` med felen per rad:

```json
{
  "id": "imp_3f2a",
  "market": "SE",
  "status": "invalid",
  "parts": [
    { "part": "parties", "rows": 2, "new": 2, "unchanged": 0 },
    { "part": "animals", "rows": 1, "new": 1, "unchanged": 0 }
  ],
  "problems": [{ "part": "animals", "line": 2, "externalId": "D-77", "message": "The owner K-9999 is not in the parties part, nor loaded before" }],
  "problemCount": 1,
  "createdBy": "migrering-a@bolaget.se",
  "createdAt": "2026-12-20T10:00:00.000Z"
}
```

Rad 1 är huvudet. Högst 500 fel visas, och `problemCount` säger hur många de var.

## Läsa in

`POST /v1/imports/{id}/loads` läser in en körning som är `validated`.
- **Fyra ögon.** Den som prövade filerna kan inte läsa in dem, och får `403`.
- **Prövas igen.** Filerna prövas mot det som finns i Petvold just då. Ett nytt fel gör körningen `invalid`, och inget läses in.
- **Delarna läses in i ordning:** parter, djur, policyer, betalare, skadehistorik, förbrukat belopp, självriskperioder och öppna skador. Varje rad sparas av modulen som äger den, med den som läser in som den som gjorde det.
- **Kopplingen sparas.** Varje rads koppling från `externalId` till Petvolds id sparas med körningen.
- **Resultatet** blir `loaded`, med antalet inlästa rader per del (`parts[].loaded`) och avstämningen läst tillbaka från modulerna (`reconciliation[].stored`).
- **Om en rad inte går att spara** blir körningen `failed`, med raden i `failure`. Raderna före den är inlästa, och en ny körning med samma filer hoppar över dem.

## Köra igen

En rad som redan har lästs in med samma innehåll räknas som `unchanged` och hoppas över. Samma filer kan alltså läsas in igen, och en flytt kan göras i omgångar.

En rad som har lästs in med annat innehåll är ett fel. Ändringar görs med de vanliga anropen i Petvold, inte med en ny import.

## Behörighet

| Rättighet | Ger rätt att |
| --- | --- |
| `imports:read` | Se körningarna och deras fel (`GET /v1/imports`, `GET /v1/imports/{id}`) |
| `imports:run` | Pröva filer, och läsa in en körning som någon annan prövat |

Ingen standardroll har rättigheterna. Bolaget lägger till en roll för flytten, till exempel `migration`, och tar bort den efteråt ([Ändra roller](behorighet.md#ändra-roller-och-gränser-via-api)):

```json
{ "migration": { "permissions": ["imports:read", "imports:run"] } }
```

En roll bunden till en klinik, försäkringar eller en kund kan inte importera. Anroparen ser bara körningar i sina marknader.

## I back office

Under *Drift › Importer* finns körningarna, nyast först, för den som har `imports:read`.
- **Pröva filer:** den som har `imports:run` väljer marknaden och en fil per del och prövar dem. Körningen öppnas sedan.
- **Körningen** visar:
  - delarna med rader, nya, inlästa förut och inlästa nu
  - avstämningen med huvudet, raderna och det Petvold har sparat, och om de stämmer
  - felen per rad
- **Läs in** visas när körningen är `validated`, men inte för den som prövade den: fyra ögon.
- **Hämta avstämningen** ger en CSV-fil med belopp i minsta enhet, en rad per del, mått och valuta.

## Exempelfilerna

`modules/api/seed/import-example/` har en fil per del: tre kunder med var sin hund, policyer med historik, betalare med öppna fakturor, skadehistorik, ett förbrukat belopp, en självriskperiod och två öppna skador. Alla huvuden har kontrollsummor. Filerna går att läsa in i dev-servern och i [demon](../teknik/demo.md#importera-exempelfilerna), med `dev-all` som prövar och `dev-all-2` som läser in. Exempeldatan där har rollen `migration`.

Termerna löper till hösten 2027. Efter det behöver datumen i filerna flyttas fram.

## Gränser

- Alla filer i en körning får vara högst 50 MB tillsammans, och en fil högst 20 000 rader. Ett större bestånd delas i flera körningar.
- Inläsningen görs i samma anrop. Med många rader tar anropet tid.
