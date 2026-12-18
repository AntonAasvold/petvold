# Pris

Premien räknas med en **tariff** (ADR 0030). En tariff är tabeller som publiceras med fyra ögon, på samma sätt som skaderegler. Den ger grundpriset. Rabatter läggs på efter grundpriset som **prisvilkor**.

Prisfunktionen, tariffer, prisvilkor, produktens koppling till dem, prisindikationen och priset vid tecknande, ändring och förnyelse är byggda.

## Så räknas grundpriset

1. **Grundpremie** per art och försäkringsbelopp, för ett år.
2. Gånger **faktorer**:

| Faktor | Från | Exempel |
| --- | --- | --- |
| Ålder | Djurets ålder i hela år på termens första dag. Det högsta åldersbandet som inte är över åldern gäller. | 7 år ger 1,3 |
| Ras | Rasens riskgrupp. En ras som saknas eller är okänd får förvald grupp. | Labrador i grupp B ger 1,1 |
| Självrisk | Det valda självriskalternativet | `high` ger 0,85 |
| Ort | Zon efter försäkringstagarens postnummer, där det längsta matchande prefixet gäller. Inget postnummer ger förvald zon. | `1` (Stockholm) ger 1,15 |

3. Minst **lägsta premie**.
4. **Avrundat** till en jämn summa, till exempel hela kronor, halvt uppåt.
5. **Termens premie** är årspremien per dag gånger termens dagar.

All räkning sker med heltal, och avrundning sker bara på slutet, så priset blir detsamma varje gång det räknas om. Svaret listar varje steg (`breakdown`), så att priset kan förklaras.

**Exempel:** Bella är en labrador som är 7 år när termen börjar 1 april 2026. Hon har försäkringsbelopp 60 000 kr och standardsjälvrisk, och ägaren bor på postnummer 111 22.

| Steg | Belopp |
| --- | --- |
| Grundpremie, hund och 60 000 kr | 3 000 kr |
| × 1,3 (7 år) | 3 900 kr |
| × 1,1 (ras, grupp B) | 4 290 kr |
| × 1,0 (standardsjälvrisk) | 4 290 kr |
| × 1,15 (zon storstad) | 4 933,50 kr |
| Avrundat till hela kronor | **4 934 kr om året** |

## Prisvilkor: rabatter efter grundpriset

Prisvilkoren är en egen serie (`calculationModel: "price-terms.v1"`), med samma livscykel och fyra ögon som tariffen. De kan därför ändras utan att tariffen ändras, till exempel för en kampanj. Produkten pekar på dem med `priceTermsSeries`.

| Fält | Betyder |
| --- | --- |
| `groupDiscounts` | Rabatt för en policy i en grupp (ADR 0007), med `kind` (`litter`, `household` eller `any`), `fromMember` (2 betyder andra djuret och senare) och `bp`. Den bästa rabatt som passar gäller. |
| `campaigns` | Kampanjkoder med `code`, `validFrom`, eventuellt `validTo` (för termer som börjar före den dagen), `bp` och `newPoliciesOnly` (gäller inte vid förnyelse) |
| `maxTotalDiscountBp` | Tak för alla rabatter tillsammans |

Rabatterna räknas i baspunkter av grundpriset (1 000 = 10 %). En grupprabatt och en kampanj läggs ihop, men aldrig över taket. Priset blir aldrig lägre än tariffens lägsta premie. Efter rabatterna avrundas priset igen.

**Exempel:** Bellas grundpris är 4 934 kr. Med kampanjkoden `PUPPY2026` (20 %) blir det 3 947,20 kr, avrundat till 3 947 kr. Om hon också var tredje djuret i en kull skulle 15 % + 20 % = 35 % begränsas till taket 30 %.

### Rabatter som regler: `price-terms.v2`

Med `calculationModel: "price-terms.v2"` (ADR 0045) är rabatterna regler. Varje regel har:
- `code`, och etiketter per språk (`labels`)
- giltighet: `validFrom` och `validTo`, för termer som börjar inom dem
- ett villkor (`when`) på uppgifter ur katalogen, med samma språk som tariffens faktorer (se `tariff.v2` nedan)
- en effekt (`effect`): `{ "bp": 500 }` av grundpriset, eller `{ "amount": 10000 }` per år i öre
- valfritt en exklusiv grupp (`exclusive`): av de regler i gruppen som gäller, bara den som ger mest

Så räknas rabatterna:
1. **Procentrabatterna** som gäller läggs ihop, med den bästa per exklusiv grupp.
2. **Taket:** summan begränsas av `maxTotalDiscountBp`.
3. **Beloppsrabatterna** dras av efter procentrabatterna. Taket gäller inte dem.
4. **Lägsta premie:** priset blir aldrig lägre än tariffens lägsta premie.
5. **Avrundning:** priset avrundas igen.

**En kampanjkod** som ingen gällande regel frågar efter (ett villkor på `sale.campaignCode`) ger `422`, som förut. "Bara nya policyer" skrivs `term.transaction = issue`. Prisvillkoren sänker bara priset. Pålägg hör till tariffen.

**Exempel** ur exempeldatan (`PRICE_TERMS_V2`):

```json
{ "market": "SE", "currency": "SEK", "maxTotalDiscountBp": 3000, "rules": [
  { "code": "litter", "effect": { "bp": 1500 }, "exclusive": "group",
    "when": { "all": [ { "fact": "group.kind", "op": "eq", "value": "litter" },
                       { "fact": "group.memberNo", "op": "gte", "value": 2 } ] } },
  { "code": "loyal", "effect": { "bp": 500 }, "exclusive": "loyalty",
    "when": { "fact": "holder.tenureYears", "op": "gte", "value": 3 } },
  { "code": "more-policies", "effect": { "bp": 700 }, "exclusive": "loyalty",
    "when": { "fact": "holder.otherActivePolicies", "op": "gte", "value": 1 } },
  { "code": "autogiro", "effect": { "amount": 10000 },
    "when": { "fact": "holder.paymentMethod", "op": "eq", "value": "autogiro" } } ] }
```

Bella är andra valpen i en kull, hennes ägare har en annan försäkring och betalar med autogiro:

| Steg | Belopp |
| --- | --- |
| Grundpris | 4 934 kr |
| − 15 % (`litter`) | 4 193,90 kr |
| − 7 % till, totalt 22 % (`more-policies`, bättre än `loyal` i gruppen) | 3 848,52 kr |
| − 100 kr (`autogiro`) | 3 748,52 kr |
| Avrundat till hela kronor | **3 749 kr om året** |

I förklaringen blir en procentrabatt steget `discount` och en beloppsrabatt steget `amount-discount`, båda med regelns kod i `rule`. `facts.discountAmount` är beloppen tillsammans, och `facts.used` har de uppgifter reglerna läste.

**Från `price-terms.v1`:** `priceTermsV2From` i `pricing-core` gör om prisvillkoren till regler som ger samma pris. Grupprabatterna hamnar i den exklusiva gruppen `group`, och kampanjerna blir regler på sin kod.

Prisvillkoren läser samma uppgifter som tariffen, se **Var uppgifterna kommer ifrån** nedan.

## Produktens tariff

Produktversionen pekar på en tariffserie med `tariffSeries`. När versionen skickas till granskning kontrolleras att en tariffversion gäller när försäljningen börjar. Tariffen ska också täcka produkten:
- samma marknad och valuta
- en grundpremie för varje art och varje försäkringsbelopp i produkten
- åldersband för varje art
- en faktor för varje självriskalternativ

Om något saknas blir svaret `422` med en lista. En produkt utan `tariffSeries` prissätts för hand. En produkt kan ha `priceTermsSeries` bara om den har en tariff, och prisvillkoren ska gälla när försäljningen börjar och vara för samma marknad och valuta.

## Prisindikation

`POST /v1/quotes` (rättigheten `policies:quote`) räknar vad en policy skulle kosta, med samma tariff och funktion som tecknandet kommer att använda. Ingenting sparas.

```http
POST /v1/quotes
{
  "market": "SE", "productVersion": "SE-HUND-BAS@2026.1", "startDate": "2026-12-01",
  "animalId": "ani_bella", "policyholderPartyId": "pty_owner001",
  "vetCare": { "annualLimit": 6000000, "deductible": "standard" }
}
```

- **Djuret:** ange ett registrerat djur (`animalId`) eller uppgifterna (`animal` med `species`, `breed` och `birthDate`).
- **Orten:** ange försäkringstagaren (`policyholderPartyId`), så hämtas postnumret från adressen, eller `postalCode` direkt. Utan någon av dem gäller tariffens förvalda zon.
- **Kundens egen portal,** och andra roller bundna till försäkringar eller kliniker, anger uppgifterna och postnumret direkt. De får inte läsa djur och parter.
- **Grupp:** ange `groupId` för en grupp som djuret skulle gå med i. Då blir djuret nästa medlem. En kundportal anger i stället `group` med `kind` och `memberNo`.
- **Kampanj:** `campaignCode`. En kod som inte gäller ger `422`.
- **Svaret** har termens datum, de valda villkoren och priset med `breakdown`. Där syns grundpriset (`basePremium`) och priset efter rabatter (`annualPremium`) var för sig. Postnumret finns aldrig i svaret, bara zonen.
- **En produkt utan tariff** ger `409`.

## Priset på policyn

För en produkt med tariff räknas premien av Petvold när en policy tecknas, ändras eller förnyas. Samma funktion används som för prisindikationen.
- **Tecknande:** djurets uppgifter kommer från djurregistret och postnumret från försäkringstagarens adress. Med `groupId` går policyn med i gruppen från start och får grupprabatt. `campaignCode` ger kampanjrabatt.
- **Ändring under termen:** hela termen prissätts med de nya valen och djurets ålder vid termens början. Kampanjer gäller inte vid ändring.
- **Förnyelse:** tariffen och prisvillkoren som gäller på förnyelsedagen, djurets nya ålder och policyns plats i en grupp. Kampanjer med `newPoliciesOnly` gäller inte. Om priset inte går att räkna listas policyn under `needsDecision` med orsaken `price-not-available`.
- **Underlaget sparas** på termen (`pricing`) och på en ändring: priset med `breakdown`, tariffens och prisvillkorens versioner, `inputHash` och indata med zonen i stället för postnumret.
- **Manuellt pris:** en premie som skiljer sig från tariffens kräver rättigheten `policies:price-override` (rollen `underwriter`) och `priceOverride.reason`. Det beräknade priset sparas bredvid (`pricing.override.computedPremium`). En premie som är lika med tariffens behöver ingen motivering.
- **En produkt utan tariff** kräver premien från anroparen, som tidigare.

## Livförsäkringens premie

En policy med livförsäkring (ADR 0043) betalar en andel av livbeloppet per år, efter djurets ålder på termens första dag (`lifeRates`):
- **Avrundning:** andelen avrundas till `roundTo`.
- **Prisvillkoren:** livets premie läggs till veterinärvårdens innan prisvillkoren, så att en rabatt gäller hela premien.
- **Ett skydd som upphör under termen,** för att djuret fyller åldern, betalas bara för sina dagar.
- **Underlaget:** `breakdown` har ett steg `life`, och `facts.life` har beloppet, andelen, dagarna och årspremien.

**Exempel med exempeltariffen:** en hund på två år med 20 000 kr i liv betalar 3 % av beloppet, alltså 600 kr om året utöver veterinärvården. En hund på sju år betalar 4,5 %, alltså 900 kr.

## Uppgifterna priset kan bero på

`GET /v1/price-facts` (rättigheten `catalog:read`) listar uppgiftskatalogen i ADR 0045: allt ett pris får bero på. Varje uppgift har nyckel, typ, ägande modul och tillfällen (`quote`, `issue`, `change`, `renewal`).

- **Inbyggda uppgifter** om djuret (`animal.species`, `animal.neutered`, `animal.ageYears` …), valen (`cover.*`), termen (`term.*`), försäkringstagarens förhållande till bolaget (`holder.zone`, `holder.tenureYears`, `holder.otherActivePolicies`, `holder.paymentMethod`), gruppen och försäljningen.
- **Egna fält** från referensdatan, med nycklarna `animal.field.<kod>` och `policy.field.<kod>`, etiketter och koder.
- **Aldrig** försäkringstagarens kön, ålder, medborgarskap eller språk.

Svaret för ett eget fält (utdrag):

```json
{ "key": "animal.field.horse-use", "type": "code", "owner": "animals", "field": true,
  "label": "Användning", "species": ["horse"],
  "values": [{ "code": "family", "label": "Familj", "active": true }, { "code": "competition", "label": "Tävling", "active": true }] }
```

En `tariff.v2` läser katalogen, se nästa avsnitt.

### Var uppgifterna kommer ifrån

Petvold samlar uppgifterna innan priset räknas: vid prisindikation, offert, tecknande, ändring och förnyelse (ADR 0045, P4). De gäller den dag priset avser: termens första dag, eller ändringsdagen vid en ändring.

| Uppgifter | Var de kommer ifrån |
| --- | --- |
| `animal.species`, `animal.breed`, `animal.ageYears`, `animal.ageMonths` | Djurregistret, eller det kanalen anger om ett djur som inte är registrerat |
| `animal.sex`, `animal.neutered`, `animal.field.*` | Djurregistret. För ett djur som inte är registrerat anger kanalen dem i `facts`. |
| `cover.*`, `term.months`, `group.*`, `sale.campaignCode`, `holder.zone` | Valen, gruppen, kampanjkoden och zonen, som förut |
| `term.transaction` | `issue` vid prisindikation, offert och tecknande, `change` vid ändring och `renewal` vid förnyelse |
| `term.paymentInterval` | Betalningsterminen som valts vid tecknande eller i offerten. Vid prisindikation anger kanalen den. |
| `policy.field.*` | Policyns egna fält vid tecknande, ändring och förnyelse. Vid prisindikation anger kanalen dem. |
| `holder.tenureYears` | Hela år sedan den första starten av de policyer försäkringstagaren har och som inte har upphört. Policyn som förnyas räknas med. Ingen sådan policy ger 0. |
| `holder.otherActivePolicies` | Försäkringstagarens andra policyer i kraft den dagen |
| `holder.paymentMethod` | Betalarkontot i `billing` (`invoice` eller `autogiro`). Utan betalarkonto är den okänd. Utan försäkringstagare anger kanalen den. |
| `sale.channel` | Kanalen som kunden godkände i vid tecknande, eller det kanalen anger |

**Vad kanalen får ange:** prisindikationen (`POST /v1/quotes`) och offerten (`POST /v1/offers`) tar `facts` med de uppgifter Petvold inte kan läsa själv. Det gäller till exempel en kund som inte finns i Petvold:

```json
{ "market": "SE", "productVersion": "SE-HUND@1", "startDate": "2026-12-01",
  "animal": { "species": "dog", "birthDate": "2024-03-01" },
  "facts": { "animal.neutered": true, "policy.field.service-dog": false, "holder.paymentMethod": "autogiro" } }
```

Uppgifter som Petvold har får inte anges: djurets när det är registrerat, och betalningssättet när försäkringstagaren är känd. En uppgift utanför katalogen, eller med fel typ eller kod, ger `422`.

**Vad som sparas:** priset sparar bara de uppgifter som tariffen och prisvillkoren läste (`facts.used`, och i policyns `pricing.input.facts`), aldrig resten. Godkännandekanalen sparas till exempel inte med priset om ingen regel läser `sale.channel`.

**En offert** gäller inte till sitt pris om en uppgift som priset läste har ett annat värde vid tecknandet. Skälet är då `facts`. En uppgift som var okänd när offerten gjordes räknas inte, till exempel försäkringstagarens antal år för någon som inte var kund.

**Vad priset beror på ändras under termen**, till exempel betalningssättet eller antalet policyer. Då ändras inte priset förrän vid nästa ändring eller förnyelse, som för åldern.

### Vad en produkt frågar efter

Med `productVersion` och `startDate` ger `GET /v1/price-facts` bara de uppgifter som produktversionens tariff och prisvillkor läser för en term som börjar den dagen. Tariffens uppgifter kommer först, sedan prisvillkorens. En härledd uppgift visas som det den läser, till exempel `animal.breed` för en riskgrupp. `givenByChannel` säger om kanalen får ange uppgiften i `facts`. Övriga läser Petvold själv, och kampanjkoden anges som `campaignCode`.

```
GET /v1/price-facts?productVersion=SE-HUND@1&startDate=2026-12-01
```

```json
{ "items": [
  { "key": "animal.species", "type": "code", "owner": "animals", "givenByChannel": false, … },
  { "key": "animal.neutered", "type": "boolean", "owner": "animals", "givenByChannel": true, … },
  { "key": "policy.field.service-dog", "type": "boolean", "field": true, "label": "Tjänstehund", "givenByChannel": true, … },
  { "key": "holder.paymentMethod", "type": "code", "owner": "billing", "givenByChannel": true, … } ] }
```

En version utan tariff läser inga uppgifter. Bara det ena av `productVersion` och `startDate` ger `422`, och så gör en tariff eller prisvillkor som inte gäller den dagen. En okänd version ger `404`.

## Tariff med faktorer: `tariff.v2`

En tariff med `calculationModel: "tariff.v2"` (ADR 0045) har samma livscykel och samma räkning som `tariff.v1`, men faktorerna är data:

- **Grundpremien** är en tabell över en eller två uppgifter ur katalogen, oftast art och försäkringsbelopp.
- **Härledda uppgifter** (`derived`) grupperar en uppgift först, till exempel ras till riskgrupp (`map`) eller ålder till åldersgrupp (`bands`). De läses som `derived.<kod>`.
- **Zonerna** (`zones`) ger uppgiften `holder.zone` från postnumret, med det längsta matchande prefixet.
- **Faktorerna** gäller i ordning. Varje faktor har en kod, etiketter per språk och en sort:
  - `bands`: ett heltal, där det högsta `from` som inte är över värdet gäller
  - `map`: ett värde till faktor
  - `grid`: två uppgifter, för samverkan, till exempel åldersgrupp × riskgrupp
- **Ett villkor** (`when`) gör att en faktor bara gäller ibland.
- **`default`** är faktorn för ett värde som saknas eller inte står i tabellen. Utan förval går ett sådant värde inte att prissätta, och svaret blir `422`.

Tabellens nycklar är värdet som text: en kod, `true` eller `false`, eller ett heltal.

**Ett villkor** är ett jämförande eller en kombination:
- `{ "fact": "animal.species", "op": "eq", "value": "horse" }`, där operatorerna är `eq`, `ne`, `in` (en lista), `gte`, `lt` och `between` (två gränser, båda med)
- `all`, `any` eller `not` av andra villkor, högst tre nivåer

Ett jämförande på en uppgift som inte är känd gäller inte.

**Exempel:** en faktor för tävlingshästar, med bolagets egna fält `usage`:

```json
{ "code": "competition", "labels": { "sv": "Tävlingshäst" },
  "when": { "all": [ { "fact": "animal.species", "op": "eq", "value": "horse" },
                     { "fact": "animal.field.usage", "op": "eq", "value": "competition" } ] },
  "kind": "map", "fact": "animal.field.usage", "values": { "competition": 14000 } }
```

och samverkan mellan ålder och rasgrupp:

```json
{ "derived": [
    { "code": "risk", "kind": "map", "fact": "animal.breed", "values": { "dog-bulldog": "high" }, "default": "normal" },
    { "code": "age-group", "kind": "bands", "fact": "animal.ageYears",
      "bands": [ { "from": 0, "value": "young" }, { "from": 7, "value": "senior" } ] } ],
  "factors": [
    { "code": "age-risk", "kind": "grid", "facts": ["derived.age-group", "derived.risk"],
      "values": { "young": { "normal": 10000, "high": 12000 }, "senior": { "normal": 13000, "high": 17000 } } } ] }
```

**Kontrollen** sker när versionen sparas. Varje uppgift ska finnas i katalogen, med bolagets egna fält. Sorten och operatorn ska passa uppgiftens typ, och en kod ska finnas där koderna är kända: fasta listor, tariffens zoner och de härledda uppgifternas koder. Felen kommer som en lista med `422`.

**I förklaringen** blir varje faktor ett steg med `code: "factor"`, faktorns egen kod i `factor`, och värdet den kom från i `basis`. `facts.used` har värdet av varje uppgift tariffen läste, och `null` för en uppgift som inte var känd. Andra uppgifter finns inte där. `inputHash` räknas över dem, så en uppgift som tariffen inte läste ändrar inte priset eller hashen.

```json
{ "code": "factor", "factor": "neutered", "value": 9500, "basis": "true", "amount": 370500 }
```

**Från `tariff.v1`:** funktionen `tariffV2From` i `pricing-core` gör om en `tariff.v1` till en `tariff.v2` som ger samma pris i varje steg. `priceTermsV2From` gör samma sak med prisvillkor. API:t ger omvandlingen utan att spara något, så att ett nytt utkast kan börja från den:

```
GET /v1/rule-sets/SE-HUND-TARIFF/versions/1/v2-content
→ { "calculationModel": "tariff.v2", "content": { "market": "SE", "base": { "facts": ["animal.species", "cover.annualLimit"], … }, "factors": [ … ] } }
```

En version med en annan modell än `tariff.v1` eller `price-terms.v1` ger `422`. Back office har knappen **Nytt utkast som tariff.v2** (eller **som price-terms.v2**) på en sådan version.


## Vad priset sparar

Priset sparar inte postnumret, bara zonen (GDPR artikel 5.1 c). Svaret har:
- `facts` med ålder, riskgrupp (bara `tariff.v1`), zon och dagar, och för `tariff.v2` uppgifterna tariffen läste (`used`)
- tariffens version och kontrollsumma
- `inputHash`

Samma uppgifter ger samma `inputHash`.

## Tariffens fält

En tariffversion skapas med `POST /v1/rule-sets/{serie}/versions` och `calculationModel: "tariff.v1"`, eller `"tariff.v2"` med fälten i avsnittet ovan. Den har samma livscykel som skaderegler (se [Produktkonfiguration](produktkonfiguration.md#regeluppsättningar)). En serie innehåller antingen tariffer eller skaderegler, aldrig båda.

| Fält | Betyder |
| --- | --- |
| `market`, `currency` | Marknad och valuta |
| `basePremiums` | `species`, `annualLimit` och `amount` per år, i öre |
| `ageBands` | `species`, `fromYears` och `bp`. Varje art måste ha ett band från 0 år. |
| `breedGroups`, `defaultBreedGroup`, `breedGroupFactors` | Ras till riskgrupp, förvald grupp, och faktor per grupp |
| `deductibleFactors` | Faktor per självriskalternativ i produkten |
| `zones`, `defaultZone`, `zoneFactors` | Postnummerprefix till zon, förvald zon, och faktor per zon |
| `minimumAnnual` | Lägsta premie per år |
| `roundTo` | Avrundning, till exempel `100` för hela kronor |
| `lifeRates` | Livförsäkringens premie: `species`, `fromYears` och `bp`, en andel av livbeloppet per år efter ålder. Varje art måste börja på 0 år. Utelämnad: tariffen prissätter inte livet. |

Faktorer anges i baspunkter, där 10 000 betyder 1,0.

**I back office** redigeras en tariff och prisvillkor i ett formulär under **Regler och tariffer**, med samma livscykel som andra regler. Formuläret visar belopp i kronor, faktorer som decimaltal och rabatter i procent, och tabellerna en rad per post. Exempel ur exempeltariffen:

```
Grundpremier per år:   dog; 30000; 2400
Ålder:                 dog; 7; 1.3
Faktor per zon:        city = 1.15
Kampanjkoder:          PUPPY2026; 2026-01-01; 2027-01-01; 20; new
```

Formuläret säger vad som är fel innan något skickas, till exempel en zon utan faktor eller en art utan åldersband från 0 år. Det går också att växla till JSON.

**En `tariff.v2`** har ett eget formulär:
- **Grundpremien:** en eller två uppgifter väljs ur katalogen, och tabellen skrivs en rad per kombination med premien sist, till exempel `dog; 60000; 3000`.
- **Zonerna:** som i `tariff.v1`, postnummerprefix = zon.
- **Grupperingar:** kod, sort (en kod per värde eller intervall av ett heltal), uppgift och tabell, till exempel `dog-bulldog = C`. Faktorerna läser sedan `derived.<kod>`.
- **Faktorer** i den ordning de räknas, med pilar för att flytta dem. En faktor har en kod, en sort (en faktor per värde, intervall eller en tabell över två uppgifter), en eller två uppgifter ur katalogen, en tabell, en valfri faktor för övriga värden, namn i förklaringen och ett valfritt villkor.

```
Kod: neutered   Sort: en faktor per värde   Uppgift: animal.neutered   Övriga: 1
Tabell:   true = 0.95
Villkor:  animal.species  är  dog
```

**Prisvillkor i `price-terms.v2`** är en lista med regler. En regel har en kod, rabatten i procent av grundpriset eller i kronor per år, en valfri exklusiv grupp, en valfri giltighet och ett valfritt villkor:

```
Kod: autogiro   Rabatt: ett belopp per år   Kronor per år: 100
Villkor:  holder.paymentMethod  är  autogiro
```

**Ett villkor** skrivs som rader med uppgift, operator och värde: är, är inte, är en av, är minst, är under och är mellan. Värden till *är en av* skiljs med komma, och *är mellan* tar två. Med flera rader väljs om alla eller något villkor ska gälla. Ett villkor med fler nivåer (`not`, eller `all` inne i `any`) visas inte som rader. Det behålls som det är och redigeras som JSON.

Värdena skrivs som uppgiften har dem: koder som de är, ja och nej som `true` och `false`, och heltal som tal. Årsbeloppet `cover.annualLimit` skrivs i kronor. Formuläret säger vilken faktor eller regel som är fel, och API:t kontrollerar sedan mot katalogen. Sammanfattningen på versionens sida visar faktorerna och reglerna i ordning, med sina villkor.

## Simulering mot sparade priser

En tariff eller prisvillkor kan prövas mot de priser som redan sparats, innan versionen publiceras (ADR 0018, 0030). Det görs med samma anrop som för skaderegler, `POST /v1/rule-sets/{serie}/versions/{v}/simulations`, och rättigheten `rules:simulate`. Se [Produktkonfiguration](produktkonfiguration.md) för svaret.

- **Vilka priser:** priserna på termer och ändringar av termer som börjar en dag i perioden `[from, to)`, från samma serie och inom anroparens omfång. En dag räknas när dess början, kl. 00:00 UTC, ligger i perioden.
- **Hur:** varje pris räknas om från det sparade underlaget. Versionen som prövas ersätter den version av samma sort som priset räknades med. Den andra sorten, prisvillkoren eller tariffen, stannar kvar på den version priset hade.
- **Okända uppgifter:** en uppgift som det sparade priset inte läste sparades inte (ADR 0045). En version som läser en ny uppgift, till exempel kastrering, ser den därför som okänd.
- **Manuellt pris:** priset räknas om, men märks med `manual`, eftersom premien som debiteras står kvar.
- **Fel:** ett pris som versionen inte kan räkna ut, till exempel för ett belopp den saknar grundpris för, räknas i `failed` med sitt skäl. Det tas inte med i summorna.

Inget sparas, debiteras eller bokförs.

*Inte byggt än:* skatt per marknad.
