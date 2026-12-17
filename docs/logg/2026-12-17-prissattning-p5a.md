# Generell prissättning, P5 del 1: egna fält i back office och vad en produkt frågar efter (PR #NNN)

**Datum:** 2026-12-17 **ADR:** 0045, 0022 **Moduler:** `pricing-core`, `policies`, `api`, back office

## Vad
P5 delas i två PR:er. Den här är den första.
- **Kanalerna** får veta vad en produkt frågar efter. `GET /v1/price-facts?productVersion=…&startDate=…` ger bara de uppgifter som versionens tariff och prisvillkor läser den dagen. `givenByChannel` på varje uppgift säger om kanalen får ange den i `facts`.
- **Egna fält i back office:**
  - Fälten redigeras under Arter och raser, i fliken Egna fält.
  - Värdena anges på djurets sida, när uppgifterna rättas.
  - På policyns sida anges värdena när valen ändras. De visas också på båda sidorna.

Formulären för `tariff.v2` och `price-terms.v2` kommer i nästa PR.

## Hur det fungerar
- **`pricedFacts(tariff, terms)`** i `pricing-core` läser både v1 och v2.
  - En v1 görs först om med `tariffV2From` och `priceTermsV2From`. Omvandlingen ger samma pris, och därmed samma uppgifter.
  - Tariffens uppgifter tas med med `tariffV2Facts`. Där är härledda uppgifter redan ersatta av det de läser.
  - Sedan tas prisvillkorens uppgifter med, via `conditionFacts`.
- **`channelGives(key)`** ersätter `GIVEN_FACTS` i `policies`. Samma regel används då i API:ts lista och i kontrollen av `facts`, och de kan inte glida isär.
- **I back office** är logiken ren i `price-field-logic.ts`.
  - Definitionen blir ett formulär och tillbaka.
  - Värdena hanteras som text: `''` betyder inget värde.
  - `fieldsFor` väljer vilka fält som visas. Det är de aktiva som gäller arten, och de som redan har ett värde.
  - `fieldValues` bygger hela mängden att skicka.
- **Renderingen** finns i `components/price-field-inputs.ts`. Fälten laddas en gång per språk med `loadPriceFields`, och cachen töms när ett fält sparas.
- **En policys fält** är fälten på den senaste ändringen, eller på termen om den inte har ändrats (`currentFields`). En ändring sparar alltid hela mängden.

## Val och avvägningar
- **Fråga i API:t med `productVersion` och `startDate`, inte på tariffen.** ADR:en nämner `GET` på tariffen. Men en kanal känner produktversionen och inte tariffserien, och vilken tariffversion som gäller beror på dagen. Svaret har samma form som katalogen, så en kanal behöver bara en sorts svar.
- **Ja och nej som en lista med tomt val**, inte en kryssruta. Ett eget fält kan sakna värde, och då gäller tariffens `default`. En kryssruta kan inte visa skillnaden mellan nej och okänt.
- **Fälten skickas vid en ändring av policyn bara när de ändras.** Utelämnat betyder "som förut" i API:t. Annars skulle varje ändring av självrisken skriva fälten igen.
- **Djurets fält skickas alltid vid en rättelse.** En rättelse är hela revisionen ändå.
- **Kodernas form `kod; svenska; engelska`** följer tariffens tabellform med en rad per post. Att ta bort en kod stoppas redan i formuläret, eftersom databasen vägrar.

## Att känna till
- **Ny försäkring frågar inte efter egna fält eller kastrering än.** Kanalens lista finns nu, och P6 använder den i flödet tillsammans med exempeldatan.
- **Fälten visas oavsett tariff.** Ändringsformuläret visar policyns fält även när produkten saknar tariff eller tariffen inte läser fältet. Värdet sparas ändå, eftersom en senare tariff kan läsa det.

## Filer
- `modules/pricing-core/src/priced-facts.ts`, `facts.ts` (`channelGives`), `modules/policies/src/index.ts`
- `modules/api/src/app.ts`, `openapi.yaml`, och genererade typer i back office och demon
- Back office: `price-field-logic.ts`, `components/price-field-inputs.ts`, `reference.ts`, `reference-logic.ts`, `policy-form.ts`, `views/reference-view.ts`, `animal-detail.ts`, `policy-detail.ts`, `components/policy-actions.ts`, `views/labels.ts`, `locales/sv.ts`
- Tester: `pricing-core/test/facts.test.ts`, `api/test/policies.test.ts`, `backoffice/test/price-field-logic.test.ts`
