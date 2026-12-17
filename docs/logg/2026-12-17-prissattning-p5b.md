# Generell prissättning, P5 del 2: formulären för tariff.v2 och price-terms.v2 (PR #NNN)

**Datum:** 2026-12-17 **ADR:** 0045, 0030 **Moduler:** `api`, back office

## Vad
- **Formulär för `tariff.v2`:** grundpremien över en eller två uppgifter ur katalogen, zonerna, grupperingarna och faktorerna. En faktor har en uppgift, en tabell en rad per värde, en faktor för övriga värden, namn i förklaringen och ett villkor.
- **Formulär för `price-terms.v2`:** reglerna med rabatt i procent eller kronor per år, exklusiv grupp, giltighet, namn och villkor.
- **Villkor som rader** med uppgift, operator och värde, med alla eller något.
- **Nytt utkast som v2:** på en `tariff.v1` eller `price-terms.v1`. API:t har `GET /v1/rule-sets/{series}/versions/{version}/v2-content`, som ger motorns egen omvandling utan att spara något.
- **Sammanfattningen** på versionens sida visar faktorerna och reglerna i ordning, med villkoren på en rad.

Därmed är P5 klar. Det går fortfarande att växla till JSON.

## Hur det fungerar
- **Logiken är ren** i `apps/backoffice/src/pricing-v2-form.ts`. Den följer samma mönster som `pricing-form.ts`: innehåll blir ett formulär av textfält, och formuläret blir innehåll. Det formuläret inte visar behålls från innehållet det började från.
- **Värdena läses efter uppgiftens typ** från katalogen (`GET /v1/price-facts`, laddad en gång per språk med `loadPriceFacts`). Ett heltal blir ett tal, `true` och `false` blir ja och nej, och en kod förblir text. En härledd uppgift är alltid en kod.
- **`cover.annualLimit` är pengar.** Det visas och skrivs i kronor både i grundpremiens tabell, i faktorernas tabeller och i villkoren. Annars skulle `60000` och `6000000` blandas ihop.
- **Ett problem kan peka ut sin post.** Ett meddelande-id får faktorns eller regelns kod efter `|`, till exempel `tariff2.badFactor|neutered`, och `problemLabel` sätter koden först i texten.
- **Komponenterna** finns i `components/pricing-v2-forms.ts`, med stilarna, `table` och `value` delade från `content-forms.ts`. Versionspanelen väljer formulär med `isTariffV2` och `isPriceTermsV2` före v1-kontrollerna.

## Val och avvägningar
- **Omvandlingen ligger i API:t, inte i back office.** Back office läser bara API:t (ADR 0035). En kopia av `tariffV2From` i appen kunde glida isär från motorn, och då skulle utkastet inte ge samma pris. Rutten sparar inget och kräver bara `rules:read`.
- **Ett villkor i en nivå visas som rader.** Det täcker exemplen i ADR:en: en jämförelse, eller `all` eller `any` av jämförelser. Ett djupare villkor (`not`, eller `all` inne i `any`) behålls orört och redigeras som JSON. Ett träd av villkor i formuläret skulle vara svårt att läsa, och det behövs sällan.
- **Tabeller som text en rad per värde**, som i `tariff.v1`. Det är snabbt att skriva och klistra in, och samma form som resten av formulären.
- **Formuläret kontrollerar formen, API:t kontrollerar katalogen.** Att en kod finns bland zonerna eller att en uppgift får läsas med en viss sort kontrolleras redan vid sparandet (P2 och P3). Att göra det två gånger skulle bara ge två regler att hålla lika.
- **Pilar för ordningen.** Faktorerna räknas och visas i förklaringen i listans ordning, och reglerna likaså. Dra och släpp är svårare att nå med tangentbordet.

## Att känna till
- **Ett nytt utkast som v2 får samma startdag som versionen det kom från.** Byt dag innan det sparas, om båda inte ska gälla från samma dag.
- **Ikonerna `arrow-up` och `arrow-down`** är nya i `icons.json`. En dev-server som redan körs behöver `npm run icons -w @petvold/backoffice`.
- **Simulering** av tariffer mot sparade priser finns inte än. Det är nästa punkt i färdplanen.

## Filer
- `modules/api/src/app.ts`, `modules/api/openapi.yaml` (`getRuleSetV2Content`, `RuleSetV2Content`), `modules/api/test/api.test.ts`
- `apps/backoffice/src/pricing-v2-form.ts`, `apps/backoffice/src/components/pricing-v2-forms.ts`, `apps/backoffice/src/components/versions-panel.ts`, `apps/backoffice/src/components/content-forms.ts`, `apps/backoffice/src/pricing-form.ts`, `apps/backoffice/src/reference.ts`, `apps/backoffice/src/views/catalog-views.ts`, `apps/backoffice/src/views/labels.ts`, `apps/backoffice/src/locales/sv.ts`, `apps/backoffice/icons.json`
- `apps/backoffice/test/pricing-v2-form.test.ts`
- `docs/funktion/pris.md`, `docs/funktion/backoffice.md`, `docs/roadmap.md`, `docs/status.md`
