# Offerter

En offert är ett skriftligt erbjudande till någon som ännu inte är kund: en produkt med valda villkor och ett pris som gäller en tid. Beslutet bakom finns i ADR 0047.

*Läge:* offerten, priset som gäller till sista dagen, API:t, händelserna och körningen som avslutar gamla offerter är byggda (O1), liksom PDF:en och länken som gäller lika länge som offerten (O2), mejlet som ett meddelande (O3), att teckna från offerten (O4), gallringen och raderingen (O5) och back office (O6). Se [Back office](backoffice.md#offerter).

## Vad en offert innehåller

| Del | Betyder |
| --- | --- |
| Produkt och val | Marknad, produktversion, startdag, försäkringsbelopp, självrisk, livbelopp, kampanjkod och betalningsintervall |
| Djuret | Art, ras, födelsedag och valfritt namn, som kundtjänst fick dem. Djuret registreras inte. |
| Priset | Hela prisberäkningen med tariffens och prisvillkorens versioner och `inputHash`, som en prisuppgift (se [Pris](pris.md)). Zonen sparas, aldrig postnumret. |
| Mottagaren | En part (`partyId`), vars adress ger zonen, eller namn, e-postadress och språk för någon som inte är kund |
| `requestedVia` | Hur personen bad om offerten: `phone`, `email`, `web` eller `other`. Det är grunden för att spara uppgifterna (GDPR artikel 6.1 b). |
| `validUntil` | Sista dagen priset gäller: dagen offerten görs plus produktens `policy.offerValidDays` |
| `hasUnderwriting` | Produkten har hälsofrågor. De besvaras när kunden tecknar, och svaren kan ge förbehåll eller avslag. |
| `status` | `open`, `accepted`, `expired` eller `withdrawn`. Ett slut sparas med vem, när och skäl. |
| `erasure` | Finns när personuppgifterna är raderade: grund, skäl, vem och när (se [Gallring och radering](#gallring-och-radering)) |

**Priset räknas som en prisuppgift.** Offerten använder samma kontroller och samma tariff som `POST /v1/quotes`. En produkt utan tariff kan inte få en offert (`409`), eftersom dess premie sätts för hand.

**Språket** är ett av marknadens språk. Utan språk används marknadens första, till exempel `sv` i Sverige.

## Produktens inställning

| Inställning | Förval | Gränser | Betyder |
| --- | --- | --- | --- |
| `policy.offerValidDays` | 30 | 1–90 | Dagar priset i en offert gäller, räknat från dagen offerten görs |

Den sätts i produktversionen som de andra inställningarna under `policy` (se [Produktkonfiguration](produktkonfiguration.md)). I back office heter fältet **Dagar en offert gäller**.

## API

| Anrop | Rättighet | Gör |
| --- | --- | --- |
| `POST /v1/offers` | `offers:write` | Gör offerten, sparar priset och gör PDF:en |
| `GET /v1/offers?status=&email=&partyId=&from=&market=` | `offers:read` | Offerter, äldsta först. `email` hittar en persons offerter oavsett versaler, `partyId` en kunds och `from` de som gjorts från en dag. |
| `GET /v1/offers/{id}` | `offers:read` | En offert |
| `POST /v1/offers/{id}/withdrawals` | `offers:write` | Drar tillbaka en öppen offert, med skäl |
| `POST /v1/offers/{id}/party-links` | `offers:write` och `parties:read` | Knyter en öppen offert till en identifierad kund, med skäl |
| `POST /v1/policies`, `POST /v1/applications` med `offerId` | som förut | Tecknar från offerten |
| `POST /v1/offers/{id}/documents` | `offers:write` | Gör offertens PDF, till exempel om den inte kunde göras med offerten |
| `POST /v1/offers/{id}/erasures` | `parties:erase` | Raderar offertens personuppgifter när personen begär det, med skäl |
| `POST /v1/offer-expiry-runs` | `policies:renew` | Avslutar öppna offerter vars sista dag passerat |

Rollerna `policy-registrar` och `underwriter` har `offers:read` och `offers:write`. En roll som är bunden till en klinik eller till policyer gör och ser inga offerter, eftersom offerterna har namn och e-postadresser till personer som inte är kunder.

### Exempel

En offert till någon som ringt, med postnumret för zonen:

```http
POST /v1/offers
Idempotency-Key: 6c1d0b6e-offer-1

{
  "market": "SE",
  "productVersion": "SE-HUND-VV-LIV@2026.2",
  "startDate": "2026-12-01",
  "animal": { "species": "dog", "breed": "dog-labrador-retriever", "birthDate": "2024-03-01", "name": "Rex" },
  "postalCode": "111 22",
  "vetCare": { "annualLimit": 6000000, "deductible": "standard" },
  "paymentInterval": "month",
  "recipient": { "name": "Eva Ek", "email": "eva@example.test" },
  "requestedVia": "phone"
}
```

Svaret (förkortat):

```json
{
  "id": "ofr_8f2k1",
  "status": "open",
  "validUntil": "2026-12-15",
  "premium": { "amount": 256500, "currency": "SEK" },
  "price": { "annualPremium": 256500, "facts": { "zone": "city", "ageYears": 2 }, "inputHash": "…" },
  "recipient": { "name": "Eva Ek", "email": "eva@example.test", "language": "sv" },
  "requestedVia": "phone",
  "hasUnderwriting": true
}
```

Till en befintlig kund ges `"recipient": { "partyId": "pty_anna" }` och inget postnummer. Kundens adress ger zonen.

Dra tillbaka:

```http
POST /v1/offers/ofr_8f2k1/withdrawals

{ "reason": "Kunden valde en annan produkt" }
```

## PDF och länk

**PDF:en görs när offerten skapas**, med mallen `offer` på mottagarens språk. Den visar:

- offertnumret, premien per år och för första perioden, hur kunden betalar och sista dagen priset gäller
- produkten med försäkringsbelopp, självrisk, karenstid, livförsäkring och kampanjkod
- djuret med namn, art, ras och födelsedag
- om produkten har hälsofrågor, och att svaren kan ge undantag eller avslag
- att inget tecknas förrän kunden säger ja
- produktversionens dokument (villkor, förköpsinformation och faktablad) på mottagarens språk, med adress och kontrollsumma (ADR 0032).

Namnen på mottagaren, djuret, produkten, arten och rasen läses när PDF:en görs och sparas inte som data i dokumentet. Avsändaren är bolagets text `sender` från [Meddelanden](meddelanden.md). Postnumret finns inte med.

**Svaret** på `POST /v1/offers` har `documents` med PDF:ens id och kontrollsumma. Kan PDF:en inte göras sparas offerten ändå, och `pdfProblem` säger varför: `unavailable` utan Gotenberg (`PETVOLD_GOTENBERG_URL`), `failed` om Gotenberg inte svarade. `POST /v1/offers/{id}/documents` gör PDF:en senare, så länge offerten är öppen. `GET /v1/offers/{id}` har också `documents`, men listan över offerter har det inte.

**Länken:** dokumentet har `customerLinksUntil`, slutet av offertens sista dag i marknadens tid. En kundlänk (`POST /v1/documents/{id}/links` med `audience: customer`) får gälla så länge, till exempel 30 dagar, i stället för högst sju. När offerten går ut eller dras tillbaka spärrar reläet alla länkar till dess PDF:er. En länk som redan gått ut lämnas som den är.

**Vem som ser PDF:en:** den som har `offers:read` och ser offerten. En kundlänk kräver dessutom `documents:share`.

```http
POST /v1/documents/doc_7q2/links

{ "audience": "customer", "seconds": 2592000 }
```

Svaret har adressen `https://…/d/lnk_….…`, som gäller i 30 dagar om offerten gäller så länge.

## Mejlet

**Petvold skickar inga mejl själv** (ADR 0047). När offerten skapas gör reläet ett [meddelande](meddelanden.md) av typen `offer`, och bolagets dokumentsystem skickar mejlet som för andra meddelanden:

1. **Meddelandet** har `offerId` och offertens språk, och om offerten gjordes till en kund också `recipientPartyId`. Det har inga namn och ingen e-postadress, så gallringen av offerten räcker (O5). Dokumentet är alltid offertens PDF (`documentMaker: petvold`), också när bolaget gör sina andra brev själv.
2. **PDF:en** blir meddelandets dokument, vilken av dem som än blir klar först. `notice.document_made` säger att den finns. Görs PDF:en senare med `POST /v1/offers/{id}/documents` blir den meddelandets dokument då.
3. **Dokumentsystemet** läser namn, e-postadress och status från `GET /v1/offers/{id}`. Rollen `document-service` har `offers:read` för det. En offert som inte längre är `open` skickas inte. Systemet rapporterar då att utskicket misslyckades.
4. **Länken** i mejlet görs med `POST /v1/documents/{id}/links` och `audience: customer`. Den får gälla till slutet av offertens sista dag. Petvold sparar inte adressen.
5. **Utskicket** rapporteras med `POST /v1/notices/{id}/deliveries` och `channel: email`.

```http
GET /v1/notices?offerId=ofr_9k2…

{ "items": [{ "id": "ntc_4m1…", "type": "offer", "offerId": "ofr_9k2…", "language": "sv",
  "documentMaker": "petvold", "document": { "id": "doc_7q2…", "sha256": "f42e…" }, "status": "pending", … }] }
```

Bolaget kan stänga av typen `offer` i [inställningarna](meddelanden.md#bolagets-inställningar) om det skickar offerter på annat sätt. Offerten och PDF:en görs ändå.

**I demotjänsten** spelar brevlådan dokumentsystemet och visar mejlet (se [Demotjänsten](../teknik/demotjanst.md#brevlådan)).

## Teckna från offerten

Kunden ringer tillbaka och vill teckna. Kundtjänst hittar eller registrerar kunden och djuret, och tecknar som vanligt med `offerId` (`POST /v1/policies`, eller `POST /v1/applications` för en produkt med hälsofrågor). Kundens godkännande krävs som annars.

**Offertens premie gäller** när allt detta stämmer:

- offerten är `open` och det är senast `validUntil` i marknadens tid
- produktversionen är densamma
- valen är desamma: försäkringsbelopp, självrisk, livbelopp och kampanjkod
- det registrerade djuret har samma art, ras och födelsedag som i offerten
- kundens adress ger samma zon
- policyn går inte med i en grupp.

Startdagen får flyttas inom produktens gräns, och premien gäller ändå. Det gäller också om djuret hunnit fylla år, så att tariffen i dag ger ett annat pris. Premien sparas då som ett manuellt pris med skälet `The offer's price (ofr_…)`, och tariffens pris sparas bredvid, som för andra manuella priser ([Pris](pris.md)). Det kräver inte rättigheten `policies:price-override`.

**Stämmer något inte** räknar tariffen priset, och policyn tecknas till det. Tecknandets transaktion, eller ansökan, säger varför i `offer.differences`: `product-version`, `choices`, `animal`, `zone`, `group` eller `facts`. Med `facts` har en uppgift som offertens pris läste fått ett annat värde (ADR 0045), till exempel om djuret är kastrerat. Offerten tar uppgifter i `facts` som prisindikationen.

```http
POST /v1/policies
Idempotency-Key: 3f8e-take-offer

{ "market": "SE", "animalId": "ani_7k…", "policyholderPartyId": "pty_4m…", "productVersion": "SE-HUND-VV-LIV@2026.2",
  "startDate": "2026-12-15", "vetCare": { "annualLimit": 6000000, "deductible": "standard" },
  "acceptance": { "channel": "phone", "acceptedAt": "2026-12-03T10:12:00Z" }, "offerId": "ofr_9k2…" }
```

Svaret är policyn med `offerId`. I historiken (`GET /v1/policies/{id}/history`) har tecknandets transaktion `issue.offer`, till exempel `{ "offerId": "ofr_9k2…", "priceHeld": true }`. Betalningsintervallet blir offertens om det inte anges.

**Offerten antas** i samma transaktion som policyn eller ansökan, och bara en gång. Den får status `accepted`, och `end` har kunden (`partyId`) och vad den blev (`acceptedAs`: `policyId`, `applicationId` eller båda). En ansökan antar offerten vad den än leder till, och en ansökan som en person prövar behåller offertens premie. Policyn som utfärdas senare har också `offerId`.

**Fel:**
- `409` om offerten inte är öppen eller dess sista dag har passerat
- `422` om offerten inte finns i marknaden, om den gäller en annan kund, eller om `premium` också anges.

## Knyta offerten till en kund

En offert till någon som inte är kund knyts aldrig till en kund bara för att e-postadressen är densamma. Två personer kan dela en adress. När kundtjänst har identifierat personen, till exempel med personnummer i telefon, knyts offerten med ett skäl:

```http
POST /v1/offers/ofr_9k2…/party-links

{ "partyId": "pty_4m…", "reason": "Identified by personal identity number on the phone" }
```

Offerten får `link` och `partyId`, syns med `GET /v1/offers?partyId=` och kan bara tecknas av den kunden. En offert knyts en gång, och bara när den är öppen och saknar kund (`409` annars). Anropet kräver också `parties:read`. Det ger ingen händelse. `partyId` på en offert är mottagaren om den var kund, annars kunden den knutits till, annars den som tecknade den.

## Utgång

Körningen `policies.offer-expiry` går varje dag 01:20 i marknadens tid (se [Körningar](korningar.md)). En öppen offert blir `expired` dagen efter `validUntil`. Sista dagen gäller hela dagen i marknadens tidszon. Historiken sparar antal och offertens id, aldrig namn eller e-postadress.

## Gallring och radering

En offert till någon som inte blev kund har uppgifter som personen gav för att få ett pris. De sparas bara så länge de behövs (ADR 0047 §6, ADR 0028).

**Det som raderas** är mottagarens namn och e-postadress och djurets namn, och PDF:en i arkivet. Kvar finns produkt, val, pris med zon, giltighetstid och status, för statistik och för att kunna visa vad som erbjöds. Mottagaren blir `{ "language": "sv", "erased": true }`. En offert till en kund behåller `partyId`, eftersom namnet finns hos parten. Raderingen sker en gång och kan inte ångras.

**Gallringen** tar offerter som gått ut eller dragits tillbaka när `offerRetentionDays` dagar har gått efter `validUntil`. Förvalet är 90 dagar. Antalet dagar sätts per marknad i lagringstiderna, bredvid `years` (se [Parter](parter.md#lagringstid-och-gallring-adr-0028)):

```http
POST /v1/settings/retention/versions

{ "basedOnVersion": 2, "reason": "Offerter sparas 30 dagar", "markets": { "SE": { "years": 10, "offerRetentionDays": 30 } } }
```

Gallringskörningen `parties.retention` raderar dem direkt, utan att någon godkänner. Svaret har listan `offers` med offertens id, marknad och sista dag den sparas. Med `"dryRun": true` visas bara vilka som står på tur.

**Exempel:** Cy fick en offert med sista dag 20 december 2026 och tackade nej. Med 90 dagar sparas uppgifterna till och med 20 mars 2027, och körningen 21 mars raderar dem. Skälet blir *Retention of 90 days after 2026-12-20 ended 2027-03-20 (settings version 2)*.

**Begäran om radering:** när någon som inte är kund ber att bli raderad hittar den dataskyddsansvariga personens offerter med `GET /v1/offers?email=` och raderar var och en:

```http
POST /v1/offers/ofr_9k2…/erasures

{ "reason": "Bad om radering per mejl 20 november" }
```

En öppen offert dras först tillbaka. En offert som redan är raderad kommer tillbaka som den är. En antagen offert hör till policyn eller ansökan och ger `409`: den raderas när kunden anonymiseras.

**När en kund anonymiseras** raderas också alla kundens offerter, med grunden `party-anonymized`, även antagna. En kunds offerter är de där kunden är mottagare, som knutits till kunden eller som kunden tecknat.

**Efter en återställning** från säkerhetskopia raderar `npm run erasures:reapply` de anonymiserade kundernas offerter igen och tar bort filerna till alla raderade offerter igen. Det kräver `POLICIES_DATABASE_URL`. Gallrade offerter tar nästa gallringskörning igen. En offert som raderats på begäran efter säkerhetskopian behöver raderas igen; händelsen `offer.erased` i bolagets system visar vilka.

## Händelser

`offer.created`, `offer.accepted`, `offer.expired`, `offer.withdrawn` och `offer.erased` går som webhooks med offertens id som `subject` (se [Webhooks](webhooks.md)). De har produktversion, sista dag, premie och kundens part-id, men inget namn och ingen e-postadress. `offer.accepted` har kunden, policyn eller ansökan och `priceHeld`, och `policy.issued` har `offerId`. `offer.erased` har grunden (`retention`, `erasure-request` eller `party-anonymized`), så att ett system som sparat en kopia av mejlet kan radera den. Den som behöver dem hämtar offerten med `offers:read`.
