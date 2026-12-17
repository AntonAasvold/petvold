# Generell prissättning, P4: uppgifterna samlas genom portar och sparas med priset (PR #NNN)

**Datum:** 2026-12-17 **ADR:** 0045, 0001, 0018 **Moduler:** `policies`, `api`, back office

## Vad
Priset får nu de uppgifter som `tariff.v2` och `price-terms.v2` kan läsa. Petvold samlar dem vid prisindikation, offert, tecknande, ändring och förnyelse:
- **från djurregistret:** djurets kön, kastrering och egna fält
- **från policyn:** dess egna fält och betalningsterminen
- **från modulens egna policyer:** försäkringstagarens år som kund och andra policyer
- **från `billing`:** betalningssättet
- **från tecknandet:** kanalen

En kanal kan ange det Petvold inte vet, i `facts` på prisindikationen och offerten. Priset sparar bara de uppgifter som lästes. En offert vars uppgifter skiljer sig vid tecknandet gäller inte till sitt pris, med skälet `facts`.

## Hur det fungerar
- **`priceFor`** i `PolicyService` tar ett `PriceContext` med djuret, policyns fält, betalningsterminen, försäkringstagaren med dag och valuta, kanalen och de uppgifter kanalen angav. `priceFacts` gör om dem till katalogens nycklar och lägger dem i `PriceInput.facts`.
- **`holderFacts`** läser försäkringstagarens policyer med `findByPolicyholder`. Modulen läser bara sina egna tabeller (ADR 0001).
- **`PolicyDeps.paymentMethodOf`** är en ny port. `composition.ts` kopplar den till `billingStore.accountFor`. `AnimalPort.get` ger nu också kön, kastrering och fält.
- **`givenFacts`** kontrollerar det kanalen anger: bara nycklar som får anges, mot katalogens typ och koder, och inte det som Petvold har.
- **Efter priset** filtreras `input.facts` till nycklarna i `result.facts.used` innan det sparas i `TermPricing`.

## Val och avvägningar
- **Insamlingen ligger i `policies`, inte i `pricing-core`.** Kärnan är ren, och `policies` har redan portarna till djur, parter och produkter. Bara betalningssättet behövde en ny port.
- **`holder.tenureYears`** räknas från den första starten bland de policyer försäkringstagaren har och som inte har upphört. Policyn som förnyas räknas med, fast den nya termen inte är sparad än. En kund som säger upp allt och kommer tillbaka börjar om på 0.
- **Betalningssättet är okänt utan betalarkonto,** inte `invoice`. En ny kund kan välja autogiro efter tecknandet, och ett villkor på en okänd uppgift gäller inte.
- **Kanalen får inte ange det Petvold har.** Annars kunde en prisindikation för ett registrerat djur få ett annat pris än tecknandet.
- **En okänd uppgift i offerten** räknas inte som en skillnad. Annars skulle varje offert till en blivande kund falla så fort tariffen läser försäkringstagarens uppgifter.
- **Betalningsterminen vid tecknande** räknas nu ut före priset, eftersom priset kan läsa den. Logiken är densamma.

## Att känna till
- **Kanalen ser ännu inte vilka uppgifter en produkt frågar efter.** `tariffV2Facts` finns, men en lista per produkt i API:t kommer med P5.
- **Uppgifterna läses en gång per pris,** så en förnyelsekörning läser varje försäkringstagares policyer. Det räcker för de mängder Petvold har i dag. Med många policyer per kund bör `PolicyStore` få en fråga för det.
- **Back office** visar skälet `facts` som "andra uppgifter som priset läste".

## Filer
- `modules/policies/src/index.ts`, `modules/api/src/wiring.ts`, `composition.ts`, `openapi.yaml` (`GivenPriceFacts`, `facts` på prisindikation och offert, skälet `facts`)
- `apps/backoffice/src/views/labels.ts`, `src/locales/sv.ts`, och genererade typer i back office och demon
- Tester: `modules/api/test/policies.test.ts`
