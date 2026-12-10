# Offerter

En offert är ett skriftligt erbjudande till någon som ännu inte är kund: en produkt med valda villkor och ett pris som gäller en tid. Beslutet bakom finns i ADR 0047.

*Läge:* offerten, priset som gäller till sista dagen, API:t, händelserna och körningen som avslutar gamla offerter är byggda (O1). PDF:en, mejlet, teckna från offert, gallringen och back office kommer i O2–O6 (se [färdplanen](../roadmap.md)).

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
| `POST /v1/offers` | `offers:write` | Gör offerten och sparar priset |
| `GET /v1/offers?status=&email=&partyId=&from=&market=` | `offers:read` | Offerter, äldsta först. `email` hittar en persons offerter oavsett versaler, `partyId` en kunds och `from` de som gjorts från en dag. |
| `GET /v1/offers/{id}` | `offers:read` | En offert |
| `POST /v1/offers/{id}/withdrawals` | `offers:write` | Drar tillbaka en öppen offert, med skäl |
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

## Utgång

Körningen `policies.offer-expiry` går varje dag 01:20 i marknadens tid (se [Körningar](korningar.md)). En öppen offert blir `expired` dagen efter `validUntil`. Sista dagen gäller hela dagen i marknadens tidszon. Historiken sparar antal och offertens id, aldrig namn eller e-postadress.

## Händelser

`offer.created`, `offer.expired` och `offer.withdrawn` går som webhooks med offertens id som `subject` (se [Webhooks](webhooks.md)). De har produktversion, sista dag, premie och kundens part-id, men inget namn och ingen e-postadress. Den som behöver dem hämtar offerten med `offers:read`.

## Vad som kommer

- **O2:** PDF:en med mallen `offer` och förköpsinformationen, och en kundlänk som gäller lika länge som offerten.
- **O3:** mejlet som ett meddelande till mottagaren, skickat av bolagets dokumentsystem.
- **O4:** teckna från offerten med `offerId`, till offertens pris, och kopplingen mellan offert, kund och policy. Då blir offerten `accepted`.
- **O5:** gallring av offerter som inte antas, efter `offerRetentionDays`, och radering per e-postadress.
- **O6:** back office: Skicka som offert, sidan Offerter och offerterna på kundens sida.
