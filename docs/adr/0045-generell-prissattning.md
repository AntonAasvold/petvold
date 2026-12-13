# 0045. Generell prissättning: faktorer och rabatter som regler

- Status: Beslutad
- Datum: 2026-12-03, beslutad 2026-12-13

## Sammanhang

Tariffen (ADR 0030) är data, men dess form är kod.

- **Faktorerna är fasta.** `tariff.v1` har ålder, ras, självrisk och zon. Det finns inget sätt att lägga till en faktor. Kastrering finns redan på djuret men kan inte påverka priset. Ingen faktor kan heller bero på hästens användning, betalningsintervallet eller hur länge kunden har varit försäkrad.
- **Rabatterna är två sorter.** `price-terms.v1` har grupprabatter och kampanjkoder. Några exempel som kräver kod i dag:
  - rabatt för kunder som har fler försäkringar
  - rabatt för kunder som betalar med autogiro
  - rabatt för trogna kunder
  - rabatt för en ras under en kampanj
- **Faktorer kan inte samverka.** ADR 0030 säger att kurvor och samverkan mellan faktorer kräver en ny beräkningsmodell. Ett exempel på samverkan är att ålder slår olika för olika riskgrupper.

Målet är att en produktägare ska kunna lägga till priskomponenter och rabatter utan en ny version av Petvold. Kraven från ADR 0030 gäller fortfarande:
- **Spårbart.** Varje pris ska kunna förklaras och räknas om.
- **Förklarat steg för steg.** Kunden ska kunna se vad som gav priset.
- **Bara heltal.**
- **Samma pris** vid prisindikation, tecknande, ändring och förnyelse.

Det finns också gränser som inte är tekniska:
- **Kön** får inte påverka premien. Det gäller försäkringstagarens kön (direktiv 2004/113/EG och EU-domstolens dom i Test-Achats, C-236/09).
- **Uppgiftsminimering:** priset ska bara använda och spara de uppgifter det behöver (GDPR artikel 5.1 c).
- **Pris efter lojalitet** granskas av tillsynen. EIOPA har ett tillsynsuttalande om att olika kunder får olika pris för samma risk, till exempel när trogna kunder får betala mer (*price walking*).

## Beslut

### 1. Uppgifterna: en katalog som Petvold äger, och egna fält som bolaget äger

Priset kan bara bero på **uppgifter i katalogen**.

Varje uppgift har en nyckel, en typ (`integer`, `boolean`, `code` eller `date`), en ägande modul och de tillfällen den finns vid: prisindikation, tecknande, ändring och förnyelse.

**Inbyggda uppgifter** läses genom portar, så ingen modul läser en annans tabeller (ADR 0001).

| Nyckel | Från | Typ |
| --- | --- | --- |
| `animal.species`, `animal.breed`, `animal.sex`, `animal.neutered` | Djurregistret | kod, kod, kod, ja/nej |
| `animal.ageYears`, `animal.ageMonths` | Födelsedatum och termens första dag | heltal |
| `cover.annualLimit`, `cover.deductible`, `cover.life` | Valen på policyn | heltal, kod, ja/nej |
| `term.months`, `term.paymentInterval`, `term.transaction` | Termen, där `transaction` är `issue`, `change` eller `renewal` | heltal, kod, kod |
| `holder.zone` | Försäkringstagarens postnummer, via tariffens zontabell. Bara zonen sparas. | kod |
| `holder.tenureYears` | Hela år sedan försäkringstagarens första policy som inte har upphört | heltal |
| `holder.otherActivePolicies` | Försäkringstagarens andra aktiva policyer | heltal |
| `holder.paymentMethod` | Betalarkontots sätt, `invoice` eller `autogiro` | kod |
| `group.kind`, `group.memberNo` | Policyns grupp och plats i den (ADR 0007) | kod, heltal |
| `sale.campaignCode`, `sale.channel` | Det kanalen anger | kod |

**Egna fält** är bolagets uppgifter.
- Exempel är hästens användning (`family`, `breeding` eller `competition`) eller om hunden används i tjänst.
- Ett fält definieras i referensdatan (ADR 0022) som sorten `price-field`, med nyckel, typ, tillåtna koder, etiketter per språk och om det gäller djuret eller policyn.
- Värdena sparas på djurets revision eller på policyns version, med historik som allt annat där.
- Nyckeln blir `animal.field.<nyckel>` eller `policy.field.<nyckel>`.

**Uppgifter om försäkringstagaren som person finns aldrig i katalogen.** Det gäller kön, ålder, medborgarskap och språk. Petvold tillåter dem alltså inte, inte ens som egna fält: ett eget fält kan bara gälla djuret eller policyn.

En ny inbyggd uppgift kräver kod, en liten ändring per uppgift. Skadehistorik ingår inte nu, se Frågor att avgöra.

### 2. Tariffen: `tariff.v2` med faktorer som tabeller

En tariff har:
- grundpremien som en tabell över en eller två uppgifter, oftast art och försäkringsbelopp
- en lista med **faktorer**
- lägsta premie och avrundning, som förut

Varje faktor har en kod och etiketter per språk, för förklaringen till kunden. Den har också en sort och kan ha ett villkor:

| Sort | Betyder | Exempel |
| --- | --- | --- |
| `bands` | Ett heltal till band, där det högsta `from` som inte är över värdet gäller | `animal.ageYears`: 0 → 1,0, 7 → 1,3, 10 → 1,6 |
| `map` | En kod eller ja/nej till faktor, med ett förval för värden som saknas | `animal.neutered`: `true` → 0,95, förval 1,0 |
| `grid` | Två uppgifter till faktor, för samverkan | `animal.ageYears` × riskgrupp |
| `prefix` | Längsta matchande prefix, för postnummer till zon | Som dagens zontabell |

- **En uppgift kan grupperas först.** Exempel: ras till riskgrupp med en `map` till kod. Gruppen blir en härledd uppgift som andra faktorer kan använda.
- **Ett villkor** (punkt 4) gör att faktorn gäller bara ibland. Exempel: en faktor för tävlingshästar gäller bara `animal.species = horse`.
- **Räkningen** är som i `tariff.v1`:
  - grundpremien gånger faktorerna i baspunkter med BigInt
  - lägsta premie
  - avrundning en gång, halvt uppåt
- **Förklaringen:** varje faktor blir ett steg i `breakdown` med sin kod, sitt värde och vad det kom från.

`tariff.v1` finns kvar. Gamla priser räknas om med sin modell, och dagens tariffer fungerar utan ändring. En `tariff.v1` kan göras om till en likvärdig `tariff.v2` automatiskt. Back office erbjuder det som ett nytt utkast.

### 3. Rabatterna: `price-terms.v2` med regler

En regel har:
- kod och etiketter per språk
- giltighet för termer som börjar inom `validFrom` och `validTo`
- ett **villkor**
- en **effekt**: en procent i baspunkter av grundpriset, eller ett belopp per år i minsta enhet
- valfritt en **exklusiv grupp**, där bara den bästa regeln i gruppen gäller

Så räknas rabatterna:
1. **Procentrabatterna:** de som gäller läggs ihop, med den bästa per exklusiv grupp.
2. **Taket:** summan begränsas av `maxTotalDiscountBp`.
3. **Beloppsrabatterna:** de dras av efter procentrabatterna.
4. **Lägsta premie:** priset blir aldrig lägre än tariffens lägsta premie.
5. **Avrundning:** priset avrundas igen.

Varje regel som gäller blir ett steg i förklaringen.

Dagens två sorter blir vanliga regler:
- **En grupprabatt** är `group.kind = litter och group.memberNo ≥ 2` i gruppen `group`.
- **En kampanj** är `sale.campaignCode = PUPPY2026`, och "bara nya policyer" uttrycks som `term.transaction = issue`.

Pålägg ligger i tariffen, inte i prisvillkoren. Prisvillkoren sänker bara.

### 4. Villkoren: ett litet språk som data, inte formler

Ett villkor är antingen ett jämförande eller en kombination.

- **Jämförande:** `{ "fact": "holder.tenureYears", "op": "gte", "value": 3 }`. Operatorerna är `eq`, `ne`, `in`, `gte`, `lt` och `between`.
- **Kombination:** `all`, `any` eller `not` av andra villkor. Djupet är högst 3.

Inga formler, variabler eller anrop.

Varje villkor kontrolleras när versionen skickas till granskning:
- uppgiften finns i katalogen
- operatorn passar typen
- en kod finns i referensdatan
- uppgiften finns vid de tillfällen regeln kan gälla

Ett fel ger `422` med en lista, som för `tariff.v1` i dag.

### 5. Priset sparar uppgifterna det använde

- **Bara det som användes sparas.** Priset sparar värdet av varje uppgift som en faktor eller en regel läste, och inget annat.
- **För försäkringstagaren sparas det härledda.** Det är zonen, inte postnumret, och antalet år, inte datumet.
- **Spårbarhet:** `inputHash` räknas över dessa värden och tariffens referens.
- **Omräkning** sker från de sparade värdena, så ett pris kan räknas om och förklaras även när djur eller kund har ändrats sedan dess (ADR 0018).
- **Vilken dag uppgifterna gäller:** de läses för termens första dag, eller för ändringsdagen vid en ändring.

### 6. Tillsynen: simuleringen visar vem som påverkas

Petvold förbjuder inte regler på `holder.tenureYears`, eftersom rabatt till trogna kunder är vanligt och tillåtet. Simuleringen av tariffer och prisvilkor, nästa punkt i färdplanen, ska visa hur priset ändras per uppgift. En regel som höjer priset för befintliga kunder mer än för nya syns då innan den publiceras.

Bedömningen av om prissättningen är rättvis ligger hos bolaget och dess compliance.

### 7. Back office

Tariffens och prisvillkorens formulär under **Regeluppsättningar** blir generella:
- **En faktor:** uppgiften väljs ur katalogen, tabellen skrivs en rad per värde, och ett villkor kan läggas till.
- **En regel:** villkoren skrivs som rader med uppgift, operator och värde, med `alla` eller `någon`. Effekten anges i procent eller kronor.
- **Egna fält** redigeras under **Referensdata**, och värdena på djurets och policyns sidor.

Det går fortfarande att växla till JSON.

### 8. Ordning

| Steg | Innehåll |
| --- | --- |
| P1 | Uppgiftskatalogen och egna fält: referensdatans sort `price-field`, värden på djuret och policyn i API:t |
| P2 | `tariff.v2` i `pricing-core` med faktorer, villkor och förklaring. `tariff.v1` kvar och omvandlingen till v2. |
| P3 | `price-terms.v2` med regler |
| P4 | Uppgifterna samlas genom portar vid prisindikation, tecknande, ändring och förnyelse, och sparas med priset |
| P5 | Back office: generella formulär och egna fält |
| P6 | Exempeldata och demo: en faktor för kastrering, en rabatt för autogiro och en för fler försäkringar |

## Konsekvenser

**Det blir lättare:**
- Nya faktorer och rabatter går att lägga till som data, med granskning av två personer, så länge uppgiften finns i katalogen eller kan bli ett eget fält.
- Samverkan mellan två faktorer går att uttrycka utan en ny modell.
- Förklaringen och omräkningen fungerar som förut, och fler priser blir jämförbara i simuleringen.

**Det blir svårare:**
- **Formulären** i back office blir mer abstrakta, och fel i en tariff blir lättare att göra. Kontrollen vid granskning och simuleringen blir därför viktigare.
- **Prisindikationen** tar emot fler uppgifter: egna fält och betalningssätt. Kanalerna behöver veta vilka uppgifter en produkt frågar efter. `GET` på tariffen ger därför listan över de uppgifter den använder, med typ och etiketter.
- **Två modeller** av tariff och prisvillkor finns parallellt tills `v1` inte används av något pris som kan räknas om. Det är för alltid, så `v1` blir kvar.

**Att hålla koll på:**
- **Prisets grund ändras under termen.** Om betalningssättet eller antalet policyer ändras under termen ändras inte priset förrän vid nästa ändring eller förnyelse. Det är samma regel som för ålder i dag.
- **Förköpsinformationen** bör nämna vad priset beror på, även egna fält. Petvold kan visa listan, men texten är bolagets.

## Alternativ

- **Ett fritt formelspråk:** till exempel en sandlåda med JavaScript eller ett uttrycksspråk som CEL eller JSONLogic med aritmetik. Det ger mest frihet, men priset blir svårt att granska för den som publicerar och svårt att förklara för kunden, och kontrollen före publicering kan inte se fel. Tabeller och villkor täcker de modeller som publika villkor och prisuppgifter beskriver.
- **Fler fasta faktorer i `tariff.v1`:** enklast att bygga, men varje ny faktor blir en ny version av Petvold, och det är det som ska bort.
- **Fria egna fält även om försäkringstagaren:** ger mer frihet, men gör det möjligt att prissätta på uppgifter som inte får användas. En uppgift om försäkringstagaren läggs till i katalogen av Petvold, med en bedömning.
- **Ett externt prissystem:** fortfarande möjligt via `PricingPort` (ADR 0030), men utan spårbarheten.

## Frågor som avgjordes

Beslutade 2026-12-13 med förslagen: ingen skadehistorik nu, beloppsrabatter och egna fält på policyn ingår.

1. **Skadehistorik som uppgift**, till exempel antal skador de senaste 12 månaderna, är vanligt för bil men ovanligt för djur och känsligt. Förslag: inte nu. Det kan bli en inbyggd uppgift senare, med en egen ADR.
2. **Beloppsrabatter:** behövs de, eller räcker procent? Förslag: ta med dem. De är billiga att bygga och vanliga i kampanjer, till exempel "100 kr första året".
3. **Egna fält på policyn** ger kanalen ett nytt fält att fylla i vid tecknande. Förslag: ta med dem. Exempel är "används i tjänst" eller "kund via uppfödare", som inte hör till djuret.

## Källor

- Rådets direktiv 2004/113/EG om likabehandling av kvinnor och män i fråga om tillgång till varor och tjänster, artikel 5. eur-lex.europa.eu
- EU-domstolen, mål C-236/09, Association belge des Consommateurs Test-Achats (2011). curia.europa.eu
- GDPR artikel 5.1 c, om uppgiftsminimering. eur-lex.europa.eu
- EIOPA, Supervisory statement on differential pricing practices in non-life insurance lines of business (2023). eiopa.europa.eu
- ADR 0001, 0007, 0018, 0022, 0030 och 0042.
