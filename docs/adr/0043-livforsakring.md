# 0043. Livförsäkring som moment

- Status: Beslutad
- Datum: 2026-11-30

## Sammanhang

Exempelprodukten heter "Hundförsäkring, veterinärvård och liv", men bara veterinärvård finns (granskningen 2026-11-15, F4). ADR 0023 lät momentet vänta tills motorn kunde bedöma det.

Konsumenternas Försäkringsbyrå beskriver livförsäkringen för hund så här (se Källor):
- **Vad den är:** ett tillägg till veterinärvårdsförsäkringen.
- **Vad den betalar:** en engångsersättning om djuret dör, eller måste avlivas, på grund av sjukdom eller olycksfall.
- **Avlivning:** den ska bygga på en veterinärmedicinsk bedömning.
- **Beloppet:** bygger på djurets marknadsvärde, och sjunker oftast med åldern (avtrappning).
- **Upphör:** skyddet upphör helt vid 8–12 års ålder, beroende på ras och bolag.
- **Teckna:** en del bolag tecknar inte efter en viss ålder.
- **Karens:** vanlig vid sjukdom.

Det ska gå att konfigurera, prissätta, teckna, förnya och reglera, på samma sätt som veterinärvården.

## Beslut

### 1. Ett valfritt moment i produktversionen

Produktversionens innehåll får `life`, som saknas i en produkt utan livförsäkring:

| Fält | Betyder | Exempel |
| --- | --- | --- |
| `sums` | Livbeloppen kunden kan välja, i minsta enhet | 10 000, 20 000 och 30 000 kr |
| `maxEntryAgeYears` | Högsta ålder i hela år på dagen livet läggs till | 6 |
| `endsAtAgeYears` | Skyddet upphör dagen djuret fyller så många år | 10 |
| `endsAtAgeByBreed` | Andra åldrar för vissa raser, valfritt | `{ "dog-great-dane": 8 }` |
| `valueByAge` | Andelen av beloppet som betalas, efter ålder i hela år på dödsdagen | 100 % till 6 år, 75 % från 6, 50 % från 8 |
| `waitingPeriodDays` | Karens för sjukdom från dagen livet lades till. Ett olycksfall har ingen. | 30 |

- Katalogen kontrollerar innehållet: beloppen är positiva, åldrarna går uppåt, `valueByAge` börjar på 0 och sjunker aldrig över 100 %, och `endsAtAgeYears` är större än `maxEntryAgeYears`.
- Livet finns bara tillsammans med veterinärvård i samma policy, som alla produkter har i dag.

### 2. Livbeloppet på policyn

- **Valet:** kunden väljer ett belopp, eller inget, när policyn tecknas. Det sparas på termen som `life: { sum, coverFrom, coverTo }`.
  - `coverFrom` är dagen livet lades till.
  - `coverTo` (exklusivt) är termens slut, eller dagen djuret fyller `endsAtAgeYears` om den kommer före.
- **Tecknas inte** om djuret är äldre än `maxEntryAgeYears` på startdagen. Svaret är `422`, och veterinärvården tecknas som vanligt utan liv.
- **Ändring under termen:**
  - Livet kan tas bort eller sänkas.
  - Det kan läggas till eller höjas bara om djuret inte är äldre än `maxEntryAgeYears` på dagen ändringen gäller.
  - Ett höjt eller nytt belopp får egen karens från den dagen.
- **Förnyelse:** samma belopp, med ny `coverTo`. Har djuret fyllt `endsAtAgeYears` före den nya termen följer livet inte med. Förnyelsebeskedet listar det som en ändring (`life`).
- **Händelserna** `policy.issued`, `policy.changed` och `policy.renewed` får `life` när policyn har det.

### 3. Priset

- **Tariffen** får `lifeRates`: per art och ålder i hela år en årlig andel av livbeloppet, i baspunkter. Ett exempel är 300 bp, alltså 3 % av beloppet per år.
- **Livets premie** är beloppet gånger andelen, för dagarna mellan `coverFrom` och `coverTo` delat med årets dagar.
- **Den läggs till** veterinärvårdens premie innan prisvillkoren, så att rabatter gäller hela premien.
- **Prisets underlag** (`breakdown`) har livet som eget steg, så att det kan förklaras och räknas om (ADR 0018, 0030).
- **Lägsta premien** gäller veterinärvården för sig.

### 4. Livskadan

- **En skada får en sort**, `kind: vet-care` (förval) eller `kind: life`. En livskada har:
  - `deathDate`: dagen djuret dog eller avlivades
  - `cause`: `illness` eller `accident`
  - `euthanized`: om djuret avlivades

  Den har inga fakturarader.
- **Bedömningen** är en egen ren funktion i `claims-core`, `assessLife`, med samma bevis som veterinärvården: underlag, regelversion och motorns version (ADR 0018). Reglerna:
  - Policyn har livet på dödsdagen (`coverFrom <= deathDate < coverTo`). Annars avslag.
  - Vid sjukdom är karensen slut. Annars avslag med karens som skäl.
  - Vid avlivning krävs en bilaga med veterinärens bedömning (journal eller intyg). Utan den går skadan till en handläggare, och beslutas inte automatiskt.
  - Ersättningen är livbeloppet gånger `valueByAge` för djurets ålder på dödsdagen, avrundad en gång halvt uppåt. Ingen självrisk, och inget av veterinärvårdens försäkringsbelopp används.
- **Flödet efter bedömningen** är detsamma som för veterinärvården: förslag och beslut med beloppsgränser och attest (ADR 0019), skadebesked, utbetalningsorder och utbetalning.
- **Djurets död** registreras i djurregistret och ger förslaget att avsluta policyn, som i dag. Livskadan och avslutet är oberoende av varandra.

### 5. Exempelprodukten

`SE-HUND-VV-LIV` får livet med påhittade värden (ADR 0009):
- beloppen 10 000, 20 000 och 30 000 kr
- att teckna till 6 år, med upphör vid 10
- 100 % till 6 år, 75 % från 6 och 50 % från 8
- 30 dagars karens

Exempeltariffen får `lifeRates` för hund. Testprodukterna utan liv i namnet får inget liv.

## Steg

| Steg | Innehåll |
| --- | --- |
| **F4a** | Katalogen (`life` med kontroller), tariffen (`lifeRates` i `pricing-core`), policyn (val vid tecknande och förnyelse, `coverTo`), kontrakten och händelserna, exempelprodukten och exempeltariffen |
| **F4b** | Livskadan: `kind`, `assessLife`, registrering och beslut i API:t, och skadebeskedet |
| **F4c** | Back office: livet i produktformuläret, i tecknandet och på policyns sida, och livskadan i registreringen. Testdatan för demon. En kontroll i demotjänsten väntar. |
| **F4d** | Ändring av livet under termen: ta bort, sänka, lägga till och höja, med egen karens. En höjning sparas som `raises` på livet, med beloppet före. |

## Konsekvenser

- Varje produkt utan `life` fungerar som förut. Inga gamla policyer får liv i efterhand.
- Skademotorn får två sorters skador. Det som bara gäller veterinärvård (fakturarader, självrisk och försäkringsbelopp) kontrolleras bara för `vet-care`.
- **Öppen fråga:** om premien för livet ska betalas tillbaka för tiden efter dödsfallet när livskadan har betalats ut. I dag räknas premie tillbaka vid avslut per dag för hela policyn (ADR 0040). Det avgörs när ett bolag har synpunkter, och tills dess gäller den nuvarande regeln.

## Alternativ

- **Byta namn på exempelprodukten** till bara veterinärvård. Det är billigt, men livförsäkringen är en vanlig del av hundförsäkring, och utan den saknas ett moment som de flesta bolag säljer.
- **Livet som förbehåll (rider)** i stället för moment. Förbehållen begränsar skyddet, medan livet lägger till ett eget, med egen premie och egen bedömning.
- **Livvärdet ur djurets marknadsvärde** i stället för valda belopp. Det kräver en värdering per djur. Valda belopp, med bolagets regler om vad som får väljas, är enklare att pröva och prissätta.

## Källor

- Konsumenternas Försäkringsbyrå, *Hundförsäkringar*. konsumenternas.se/forsakringar/djurforsakringar/hundforsakringar/
- Konsumenternas Försäkringsbyrå, *Djurförsäkringar*. konsumenternas.se/forsakringar/djurforsakringar/
- ADR 0007, 0009, 0018, 0019, 0021, 0023, 0029, 0030, 0031, 0036 och 0040 i det här repot.
