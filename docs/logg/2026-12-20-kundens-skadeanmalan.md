# Kunden anmäler skador i kundportalen (PR #NNN)

**Datum:** 2026-12-20 **ADR:** 0048, steg 2 **Moduler:** api

## Vad
Standardrollen `customer-channel` får `claims:register` och `payments:payee-write`. Kundportalen kan anmäla en skada på kundens policy, lägga till dokument och bilagor, svara på en begäran om komplettering som gick till kunden, ta tillbaka anmälan före beslut och lämna kundens egna betaluppgifter.

## Hur det fungerar
- **Anmälan.** `POST /v1/claims` prövar `maySeeAndWrite`: policyn ska ligga i kundens omfång och vara en som kunden har nu. Kanalen sätts till `customer`, oavsett vad portalen skickar.
- **Ändringar på en skada.** Middleware för `/v1/claims/:claimId/*` prövar de skrivande anropen under `claims:register` (`CUSTOMER_CLAIM_WRITES`) mot policyn. Rättelse ger alltid `403` för en kund.
- **Komplettering.** Handlern för svar kontrollerar att begäran gick till kunden.
- **Betaluppgifter.** `POST /v1/payees/{partyId}/accounts` släpper igenom en kund bara för den egna parten. En annan part ger `404`, och klinikers konton `403`. Spärren för nya uppgifter (UTB-07) gäller som för alla.

## Val och avvägningar
- **Samma anrop som för kliniker**, med kontroller mot bindningen i API-lagret. Tjänsterna i `claims-core` och `payments` är oförändrade.
- **Ändringar prövas i middleware**, så att även ett nytt anrop under ett ärende följer regeln om det läggs till i listan.
- **Återkallelse före beslut** kontrolleras redan av tjänsten, som svarar `409` efter ett beslut.

## Att känna till
- En installation som har `customer-channel` bunden till försäkringar får inte de nya rättigheterna av `roles:sync`. Den måste byta bindning först, se [Behörighet](../funktion/behorighet.md).
- Bindningen gäller också `POST …/review-requests`, men en begäran om prövning är tillåten också på en policy som kunden inte längre har, eftersom beslutet gällde kunden.

## Filer
- `modules/api/src/app.ts`, `permissions.ts`, `openapi.yaml`
- Tester: `modules/api/test/customer-binding.test.ts`
- Dokumentation: `docs/funktion/skadereglering.md` (Kundens anmälan), `behorighet.md`, färdplanen
