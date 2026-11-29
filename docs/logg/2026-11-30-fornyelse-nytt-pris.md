# Förnyelse med nytt pris (PR #192)

**Datum:** 2026-11-30 **ADR:** 0029, 0030, 0031 **Moduler:** `policies` (test och dokumentation)

## Vad
Färdplanens punkt "nytt pris och ny prövning vid förnyelse" visade sig vara byggd till största delen. Den här PR:en visar det med ett test, rättar texterna som sa motsatsen och kryssar i punkten.

## Hur det fungerar
- **`planRenewal`** räknar priset med `priceFor` sedan tariffen byggdes (PR för ADR 0030). Det använder tariffen och prisvillkoren på förnyelsedagen, djurets ålder då, policyns plats i en grupp och `newPolicy: false`, så att en kampanj för nya försäkringar inte följer med.
- **`policy.renewed`** har den nya premien.
- **Förnyelsebeskedet** (`renewal-notice`) listar det som ändrats, med den förra premien. Det testas redan i `communications`.
- **Det nya testet** förnyar en labrador från nio till tio år, över ett åldersband i exempeltariffen: 4 934 kr blir 6 072 kr, och händelsen och transaktionens steg visar det.

## Val och avvägningar
- **Ingen ny prövning vid förnyelse**, som ADR 0031 bestämde. Åldersgränser och hälsofrågor gäller nya försäkringar. Försäkringen förnyas på samma villkor om ingen sagt upp den (FAL 3 kap. 4 §), och förbehållen från tecknandet följer med. En högsta ålder för ett moment, till exempel livförsäkring, är en egen punkt i färdplanen (F4).

## Att känna till
- `docs/funktion/policyer.md` sa att premien var densamma "tills tariffen finns". Det är rättat, med ett exempel.
- Orsaken `price-not-available` fanns i koden men inte i tabellen i dokumentationen. Nu finns den där.
- **Rättat på vägen:** testet för Stripe förfalskade signaturen genom att byta första tecknet mot `0`. När den riktiga signaturen redan började på `0`, en gång på sexton, var den "förfalskade" äkta och testet föll. Nu byts tecknet alltid mot ett annat.

## Filer
- `modules/policies/test/policy-service.test.ts`, `modules/policies/src/index.ts` (kommentar), `modules/api/test/stripe.test.ts`
- `docs/funktion/policyer.md`, `docs/roadmap.md`
