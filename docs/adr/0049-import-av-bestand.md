# 0049. Import av befintligt bestånd

- Status: Föreslagen
- Datum: 2026-12-19

## Sammanhang

Ett bolag som börjar använda Petvold har redan kunder. Det kan ha tiotusentals policyer i ett äldre system, med skador som pågår, självriskperioder som är öppna och försäkringsbelopp som delvis är förbrukade i år. I dag kan Petvold bara bygga upp ett bestånd genom att teckna nytt. Det första en försäkringskunnig frågar efter är därför hur beståndet kommer in.

En import som bara kopierar rader räcker inte:

1. **Väntetid och självriskperiod räknas från gamla datum.** Om policyn i Petvold börjar på importdagen får kunden en ny väntetid. Om en öppen självriskperiod saknas betalar kunden självrisken två gånger.
2. **Försäkringsbeloppet är per försäkringsår och djur.** Petvold läser det förbrukade beloppet i skadereskontran (`limit_consumed` per djur, moment, försäkringsår och valuta). Utan en ingående balans där kan en kund få ut beloppet två gånger samma år.
3. **Beslut ska gå att styrka och räknas om lika** (ADR 0018). Gamla beslut fattades inte av Petvolds motor och har inget underlag som motorn kan räkna om.
4. **Petvold skickar meddelanden och händelser.** En import får inte skicka välkomstbrev, bekräftelser och webhooks för hela beståndet, och inte bokföra premier som redan är bokförda i det gamla systemet.
5. **Moduler läser inte varandras tabeller** (ADR 0001). En import kan inte skriva direkt i databasen.
6. **Beståndet måste stämma** efter flytten: antal, premier, saldon och förbrukade belopp ska gå att stämma av mot det gamla systemet.

Det här gäller import för att byta system. En beståndsöverlåtelse mellan två försäkringsbolag enligt försäkringsrörelselagen 16 kap. är en juridisk åtgärd med tillstånd från Finansinspektionen. Petvold kan användas för att ta emot det överlåtna beståndet med samma import, men själva överlåtelsen ligger utanför ADR:n.

## Beslut

### 1. Vad som importeras

| Del | Vad | Hur det används |
| --- | --- | --- |
| **Parter** | Personer och organisationer, med kontaktuppgifter, språk och samtycken med sina datum | Som parter registrerade i Petvold (ADR 0026). Parter som är gallrade i det gamla systemet tas inte med. |
| **Djur** | Djur med id-nummer, ras, födelsedag och ägarskap med datum | Som i djurregistret (ADR 0024). Raser mappas till Petvolds referensdata (ADR 0022). |
| **Policyer med historik** | Varje term med start, slut, produktversion, val, självrisk, premie och undantag, och ändringar inom termen | Som termer och ändringar (ADR 0029), med samma första dag (`inceptionDate`), så att väntetiden och det obrutna skyddet (ADR 0044) räknas rätt. Avslutade policyer tas med om de har en skada som är öppen eller kan öppnas igen. |
| **Betalare och premier** | Betalarkonton, betalsätt och medgivanden för autogiro, öppna fakturor och kontots saldo | Som ingående balans på betalarkontot (ADR 0040), med öppna fakturor kvar att betala. Medgivanden följer med när bolaget behåller sitt betalningsmottagarnummer (ADR 0042). |
| **Öppna skador** | Skador som inte är avslutade, med skadedatum, mottagen, när underlaget blev komplett, fakturor och bilagor | Som skador i Petvold, med kanalen `import`. Första beslutet tas alltid av en person. |
| **Förbrukat försäkringsbelopp** | Utbetalt per djur, moment och försäkringsår, för innevarande och föregående år | Som ingående balans på `limit_consumed` i skadereskontran |
| **Öppna självriskperioder** | Djur, diagnosgrupp, giltig från och till, den fasta självrisken och den skada som öppnade perioden | Som självriskperioder med den nyckel för obrutet skydd som policyn ger (ADR 0044) |
| **Avslutade skador** | En sammanfattning per skada: nummer, datum, diagnos, belopp och beslut | Som historik på djuret och policyn, för handläggaren och för regler om tidigare skador. De är inga beslut i Petvolds mening. |

Dokument som brev och villkor stannar i det gamla arkivet, eller läggs in som bilagor utan att skickas på nytt.

### 2. Produkterna finns i katalogen före importen

Varje produktversion som en importerad term använder måste finnas i katalogen (ADR 0021, 0023). En produkt som inte längre säljs läggs in med en säljperiod som har slutat.
- **Importen prövar att terms val finns i produktversionen.** Det gäller till exempel självrisk, moment och försäkringsbelopp.
- **Premien följer med som den var.** Den räknas inte om. Termen får `pricing.source: 'import'` i stället för tariffens underlag (ADR 0030).
- **Vid första förnyelsen prissätter Petvold med sin tariff**, med det vanliga meddelandet om förnyelse. Ett bolag kan simulera tariffen mot de importerade priserna innan (simuleringen i #239).

### 3. Ett format med det gamla systemets id

Varje rad har det gamla systemets id i `externalId`, och rader refererar till varandra med dessa id. Formatet är JSON Lines, en fil per del, och raderna beskrivs i kontraktet som scheman `Import…` (ADR 0002).
- **Varje fil har kontrollsummor i ett huvud:** antal rader, summan av premier per valuta, saldon och förbrukade belopp.
- **Petvold sparar kopplingen** från `externalId` till sitt eget id.
- **Policy- och skadenummer behålls som referens** och går att söka på. Ett gammalt skadenummer blir skadans nummer om det inte är upptaget.

### 4. Pröva först, sedan läsa in

En import är en körning (ADR 0037) i två steg:
1. **Prövning** läser filerna och svarar med fel per rad och kontrollsummor. Inget sparas i modulerna.
2. **Inläsning** gör samma prövning och sparar sedan.
   - **I ordning:** parter, djur, policyer, betalare, skadehistorik, förbrukade belopp och självriskperioder, öppna skador.
   - **Varje modul har en egen importoperation** som orkestreras av API-lagret. Modulerna sparar i sina egna tabeller (ADR 0001).
   - **Kontrollsummorna måste stämma**, annars stoppas inläsningen.

Inläsningen kräver fyra ögon: den som prövade kan inte läsa in (ADR 0019).
- **Den går att köra igen.** En rad med samma `externalId` och samma innehåll hoppas över. Med annat innehåll blir det ett fel. Rättelser görs med de vanliga anropen, inte med en ny import.
- **Flytten kan göras i omgångar:** först beståndet, sedan det som ändrats fram till dagen då det gamla systemet stängs.

### 5. Spårbart, och inte omräknat

Allt som importeras får `source: { importId, externalId }`, och den som läste in sparas som den som gjorde det.
- **Ingen motor, ingen omräkning.** Ingående balanser och skadehistorik är inga beslut av motorn. De räknas inte om och tas inte med i simuleringar.
- **Det första beslut Petvold fattar om en importerad skada** har vanligt underlag. Där ingår det förbrukade beloppet och perioden från importen, med sina källor.
- **Fristen följer de gamla datumen.** Fristen för ersättning (FAL 7 kap. 1 §) räknas från när underlaget blev komplett i det gamla systemet, och gallringen (ADR 0028) från de ursprungliga datumen.

### 6. Tyst, utom bokföringen

Det som importeras ger inga meddelanden till kunden och inga dokument (ADR 0032).
- **Händelserna har `imported: true`.** Webhooks för dem skickas bara om bolaget valt det (ADR 0033).
- **Bokföringen** får en ingående verifikation per import och valuta, med öppna kundfordringar, förutbetalda premier och reserver för öppna skador mot ett konto för ingående balans. Inga premier och utbetalningar bokförs på nytt.
- **Reserven för en öppen skada** följer med från det gamla systemet. Hur Petvold sätter reserver i övrigt är en egen fråga.

### 7. Avstämning

Efter inläsningen ger körningen en avstämning:
- antal per del
- premier per valuta
- saldon på betalarkonton
- förbrukat belopp per år
- öppna reserver

Allt jämförs med kontrollsummorna. Avstämningen sparas med körningen och kan tas ut som fil.

### 8. Behörighet

Rättigheten `imports:run` ges till en roll `migration`, som inte finns bland standardrollerna. Bolaget lägger till rollen för flytten och tar bort den efteråt (ADR 0016, 0020).

## Steg

| Steg | Innehåll |
| --- | --- |
| **I1** | Formatet i kontraktet, kopplingen `externalId`, körningen med prövning och avstämning, och import av parter och djur |
| **I2** | Policyer med termer, ändringar och undantag, och betalare med ingående balans och öppna fakturor |
| **I3** | Skadehistorik, förbrukat belopp och öppna självriskperioder |
| **I4** | Öppna skador med reserv och bilagor, och ingående verifikation i bokföringen |
| **I5** | Back office: körningen, fel per rad och avstämningen, och exempelfiler som går att läsa in i demon |

## Konsekvenser

- Ett bolag kan flytta till Petvold utan att kunderna märker det. De får samma väntetid, självriskperiod och kvarvarande belopp.
- Varje modul får en importoperation att underhålla bredvid de vanliga anropen.
- Gamla produkter måste beskrivas i katalogen innan flytten. Det kräver arbete av bolaget, men villkoren blir då desamma i Petvold som i det gamla systemet.
- Avslutade skador finns bara som sammanfattning. En fråga om ett gammalt beslut besvaras i det gamla arkivet. Bokföringslagen (1999:1078) 7 kap. kräver ändå att det gamla underlaget sparas.
- Första förnyelsen kan ge nya priser för många kunder samtidigt. Bolaget behöver simulera och planera den.

## Alternativ

- **Skriva direkt i databasen med SQL.** Det går snabbt, men det går förbi modulernas regler och gränser (ADR 0001) och kan inte prövas eller köras igen. Valdes bort.
- **Importera genom de vanliga anropen,** som en kanal som tecknar och anmäler. Då får policyerna fel första dag och nya väntetider. Meddelanden skickas, och gamla beslut kan inte föras in. Valdes bort.
- **Importera alla gamla beslut med underlag.** Det gamla systemets underlag går inte att räkna om med Petvolds motor, så de skulle se ut som Petvold-beslut utan att vara det. Valdes bort till förmån för en sammanfattning.
- **Starta policyerna på importdagen och bara notera den första dagen.** Det är enklare men räknar väntetid och självriskperiod fel. Valdes bort.

## Att avgöra

Varje fråga har ett förval, så att ADR:n kan beslutas som den står:

1. **Hur långt tillbaka skadehistoriken går:** förvalet är innevarande och föregående försäkringsår, plus alla skador på djur som har ett undantag. Alternativet är allt som finns.
2. **Ingående verifikation i bokföringen:** förvalet är ja, per import och valuta. Alternativet är att bolaget bokför övergången själv.
3. **Pris vid första förnyelsen:** förvalet är Petvolds tariff. Alternativet är att det gamla priset behålls ett år, med en inställning per produkt.
4. **Gamla skadenummer:** förvalet är att de behålls när de är lediga. Alternativet är att alla skador får nya nummer och det gamla blir en referens.

## Källor

- Försäkringsrörelselagen (2010:2043) 16 kap.: överlåtelse av försäkringsbestånd, för att skilja den från en import vid byte av system.
- Försäkringsavtalslagen (2005:104) 7 kap. 1 § (frist för ersättning) och 3 kap. 4 § (förnyelse med ändrade villkor).
- Bokföringslagen (1999:1078) 7 kap.: arkivering av räkenskapsinformation.
- Dataskyddsförordningen (EU) 2016/679, artikel 5.1 c–e: uppgiftsminimering, riktighet och lagringsminimering.
- EIOPA, *Guidelines on information and communication technology security and governance* (EIOPA-BoS-20/600): styrning av ändringar i IT-system, och prövning före drift.
- JSON Lines. jsonlines.org
- ADR 0001, 0016, 0018, 0019, 0021, 0023, 0024, 0026, 0028, 0029, 0030, 0032, 0033, 0037, 0040, 0042 och 0044 i det här repot.
