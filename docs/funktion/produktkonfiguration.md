# Produktkonfiguration

Vad en produkt och en policy styr i skaderegleringen, och hur det ställs in.

> **Läge:** Produkter och produktversioner finns i modulen `catalog` (se [Produkter och produktversioner](#produkter-och-produktversioner)). Produktens skaderegler är versionerade regeluppsättningar i modulen `decisioning`, och produktversionen pekar på deras serie. Båda ändras via API och publiceras med fyra ögon.

Inställningarna ligger på två ställen:

- **Produktens skaderegler** gäller alla policyer på en produktversion: vad som ersätts, diagnosgrupper och gränsen för automatisk reglering.
- **Policyns villkor** gäller en försäkring: försäkringsbelopp, självrisk, karenstid och undantag. De kommer från produkten när policyn tecknas men kan skilja sig per policy, till exempel om kunden har valt en högre självrisk.

## Produktens skaderegler

Versioneras med produkten, till exempel `SE-HUND-2026.2`. Ett beslut sparar vilken version som användes.

| Fält | Betyder | Exempel (Sverige, hund) |
| --- | --- | --- |
| `rulesVersion` | Reglernas version | `SE-HUND-2026.2` |
| `market` | Marknaden reglerna gäller | `SE` |
| `vatReimbursable` | Ersätts momsen på veterinärfakturan? | `true` |
| `nonReimbursableCategories` | Fakturakategorier som aldrig ersätts | `food` |
| `diagnosisGroups` | Diagnoskod → diagnosgrupp. Styr självriskperioder och hur undantag tolkas. | `ORA-OTIT` → `ora`, `ORT-KORSBAND-V` → `ortopedi-bakben` |
| `autoSettleMax` | Högsta ersättning som beslutas utan handläggare | 1 000 000 (10 000 kr) |
| `informationRequest` | Valfritt. Dagar från en begäran om komplettering till påminnelsen (`reminderAfterDays`) och till svarsdatumet (`expiresAfterDays`), 1–365 (ADR 0036). Utan fältet gäller 14 och 30. | `{ "reminderAfterDays": 10, "expiresAfterDays": 21 }` |

**Diagnosgrupper** är det viktigaste valet. Två diagnoser i samma grupp delar självriskperiod, och ett undantag för en diagnos gör att andra diagnoser i samma grupp granskas. För breda grupper ger fler skador som granskas manuellt. För smala grupper ger kunden fler fasta självrisker.

## Policyns villkor för veterinärvård

| Fält | Betyder | Exempel (Bella) |
| --- | --- | --- |
| `annualLimit` | Försäkringsbelopp per försäkringsår | 6 000 000 (60 000 kr) |
| `waitingPeriodDays` | Karenstid från första tecknandet | 30 dagar |
| `deductible.fixed` | Fast självrisk | 200 000 (2 000 kr) |
| `deductible.fixedPer` | När den fasta självrisken tas ut, se nedan | `period` |
| `deductible.periodDays` | Periodens längd, när `fixedPer` är `period` | 125 dagar |
| `deductible.periodEndsAtRenewal` | Slutar perioden när försäkringsåret slutar? Se nedan. | `false` (standard) |
| `deductible.raiseInOpenPeriod` | Gäller en höjd fast självrisk från förnyelsen också i en öppen period? Se nedan. | `false` (standard) |
| `deductible.variableBp` | Rörlig självrisk i baspunkter (2500 = 25 %) | 2500 |
| `deductible.variableBpByAge` | Högre rörlig självrisk från en viss ålder | *(inte satt för Bella)* |

### Modeller för fast självrisk

| `fixedPer` | Fast självrisk tas ut | Vanligt i |
| --- | --- | --- |
| `period` | En gång per period och diagnosgrupp. Perioden börjar på första behandlingsdagen. | Norden |
| `claim` | På varje skada | Flera andra europeiska marknader |
| `policy_year` | En gång per försäkringsår, oavsett diagnos | Vissa produkter |

### Självriskperiod över förnyelse

En period kan vara öppen när försäkringen förnyas. Inställningen `periodEndsAtRenewal` avgör vad som händer då.

Exempel: Bella behandlas för öroninflammation 1 februari 2027, och en period öppnas till 6 juni. Försäkringen förnyas 1 april. 15 april kommer hon tillbaka med samma diagnos, och fakturan är på 4 000 kr.

| | `false` (standard): perioden fortsätter | `true`: perioden slutar vid förnyelsen |
| --- | ---: | ---: |
| Perioden gäller till | 6 juni 2027 | 1 april 2027 |
| Fast självrisk 15 april | 0 kr | 2 000 kr |
| Rörlig självrisk 25 % | 1 000 kr | 500 kr |
| **Ersättning** | **3 000 kr** | **1 500 kr** |

- **Standard är att perioden fortsätter.** En sjukdom ger en fast självrisk, oavsett när förnyelsen sker.
- **Villkoren när perioden öppnas avgör när den slutar.** Om inställningen eller den fasta självrisken ändras vid förnyelsen påverkas bara nya perioder, utom med `raiseInOpenPeriod` (nedan).
- **En höjd fast självrisk i en öppen period** (`raiseInOpenPeriod`, ADR 0044):
  - Med `false`, som är standard, behåller perioden den fasta självrisk den öppnades med.
  - Med `true` gäller en höjning vid förnyelsen från förnyelsen också i en öppen period, som i [Svedeas villkor](https://www.svedea.se/media/cn1dvf3e/villkor_hundforsakring_2026-01-01.pdf). Den första skadan efter förnyelsen i perioden betalar mellanskillnaden, en gång per period, och förklaringen visar steget `deductible_raise`.
  - En sänkning ger ingenting tillbaka.
  - En period från före 2026-12-02 vet inte vilken fast självrisk den öppnades med, så där tas ingen mellanskillnad ut.

  **Exempel:** i tabellen ovan höjs den fasta självrisken från 2 000 kr till 3 000 kr vid förnyelsen 1 april. Med `raiseInOpenPeriod` betalar skadan 15 april 1 000 kr i fast självrisk, och en skada 1 maj i samma period ingenting.
- **Den rörliga självrisken räknas alltid per skada** med de villkor som gäller på behandlingsdagen.
- **Försäkringsbeloppet börjar alltid om** vid förnyelsen, oavsett inställningen.

- **Perioden fortsätter bara med oavbrutet skydd** (ADR 0044): genom förnyelser och ändringar, men inte över ett avslut, ett uppehåll eller en ny ägare som tagit över policyn. Efter något av dem öppnar nästa skada en ny period med en ny fast självrisk. En period från före 2026-12-02 följer djuret som förut.

**Exempel:** Bella behandlas för öroninflammation 4 juni, och perioden gäller 125 dagar. 15 augusti säljs Bella, och den nya ägaren tar över policyn. 1 september kommer hon tillbaka med samma diagnos. Perioden från juni gällde den förra ägaren, så den nya ägaren betalar en fast självrisk på 2 000 kr.

### Rörlig självrisk efter ålder

Exempel: 20 % som grund, 30 % från 8 år och 40 % från 10 år:

```json
"variableBp": 2000,
"variableBpByAge": [{ "fromAgeYears": 8, "bp": 3000 }, { "fromAgeYears": 10, "bp": 4000 }]
```

Åldern räknas på behandlingsdagen. Det högsta steget som gäller används.

## Undantag (klausuler)

Ett undantag gäller ett enskilt djur, till exempel *hälta höger bakben* från 12 september 2025. Det har en eller flera diagnoskoder och en giltighetstid.

- **Samma diagnoskod** som skadan: avslag.
- **Annan diagnos i samma grupp**: skadan granskas av en handläggare, som avgör om det finns ett samband.

## Två marknader i samma motor

Exempeldata innehåller också en påhittad EUR-marknad (Rex, en hund i `DE`), som visar att samma motor bär andra modeller:

| | Sverige (Bella) | EUR-exempel (Rex) |
| --- | --- | --- |
| Fast självrisk | 2 000 kr per period om 125 dagar | 50 EUR per skada |
| Moms ersätts | Ja | Nej |
| Rörlig självrisk | 25 % | 20 %, 30 % från 8 år |
| Automatisk reglering upp till | 10 000 kr | 500 EUR |

## Regeluppsättningar

Produktens skaderegler (tabellen ovan) är en **regelserie**, till exempel `SE-HUND-VV`, med numrerade versioner (ADR 0021). Varje version har innehållet, beräkningsmodellen (`vet-care.v1`) och ett datum den gäller från.

**Livscykel:**

| Steg | Anrop | Rättighet | Gör |
| --- | --- | --- | --- |
| Utkast | `POST /v1/rule-sets/{serie}/versions` | `rules:write` | Skapar nästa version som utkast. Utkastet kan ändras med `PUT .../versions/{v}`. |
| Granskning | `POST .../versions/{v}/submissions` | `rules:write` | Låser innehållet och räknar ut kontrollsumman. |
| Tillbaka | `POST .../versions/{v}/returns` | `rules:publish` | Skickar tillbaka till utkast, med en motivering. |
| Publicering | `POST .../versions/{v}/publications` | `rules:publish` | En annan person än den som skickade till granskning. Versionen ändras aldrig efter detta. |
| Avveckling | `POST .../versions/{v}/retirements` | `rules:publish` | Används inte längre för nya bedömningar. Kräver en motivering. |

**Vilken version en skada får:** den publicerade version som har det senaste `effectiveFrom` som inte ligger efter behandlingsdatumet. Utkast och avvecklade versioner används aldrig. Två publicerade versioner i samma serie kan inte gälla från samma datum. Saknas publicerade regler för behandlingsdatumet svarar skademotorn `409`.

**Exempel:** version 1 gäller från 1 januari 2026 med `autoSettleMax` 10 000 kr. Version 2 gäller från 1 juni med 1 000 kr. En öroninflammation 4 juni på 1 500 kr bedöms då med version 2 och går till handläggare. Samma skada behandlad 30 maj hade bedömts med version 1 och beslutats automatiskt.

**Alla serier:** `GET /v1/rule-sets` (rättighet `rules:read`) listar varje serie med vad den innehåller (`claims-rules`, `tariff`, `price-terms` eller `underwriting`, se [Teckning](teckning.md)) och versionernas status.

**Simulering före publicering:** `POST /v1/rule-sets/{serie}/versions/{v}/simulations` med `{ "from": …, "to": … }` (rättighet `rules:simulate`). Versionens regler, vanligtvis ett utkast, körs mot de sparade underlagen för beslut i perioden. Det gäller varje ärendes senaste beslut, från samma serie och inom anroparens omfång. Inget sparas eller bokförs. Svaret visar:

| Fält | Betyder |
| --- | --- |
| `decisions` | Hur många beslut som simulerades |
| `changed` | Hur många som hade fått ett annat förslag, läge eller belopp |
| `modeChanged` | Hur många som hade flyttats mellan automatiskt och manuellt (`autoToManual`, `manualToAuto`) |
| `totals` | Beslutad och simulerad ersättning per valuta |
| `items` | De beslut som ändras (högst 200), med belopp före och efter |

**Exempel:** ett utkast sänker `autoSettleMax` från 10 000 kr till 1 000 kr. Simuleringen mot november visar att 1 av 2 beslut ändras: öroninflammationen på 1 500 kr hade gått till handläggare (`autoToManual: 1`), men beloppet är detsamma. Ett annat utkast som ersätter foder höjer korsbandsoperationens ersättning med 315 kr (25 % rörlig självrisk på 420 kr).

Varje beslut simuleras för sig, med den självriskperiod och det förbrukade belopp det hade. Följdeffekter mellan skador, till exempel att en ändrad självriskperiod påverkar nästa skada, simuleras inte. Ett beslut som avvek från förslaget behåller sitt utfall.

Svaret för skaderegler har `kind: "claims"`. **En tariff eller prisvillkor** simuleras i stället mot sparade priser, se [Pris](pris.md#simulering-mot-sparade-priser). Svaret har då `kind: "prices"`:

| Fält | Betyder |
| --- | --- |
| `prices` | Hur många sparade priser från serien som räknades om |
| `changed` | Hur många som hade fått en annan premie per år eller för termen |
| `failed` | Hur många som versionen inte kunde räkna ut |
| `totals` | Årspremierna före och efter per valuta, för de priser som gick att räkna ut |
| `items` | Priserna som inte gick att räkna ut och de som ändras (högst 200) |

```
POST /v1/rule-sets/SE-HUND-EXTRA-TARIFF/versions/3/simulations
{ "from": "2026-12-01T00:00:00Z", "to": "2027-01-01T00:00:00Z" }

{ "kind": "prices", "rulesVersion": "SE-HUND-EXTRA-TARIFF@3", "calculationModel": "tariff.v1",
  "prices": 4, "changed": 4, "failed": 0,
  "totals": [{ "currency": "SEK", "prices": 4, "storedAnnual": 2544400, "simulatedAnnual": 2765900 }],
  "items": [{ "policyId": "pol_…", "termNo": 1, "from": "2026-12-04", "currency": "SEK",
              "stored": { "version": "SE-HUND-EXTRA-TARIFF@1", "annualPremium": 618900, "termPremium": 618900 },
              "simulated": { "annualPremium": 672800, "termPremium": 672800 },
              "annualDelta": 53900, "manual": false }, …] }
```

Teckningsregler kan inte simuleras än och svarar `422`.

**Spårbarhet:** bedömningen visar `rulesVersion` (till exempel `SE-HUND-VV@2`) och `rulesChecksum`. Hela regelinnehållet sparas i beslutets underlag, så ett gammalt beslut räknas om med exakt de regler det fattades med, även efter att versionen avvecklats.

## Produkter och produktversioner

En produktversion säger vad som kan säljas och med vilka val (ADR 0023). Id:t är `<produkt>@<version>`, till exempel `SE-HUND-VV-LIV@2026.2`, och det är detta id som policyn sparar.

| Fält | Betyder | Exempel |
| --- | --- | --- |
| `market`, `currency` | Marknad och valuta | `SE`, `SEK` |
| `species` | Arter ur [referensdatan](referensdata.md) | `["dog"]` |
| `names` | Namn per språk | `{ "en": "Dog insurance, vet care and life", "sv": "Hundförsäkring, veterinärvård och liv" }` |
| `ruleSeries` | Regelserien skador bedöms med | `SE-HUND-VV` |
| `tariffSeries` | Tariffserien priset räknas med ([Pris](pris.md)). Utelämnad: premien anges för hand. | `SE-HUND-TARIFF` |
| `priceTermsSeries` | Prisvillkoren, alltså rabatter efter grundpriset. Bara med `tariffSeries`. | `SE-HUND-TERMS` |
| `underwritingSeries` | Teckningsreglerna för nya policyer ([Teckning](teckning.md)). Då tecknas policyn med en ansökan. Utelämnad: policyn tecknas direkt, utan frågor. Vid granskningen måste en version vara i kraft när försäljningen börjar och ha åldersgränser för varje art. | `SE-HUND-UW` |
| `salesFrom`, `salesTo` | Säljperiod, där `salesTo` är första dagen den inte säljs. Utan `salesTo` säljs den tills vidare. | `2026-01-01` |
| `vetCare.annualLimits` | Valbara försäkringsbelopp | 30 000, 60 000 och 120 000 kr |
| `vetCare.deductibles` | Valbara självrisker, var och en med kod, namn och villkor (se [Policyns villkor](#policyns-villkor-för-veterinärvård)) | `standard`: 2 000 kr per period och 25 %. `high`: 4 000 kr per period och 25 %. |
| `vetCare.defaultAnnualLimit`, `defaultDeductible` | Standardval | 60 000 kr, `standard` |
| `vetCare.waitingPeriodDays` | Karenstid | 30 dagar |
| `policy.midTermCancellation` | Kundens uppsägning under termen (ADR 0029). `term-end`: bindningstiden ut, och policyn upphör när termen slutar. `immediate`: dagen efter uppsägningen, med premien för resten av termen tillbaka. Uppsägning när behovet faller bort och ånger är alltid tillåtna. | `term-end` (förval) |
| `policy.termMonths` | Termens längd i månader, vid tecknande och varje förnyelse. Marknaden sätter taket, i Sverige 12 (FAL 3 kap. 2 §). | 12 (förval) |
| `policy.renewalLeadDays` | Dagar före förfallodagen som förnyelsen körs, 1–120 och kortare än termen. Om pris eller villkor ändras vid förnyelsen bör kunden få besked mer än en månad före förfallodagen. | 45 (förval) |
| `policy.transferAcceptanceDays` | Dagar som en ny ägare har på sig att godkänna en överlåten policy | 30 (förval) |
| `policy.applicationExpiryDays` | Dagar som en ansökan får vänta på manuell prövning innan den går ut ([Teckning](teckning.md#manuell-prövning)), 1–90 | 30 (förval) |
| `policy.offerValidDays` | Dagar som priset i en offert gäller, från dagen offerten görs ([Offerter](offerter.md)), 1–90 | 30 (förval) |
| `policy.maxStartAheadDays` | Hur många dagar efter dagen för tecknandet en ny policy får börja, 0–365. Priset och teckningsreglerna bestäms den dag policyn tecknas, så en start långt fram skulle låsa dem länge. 0 betyder att policyn börjar samma dag. Gäller tecknande, ansökan, en persons godkännande av en ansökan och prisindikationen, inte förnyelse. | 90 (förval) |
| `billing.paymentIntervals` | Betalningsintervallen kunden får välja: `year`, `half-year`, `quarter` och `month` ([Premier och betalningar](premier.md)) | `["year"]` (förval) |
| `billing.defaultPaymentInterval` | Intervallet när inget väljs. Ett av `paymentIntervals`. | `year` (förval) |
| `billing.installmentFee` | Avgift per delbetalning i minsta enhet, 0–100 000. Tas bara när intervallet är kortare än ett år. | 0 (förval) |
| `billing.invoiceLeadDays` | Dagar före förfallodagen som en delbetalning kommer med på en faktura, 1–60. Sparas på premieplanen när den görs, och faktureringen använder planens värde (ADR 0040). En senare premie förfaller tidigast en månad efter fakturan (FAL 5 kap. 1 §), så under 31 dagar flyttas förfallodagen. | 31 (förval) |
| `billing.offsetUnpaidPremium` | Kvitta försäkringstagarens obetalda, förfallna premie mot en ersättning innan den betalas ut, där marknaden tillåter det ([Premier och betalningar](premier.md#kvittning-av-obetald-premie)). Aldrig när en klinik får ersättningen. | `false` (förval) |
| `life` | Livförsäkring som valfritt moment (ADR 0043), se [Livförsäkring](#livförsäkring). Utelämnad: produkten har ingen. | `SE-HUND-VV-LIV` |
| `documents` | Produktens dokument till kunden (ADR 0032), se [Produktens dokument](#produktens-dokument) | villkor, förköpsinformation och faktablad på svenska och engelska |

Inställningarna under `policy` och `billing` kan utelämnas, och då gäller förvalen. De låses med resten av innehållet när versionen publiceras.

### Produktens dokument

Dokumenten ligger i bolagets arkiv. Produktversionen har adressen och en kontrollsumma för varje dokument, så att det går att visa exakt vilket dokument kunden fick se (ADR 0032).

| Fält | Betyder |
| --- | --- |
| `type` | `terms` (villkoren), `pre-contract` (förköpsinformationen) eller `ipid` (faktabladet enligt IDD artikel 20) |
| `language` | Språket, ISO 639-1, till exempel `sv` |
| `uri` | Dokumentets adress i bolagets arkiv |
| `sha256` | Kontrollsumman av dokumentets bytes, med små bokstäver |

```json
"documents": [
  { "type": "terms", "language": "sv", "uri": "https://documents.example.com/se-hund-plus/2026.1/terms-sv.pdf", "sha256": "c4aa50fc…" },
  { "type": "pre-contract", "language": "sv", "uri": "https://documents.example.com/se-hund-plus/2026.1/pre-contract-sv.pdf", "sha256": "704d4d94…" },
  { "type": "ipid", "language": "sv", "uri": "https://documents.example.com/se-hund-plus/2026.1/ipid-sv.pdf", "sha256": "75833243…" }
]
```

- **Ett dokument per typ och språk.**
- **Låses med innehållet.** Dokumenten ingår i produktens kontrollsumma, så ett nytt dokument kräver en ny produktversion.
- **Granskningen kräver marknadens språk.** En produkt med dokument måste ha alla tre typerna på marknadens språk, i Sverige svenska (FAL 2 kap. 1 §). Andra språk får finnas utöver dem.
- **En produkt utan dokument** fungerar som förut, och kundens godkännande anger då inga dokument.
- **Godkännandet anger dokumenten.** Vid tecknande och ansökan anger kanalen vilka dokument kunden fick se ([Policyer](policyer.md)).

**Livscykel:**

| Steg | Anrop | Rättighet | Gör |
| --- | --- | --- | --- |
| Utkast | `POST /v1/products/{produkt}/versions` med `version`, `content`, `salesFrom` | `catalog:write` | Skapar ett utkast. Det kan ändras med `PUT .../versions/{v}`. |
| Granskning | `POST .../versions/{v}/submissions` | `catalog:write` | Låser innehållet. Arterna måste vara aktiva, och regelserien måste ha en publicerad version som gäller när försäljningen börjar. |
| Tillbaka | `POST .../versions/{v}/returns` | `catalog:publish` | Tillbaka till utkast, med motivering |
| Publicering | `POST .../versions/{v}/publications` | `catalog:publish` | En annan person än den som skickade till granskning. Ingen annan version av produkten får säljas under samma period. |
| Avsluta försäljning | `POST .../versions/{v}/sales-endings` med `salesTo` och `reason` | `catalog:publish` | Tidigast i dag och bara tidigare än ett befintligt slutdatum |

En publicerad version ändras aldrig utom slutdatumet för försäljningen. Policyer som redan har versionen behåller den, och skademotorn hittar fortfarande dess regelserie.

**Läsa:**
- `GET /v1/products` ger alla produkter med deras versioner och status (rättighet `catalog:read`), till exempel för en lista i ett gränssnitt.
- `GET /v1/product-versions?onSale=2026-11-15&market=SE&species=dog` ger versionerna som säljs den dagen. Det är högst en per produkt.
- `GET /v1/products/{produkt}/versions/{v}/vet-care-terms?annualLimit=3000000&deductible=high` ger de villkor en policy får med kundens val. Ett val som utelämnas ger standardvalet. Ett val som inte finns i produkten ger `422`.

**Exempel:** version `2026.2` säljs från 1 januari 2026. Version `2027.1` med högre självrisk ska börja säljas 1 januari 2027. Den som publicerar avslutar först försäljningen av `2026.2` till `2027-01-01` och publicerar sedan `2027.1` med `salesFrom` `2027-01-01`. Bella, som har `2026.2`, får fortfarande sina skador bedömda med regelserien `SE-HUND-VV`.

**Så hittar skademotorn reglerna:** policyns produktversion ger regelserien, och regelserien ger den version som gäller på behandlingsdatumet. Om produktversionen inte finns eller inte är publicerad svarar skademotorn `409`.

Priset ställs in med tariff och prisvillkor, se [Pris](pris.md).

## Livförsäkring

Livförsäkringen är ett valfritt moment (ADR 0043). Den ger en engångsersättning om djuret dör, eller måste avlivas, på grund av sjukdom eller olycksfall, innan det fyllt en viss ålder. Kunden väljer ett belopp, eller inget, när policyn tecknas.

| Fält | Betyder | Exempel i `SE-HUND-VV-LIV` |
| --- | --- | --- |
| `life.sums` | Livbeloppen kunden kan välja | 10 000, 20 000 och 30 000 kr |
| `life.maxEntryAgeYears` | Högsta ålder i hela år på dagen livet läggs till | 6 |
| `life.endsAtAgeYears` | Skyddet upphör dagen djuret fyller så många år | 10 |
| `life.endsAtAgeByBreed` | Andra åldrar för vissa raser, valfritt | – |
| `life.valueByAge` | Andelen av beloppet som betalas efter ålder på dödsdagen, i baspunkter. Börjar på 0 år och stiger aldrig med åldern. | 100 % till 6 år, 75 % från 6, 50 % från 8 |
| `life.waitingPeriodDays` | Karens för sjukdom från dagen livet lades till. Ett olycksfall har ingen. | 30 |

- **Med tariff:** vid granskningen måste tariffen ha livsatser för varje art ([Pris](pris.md#livförsäkringens-premie)).
- **Policyn sparar villkoren:** livet sparas på termen med beloppet, när det började och när det upphör, och villkoren ovan kopieras dit ([Policyer](policyer.md#livförsäkring)).

Livskadan bedöms enligt [Skadereglering](skadereglering.md#livskada).

Livet ställs in i back office i produktformuläret och tariffens formulär, se [Back office](backoffice.md#produkter-och-regler).

Livet kan ändras under termen enligt [Policyer](policyer.md#ändra-livet-under-termen).
