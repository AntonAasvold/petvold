# Generell prissättning, P3: `price-terms.v2` med rabatter som regler (PR #233)

**Datum:** 2026-12-15 **ADR:** 0045, 0030 **Moduler:** `pricing-core`, `decisioning`, `policies`, `api`

## Vad
En ny modell för prisvillkor, `price-terms.v2`, där rabatterna är regler. En regel har:
- giltighet för termer som börjar inom en period
- ett villkor på uppgifter ur katalogen
- en effekt i procent av grundpriset eller som ett belopp per år
- valfritt en exklusiv grupp

Grupprabatten och kampanjen är nu vanliga regler, och `priceTermsV2From` gör om en `price-terms.v1` till samma pris. Policymodulen anger nu också uppgiften `term.transaction`, alltså om priset gäller tecknande, ändring eller förnyelse.

## Hur det fungerar
- **`applyPriceTermsV2`** (`pricing-core/src/price-terms-v2.ts`) ger de regler som gäller, i listans ordning efter de exklusiva grupperna, och vilka uppgifter som lästes. Villkoren är desamma som i tariffens faktorer (P2).
- **Räkningen** ligger i `price`:
  1. procentrabatterna, med ett steg `discount` per regel
  2. taket
  3. beloppsrabatterna, med ett steg `amount-discount` per regel
  4. lägsta premie och avrundning
- **`facts.used`** slår ihop det tariffen och prisvillkoren läste. `inputHash` för en `tariff.v1` med `price-terms.v1` är oförändrad.
- **`decisioning`** kontrollerar `price-terms.v2` mot katalogen med bolagets egna fält, som `tariff.v2`.
- **`priceFor` i `policies`** tar `transaction` i stället för `newPolicy`: `issue` för prisindikation, offert och tecknande, `change` för ändring och `renewal` för förnyelse. `newPolicy` skickas fortfarande till `price-terms.v1`.

## Val och avvägningar
- **Den bästa regeln i en exklusiv grupp** är den som ger mest i kronor på grundpriset. Därför går procent och belopp att blanda i en grupp. Vid lika gäller den första i listan.
- **Taket gäller bara procenten**, som ADR:en säger. Ett belopp kan aldrig ta priset under lägsta premien.
- **En kampanjkod som ingen gällande regel frågar efter** ger `422`, som i `price-terms.v1`. En kod räknas som efterfrågad när regelns villkor läser `sale.campaignCode`. Annars kan kunden tro att en kod gav rabatt.
- **Modellen syns på innehållet** (`rules`), som för tariffen. Versionens `calculationModel` styr kontrollen.
- **En rabatt på 0 %** är tillåten, som i `price-terms.v1`, så att omvandlingen alltid ger giltiga regler.

## Att känna till
- **Försäkringstagarens uppgifter samlas i P4:** `holder.tenureYears`, `holder.otherActivePolicies` och `holder.paymentMethod`. Till dess gäller inte regler på dem, eftersom ett villkor på en okänd uppgift inte gäller.
- **Den sparade `input`** har nu `transaction`. Äldre priser saknar fältet, och då räknas `newPolicy` som förut.
- **Back office** visar `price-terms.v2` som JSON tills P5.

## Filer
- `modules/pricing-core/src/price-terms-v2.ts`, `index.ts`, `fixtures.ts` (`PRICE_TERMS_V2`)
- `modules/decisioning/src/index.ts`, `modules/policies/src/index.ts`, `modules/api/openapi.yaml`, och genererade typer i back office och demon
- Tester: `pricing-core/test/price-terms-v2.test.ts`, och i `decisioning`, `api.test.ts` och `policies.test.ts`
