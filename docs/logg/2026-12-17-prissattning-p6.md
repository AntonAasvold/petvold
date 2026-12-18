# Generell prissättning, P6: exempeldata och Ny försäkring frågar efter uppgifterna (PR #238)

**Datum:** 2026-12-17 **ADR:** 0045 **Moduler:** `api` (seed), back office

## Vad
- **Exempeldata:** Hund Extra och Katt Extra har från 2027-01-01 en version 2 av tariffen (`tariff.v2`) och prisvillkoren (`price-terms.v2`), med en faktor för kastrering, en rabatt för fler försäkringar och en rabatt för autogiro.
- **Seeden kan ha flera versioner av en serie.** `catalog:seed` lägger till version 2 i en installation som redan har version 1.
- **Ny försäkring frågar efter uppgifterna** som produktens pris läser och Petvold inte vet: kastrering, kön och djurets egna fält före registreringen, policyns egna fält, och betalsättet innan kunden är vald.

Därmed är ADR 0045 byggd.

## Hur det fungerar
- **`modules/api/seed/rule-sets.json`:** en post kan ha `version` och `effectiveFrom`. Utan dem är det version 1 från 2026-01-01, som förut. `publishSeries` i `seed.ts` publicerar en version bara om serien har exakt versionerna före den. `catalog-seed.ts` räknar på samma sätt för listan över det som saknas.
- **Version 2 är v1 omvandlad** med `tariffV2From` och `priceTermsV2From`, med faktorn `neutered` efter rasgruppen och reglerna `more-policies` och `autogiro` sist. Utan de nya uppgifterna blir priset samma som med version 1, vilket testet visar.
- **Back office, `sales-logic.ts`:** `factsToAsk` väljer bland det `GET /v1/price-facts?productVersion=…&startDate=…` ger: bara det som `givenByChannel`, utan `sale.*` och betalningstermin (de finns i formuläret), utan `animal.*` för ett registrerat djur och utan betalsätt för en vald kund. API:t skulle annars avvisa dem. `factValueOf` läser texten efter typen, `givenFacts` gör `facts` till prisindikationen och offerten, och `fieldsOf` plockar ut egna fält.
- **`policy-issue.ts`:** laddar uppgifterna en gång per produktversion och startdag (`loadRead`). Fälten visas under Val. Varje ändring räknar om priset. Vid tecknande går policyns egna fält som `fields`, vid registrering av djuret djurets egna fält som `fields`, och kastrering och kön fylls i i registreringen. En offert för ett registrerat djur får djurets uppgifter från registret, eftersom offerten håller djuret som det berättats.

## Val och avvägningar
- **Version 2 från 2027, inte nytt innehåll i version 1.** Ett nytt innehåll i version 1 skulle bara nå nya installationer, och sparade priser kunde inte längre räknas om mot det de räknades med. En ny version från ett datum är också så ett bolag ändrar priset.
- **Bara Extra-produkterna.** Mini och Enkel har kvar `tariff.v1`, så att båda modellerna finns sida vid sida i exempeldatan.
- **Fler försäkringar i gruppen `group`.** En kund med flera djur i en grupp har redan grupprabatten. Bara den bästa ska gälla, inte båda.
- **Det som inte anges prissätts som okänt,** inte som ett fel. Priset ska gå att visa innan kunden vet allt. Ett värde av fel typ, till exempel text i ett heltalsfält, stoppar steget.
- **Betalsättet frågas bara innan kunden är vald.** Sedan kommer det från betalarkontot, och priset vid tecknande räknas med det. En kund som sagt autogiro men inte har ett medgivande än får alltså priset utan rabatten, och sammanfattningen visar att det skiljer sig.

## Att känna till
- **Demons historik** (`demo:seed`) ligger före 2027 och prissätts med version 1. Version 2 syns i priser från 2027-01-01.
- **`catalog:seed` mot en lokal Postgres** kräver `PETVOLD_WEBHOOK_KEY` och `PETVOLD_DOCUMENT_KEY` även för att bara visa vad som saknas, eftersom installationen startas som i drift.
- **Ett eget fält på policyn** ändras senare på policyns sida, som i P5 del 1.

## Filer
- `modules/api/seed/rule-sets.json`, `modules/api/src/seed.ts`, `modules/api/scripts/catalog-seed.ts`, `modules/api/test/test-products.test.ts`
- `apps/backoffice/src/sales-logic.ts`, `apps/backoffice/src/policy-form.ts`, `apps/backoffice/src/views/policy-issue.ts`, `apps/backoffice/src/views/labels.ts`, `apps/backoffice/src/locales/sv.ts`, `apps/backoffice/test/sales-logic.test.ts`
- `docs/funktion/testprodukter.md`, `docs/funktion/backoffice.md`, `docs/processer/teckning.md`, `docs/roadmap.md`, `docs/status.md`
