# Import av befintligt bestånd

Ett bolag som börjar använda Petvold flyttar sitt bestånd från sitt gamla system med filer, en per del (ADR 0049). Filerna prövas först utan att något sparas. En annan person läser sedan in dem. Varje rad behåller det gamla systemets id, och kopplingen till Petvolds id sparas med körningen.

Det här är steg I1: parter och djur. Policyer, betalare, skadehistorik, förbrukat försäkringsbelopp och öppna skador kommer i steg I2 till I4.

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

- **`externalId`** är det gamla systemets id, högst 100 tecken, och unikt inom delen.
- **Marknaden** gäller hela körningen och anges med filerna.
- **En hänvisning** till en annan del görs med dess `externalId`. Raden kan finnas i samma körning eller ha lästs in i en tidigare körning.
- **Ägarens datum** behålls, så att ägarskapet börjar samma dag som i det gamla systemet. Bara den nuvarande ägaren tas med.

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
- ett huvud som säger ett annat antal rader än filen har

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
- **Delarna läses in i ordning:** parter, sedan djur. Varje rad sparas av modulen som äger den, med den som läser in som den som gjorde det.
- **Kopplingen sparas.** Varje rads koppling från `externalId` till Petvolds id sparas med körningen.
- **Resultatet** blir `loaded`, med antalet inlästa rader per del (`parts[].loaded`). Det stäms av mot huvudet.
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

## Gränser

- Alla filer i en körning får vara högst 50 MB tillsammans, och en fil högst 20 000 rader. Ett större bestånd delas i flera körningar.
- Inläsningen görs i samma anrop. Med många rader tar anropet tid.
