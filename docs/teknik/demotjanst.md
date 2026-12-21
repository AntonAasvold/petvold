# Demotjänsten

Specen för Petvold Demo: en fristående tjänst som spelar försäkringsbolagets andra system. Den tar emot Petvolds händelser, spelar bank och kund, och kontrollerar hela tiden att händelserna och pengarna stämmer. Den använder bara Petvolds publika kontrakt och körs aldrig i drift.

**Läge 2026-11-29:** fas 1 är byggd i `apps/demo`. Tjänsten prenumererar, tar emot och kontrollerar signaturen, sparar och visar händelserna, och finns i demons Compose på `/demo/`. Fas 2 är byggd: kontrollerna H1–M1, översikten, sidan Kontroller och sidorna för policy, skada och kund. Scenarierna i back office återstår att pröva för hand. Fas 3 är byggd: låtsasbanken med kundens fem handlingar, kontona, det automatiska läget och knappar för Petvolds körningar, och kontrollerna B1–B8. Fas 4, en guide för bolag i `apps/demo/README.md`, är skriven. Kvar är bankfilerna i låtsasbanken. Petvold har det de behöver. Specen skrevs först som ett eget dokument (2026-11-21) och flyttades hit, där den hålls aktuell med koden. Demon den ska köras i beskrivs i [Demon](demo.md) och ADR 0041.

## Syfte och avgränsning

Tjänsten ska visa, för hand eller i en demo, att varje steg i kundresan ger rätt händelser och rätt pengar. Den ersätter inte testerna i Petvold. Den visar samma sak utifrån, som ett försäkringsbolags system skulle se den.

**Den ska:**
- ta emot alla publika händelser från Petvold som webhooks och kontrollera signaturen
- visa händelserna som en tidslinje per policy, skada, kund och betalarkonto
- köra kontroller som visar om något saknas, kommer dubbelt eller inte stämmer i belopp
- spela bank och kund: betala, betala för lite, betala utan referens och ta emot utbetalningar
- fungera som exempel på hur ett bolag integrerar mot Petvold

**Den får aldrig:**
- läsa Petvolds databas eller importera kod från Petvolds moduler, bara anropa API:t och ta emot webhooks
- köras i drift eller nå en riktig bank eller betaltjänst
- spara personuppgifter utöver det som syns i Petvolds API för den token den använder

Tjänsten ligger i repot som `apps/demo`, men byggs och körs som en egen process med en egen port. Den har ingen gemensam kod med kärnan utöver de genererade typerna från kontrakten.

## Översikt

```mermaid
flowchart LR
    subgraph Petvold
        API[API]
        WH[Webhooks]
        PAY["payments<br/>/provider-notifications/fake"]
    end
    subgraph Demo["Petvold Demo"]
        RX[Mottagare]
        UI[Tidslinje och kontroller]
        BANK[Låtsasbanken]
        DB[(petvold_demo)]
    end
    WH -- "signerade CloudEvents" --> RX
    UI -- "detaljer med dev-all" --> API
    BANK -- "signerade inbetalningar" --> PAY
    RX --> DB
    UI --> DB
    BANK --> DB
```

Petvold skickar händelser till demons mottagare, och demon hämtar detaljer och sköter prenumerationen via API:t. Låtsasbanken skickar inbetalningar till `payments`. Utbetalningarna betalar låtsasbanken ut direkt, och banken ser dem i `payout.paid`. Demon läser aldrig Petvolds databas och har en egen.

## Koppling till Petvold

Tjänsten pratar med Petvold på tre sätt, alla genom kontraktet:
- webhooks in
- API-anrop ut för detaljer
- låtsasbankens inbetalningar tillbaka

### 1. Prenumerationen

- Med token `dev-integration` hämtar tjänsten `GET /v1/webhook-subscriptions` och letar efter en prenumeration på sin egen adress (`DEMO_PUBLIC_URL` och `/webhooks/petvold`).
- **Saknas den** skapas den med `POST /v1/webhook-subscriptions`: typerna `*` och marknaderna `*`. Hemligheten (`whsec_…`) finns bara i svaret och sparas i tjänstens egen lagring.
- **Finns den men tjänsten saknar hemligheten,** byts hemligheten med `POST /v1/webhook-subscriptions/{id}/secret-rotations`. Det är det vanliga i demon, se nedan.
- **Har Petvold stängt av den,** till exempel efter fem dagar utan svar, slås den på igen med `PUT /v1/webhook-subscriptions/{id}` och `status: active`.
- **Svarar Petvold inte,** försöker tjänsten igen var femte sekund och visar det överst på sidan.
- **Dev-servern** tillåter `http://localhost`. Demon på servern tillåter `http://demo` på det interna nätet (`PETVOLD_WEBHOOK_ALLOW_HOSTS=demo`).

**Historiken i demon.** `npm run demo:seed` skapar händelserna för sex månader innan Petvold startar ([Demon](demo.md#testdata)). Med `DEMO_WEBHOOK_URL` prenumererar testdatan själv på demotjänstens adress innan något händer. Varje händelse väntar då på demotjänsten. När Petvold startar skickas allt, signerat med den tid det skickas, så tidskontrollen godtar det. Händelsernas `time` är fortfarande dagen de hände. Demotjänsten byter hemligheten när den startar och får då hela historiken. Ingen hemlighet behöver stå i någon logg.

### 2. Ta emot en händelse

- **Signaturen** kontrolleras enligt Standard Webhooks: HMAC-SHA256 av `webhook-id.webhook-timestamp.innehåll` med hemligheten, jämförd i konstant tid. Rubriken kan ha två signaturer när hemligheten byts, och en som stämmer räcker.
- **En tidsstämpel** som ligger mer än fem minuter fel avvisas.
- **Innan tjänsten har hemligheten** svarar den `503` och sparar inget. Petvold försöker igen efter fem sekunder.
- **Händelsen sparas rå** (CloudEvent med `id`, `type`, `subject`, `time`, `market`, `sequence` och `data`), och tjänsten svarar `204` direkt. All tolkning sker efteråt, så att Petvolds omförsök inte styrs av tjänstens fel.
- **En dubblett** känns igen på händelsens `id` (Petvold sätter `webhook-id` till samma) och sparas som ett anrop till, inte som en ny händelse, så att den syns i kontrollerna.
- **Ett signerat innehåll som inte är en CloudEvent** avvisas med `400` och sparas bland de avvisade.
- **Knappen Tappa nästa svar** gör att nästa händelse sparas men besvaras med `500`. Petvold skickar den då igen, och den syns som dubblett. Det är så en dubblett uppstår på riktigt: mottagaren sparade, men svaret kom aldrig fram.
- **En händelse med fel signatur** sparas i en egen lista med skälet och besvaras med `401`. Den räknas aldrig in i kontrollerna.

### 3. Hämta detaljer

Händelserna är tunna (ADR 0033): id:n, belopp, datum och koder, men inga namn och inga kontonummer. Sidorna för policy, skada och kund hämtar resten när de visas, med `DEMO_READ_TOKEN` (förval `dev-all`). Svaren sparas inte, så att tjänsten inte samlar personuppgifter.

| Sida | Anrop |
| --- | --- |
| Policy | `GET /v1/policies/{id}`, djuret, försäkringstagaren, `GET /v1/premium-plans?policyId=`, `GET /v1/invoices?policyId=` och `GET /v1/claims?policyId=` |
| Skada | `GET /v1/claims/{id}`, `GET /v1/payouts?claimId=`, och skadans status ur `GET /v1/claims?policyId=` |
| Kund | `GET /v1/parties/{id}`, djuren på kundens policyer, `GET /v1/payer-accounts?partyId=` och kontots `GET /v1/invoices?accountId=` |

- **Anropen görs samtidigt**, med en gräns på tio sekunder var.
- **Ett anrop som misslyckas** visar varför på sin plats. Resten av sidan, som bygger på händelserna, visas ändå.
- **Utan token** visar sidorna bara händelserna.

| Token | Används till |
| --- | --- |
| `dev-integration` | Prenumerationen och listan över leveranser |
| `dev-all` | Läsa policyer, skador, parter, meddelanden, fakturor, inbetalningar och utbetalningar. `dev-all` har rollerna `billing-clerk`, `billing-manager` och `accountant`. |
| `dev-customer` | Kundens handlingar, om ett scenario behöver det. Bunden till kunden `pty_owner001` (ADR 0048). |

## Händelserna

Händelserna som finns 2026-11-23, med källa. Kontrakten är `modules/api/asyncapi.yaml` och [Webhooks](../funktion/webhooks.md).

| Källa | Händelser |
| --- | --- |
| `/petvold/policies` | `policy.issued`, `.changed`, `.renewed`, `.transferred`, `.cancelled`, `.reinstated`, `application.*`, `proposal.created` |
| `/petvold/claims` | `claim.registered`, `.decision_proposed`, `.proposal_returned`, `.decided`, `.payout_ordered`, `.review_requested`, `.withdrawn`, `.dismissed`, `.corrected`, `.attachment_added`, `.information_*` |
| `/petvold/animals` | `animal.ownership_changed`, `animal.died` |
| `/petvold/communications` | `notice.created`, `.document_made`, `.delivered`, `.failed` |
| `/petvold/billing` | `invoice.issued`, `invoice.credited`, `invoice.paid` |
| `/petvold/payments` | `payment.succeeded`, `payout.paid`, `payout.failed` |
| `/petvold/scheduling` | `job.failed` |

## Tidslinjen

Startsidan svarar på en fråga: stämmer allt just nu? Därunder kan man gå från en kund till varje händelse och varje krona.

| Vy | Visar | Uppdateras |
| --- | --- | --- |
| **Översikt** | Antal händelser per typ senaste timmen, kontroller som inte stämmer, händelser med fel signatur och dubbletter. Ett stort "Allt stämmer" eller en lista över det som inte gör det. | Live, med server-sent events |
| **Händelser** | Alla händelser, nyast först, med filter på typ, marknad, `subject` och tid. En rad visar tid, typ, subject och de viktigaste fälten ur `data` (belopp, datum, skäl). Klick visar hela CloudEvent och rubrikerna. | Live |
| **Policy** (`/policies/{id}`) | Försäkringstagare, djur, produkt och läge. Kontrollernas fynd för policyn och dess skador. Terminerna ur händelserna, med premien, ändringarna och premie tillbaka vid avslut. Skadorna med status och ersättning. Premieplanerna och fakturorna från API:t. Sist alla händelser för policyn, dess skador och fakturor. | Vid visning |
| **Skada** (`/claims/{id}`) | Skadenummer, policy, behandling, diagnos, fakturerat och status. Från anmälan till utbetalning: varje steg med tid och belopp, från `claim.registered` till `payout.paid`. Utbetalningarna med mottagare och status från API:t. | Vid visning |
| **Kund** (`/parties/{id}`) | Namn och kontaktuppgifter från API:t. Kundens policyer, också de som överlåtits, med djur, läge och skador. Betalarkontot med det som är obetalt, tillgodohavandet och fakturorna. Meddelandena med utfall. Alla händelser under en rubrik som fälls ut. | Vid visning |
| **Kontroller** | Varje kontroll med status, senaste körning och de objekt som inte stämmer, med länk till objektet. | Live, och minst varje halvminut |
| **Banken** (fas 3) | Kundernas, klinikernas och bolagets konton i låtsasbanken, fakturor att betala, utbetalningar och knapparna för att spela kund. | Live |

- **Ordning:** händelser från samma källa sorteras på `sequence`, och mellan källor på `time` och sedan på mottagningsordning. Petvold lovar ingen ordning (ADR 0033), så en händelse som kommer före sin orsak visas med en markering i stället för att gömmas.
- **Länkar:** varje id länkar till demons vy och till samma objekt i Petvolds back office, så att man kan jämföra.
- **Utseende:** Petvolds designsystem ([Designsystem](designsystem.md)): svartvitt, ramar i stället för skuggor, och tillstånd med helfylld eller streckad linje. En kontroll som inte stämmer markeras med streckad ram och en text, aldrig bara med färg.
- **Språk:** gränssnittet är på svenska och koden på engelska, som i Petvold.

## Kontrollerna

En kontroll är en regel över de mottagna händelserna, och i fas 3 låtsasbanken. Den stämmer, eller pekar ut objekten som inte gör det. Kontrollerna är rena funktioner över händelselistan, så att de går att testa med inspelade händelser.

**Utfall per objekt:**
- stämmer
- väntar: nästa händelse har inte kommit, men tidsgränsen har inte gått ut
- stämmer inte, med skälet i klartext

Tidsgränsen är en inställning med förvalet 2 minuter (`DEMO_CHECK_WAIT_SECONDS`), så att en långsam reläkörning inte ger falsklarm.

**Så körs de:**
- **Var:** `apps/demo/src/checks.ts`, en ren funktion från de mottagna händelserna, de avvisade anropen och tiden till ett utfall per kontroll. Resultatet sparas inte. Det räknas om när en sida visas, och återanvänds i högst 30 sekunder om inget nytt har kommit. Över 8 400 händelser tar en körning omkring 20 ms.
- **Ordning:** händelserna läggs i den ordning Petvold gjorde dem: efter `time`, efter `sequence` inom samma källa, och sist efter mottagning. En händelse som kommer före sin orsak ger därför inget fel så länge orsaken kommer.
- **Tidsgränsen** räknas från när demon tog emot händelsen som ska följas upp, inte från dess `time`. Historiken från testdatan kommer månader efter att den hände, och skulle annars stämma inte direkt.
- **Två undantag** har ingen tidsgräns: ett beslutsförslag väntar på attest så länge det tar (S2), och ett meddelande väntar till sin sista dag (`dueBy`) och stämmer inte först dagen efter (M1).
- **H1:** ett avvisat anrop stämmer inte tills någon trycker **Kvittera alla** på sidan Avvisade. Listan finns kvar, och nya anrop efter kvitteringen räknas igen.
- **H2:** varje mottaget anrop sparar en SHA-256 av händelsen med sorterade nycklar. En upprepning har samma, och samma id med en annan händelse stämmer inte. Dubbletter visas som antal.

**Fas 2, mot det som finns i Petvold:**

| Id | Kontroll | Bygger på |
| --- | --- | --- |
| H1 | Varje händelse har giltig signatur och tidsstämpel. | Alla |
| H2 | En händelse som levererats flera gånger (samma `webhook-id`) räknas en gång. Antalet dubbletter syns, eftersom de inte är fel men ska märkas. | Alla |
| H3 | Varje belopp är ett heltal med en valuta på tre bokstäver, och alla belopp för samma policy eller skada har samma valuta. | Alla med belopp |
| P1 | `application.accepted` följs av `policy.issued` med samma `applicationId`. | Ansökningar, policyer |
| P2 | Termerna följer varandra: `policy.renewed` har `termNo` ett högre än förra termen och `startDate` lika med förra termens `endDate`. | `policy.issued`, `policy.renewed` |
| P3 | `policy.cancelled`: `effectiveDate` ligger inom en term som händelserna känner till, och `refund` är högst premien för de termer som berörs. | `policy.cancelled` |
| P4 | `policy.reinstated` pekar (`reverses`) på ett avslut som har kommit, och ett avslut återkallas högst en gång. | `policy.cancelled`, `policy.reinstated` |
| P5 | `policy.transferred`: `fromPartyId` är policyns försäkringstagare enligt tidigare händelser. | `policy.issued`, `policy.transferred` |
| S1 | Varje händelse om en skada kommer efter `claim.registered` för samma skada (efter `time`). | Skador |
| S2 | Ett beslutsförslag (`claim.decision_proposed`) följs av `claim.decided` eller `claim.proposal_returned`. | Skador |
| S3 | **Utbetalningsordrarna summerar rätt:** för varje beslut som höjer ersättningen finns exakt en `claim.payout_ordered` med ökningen, och för varje beslut som sänker den exakt en `claim.payout_reduced` med sänkningen (ADR 0040, punkt 8). Ett beslut som inte ändrar ersättningen har ingen. Summan av en skadas ordrar är då summan av alla höjningar mellan besluten i ordning (`seq`), och kan bli större än den sista ersättningen. | `claim.decided`, `claim.payout_ordered`, `claim.payout_reduced` |
| A1 | **Dragningar med Autogiro besvaras** (ADR 0042): en faktura med `paymentMethod: autogiro` i `invoice.issued` får `invoice.paid` när dragningen går igenom, `collection.failed` när den misslyckas, eller `invoice.credited` först. Den väntar till fem dagar efter förfallodagen, för nästa bankdag och Bankgirots rapport. En misslyckad dragning ska gälla en faktura med autogiro. | `invoice.issued`, `invoice.paid`, `invoice.credited`, `collection.failed` |
| S4 | **Livskadornas ersättning** (ADR 0043): ett beslut om en livskada har livets underlag, och utan avslag är `payout` beloppet gånger andelen för djurets ålder, avrundat en gång halvt uppåt. Beloppet får inte vara större än policyns livbelopp dagen djuret dog, som demon följer i `policy.issued`, `policy.renewed` och `policy.changed`. Det kan vara mindre under karensen för en höjning. Ett avslag betalar inget. | `claim.registered`, `claim.decided`, `policy.issued`, `policy.renewed`, `policy.changed` |
| M1 | `notice.created` följs av `notice.delivered` eller `notice.failed` senast `dueBy`. Med `documentMaker: petvold` kommer `notice.document_made` före leveransen. | Meddelanden |

**Fas 3, med stegen i ADR 0040:**

| Id | Kontroll | Finns från |
| --- | --- | --- |
| B1 | Varje `policy.issued` och `policy.renewed` ger en premieplan vars delbetalningar summerar exakt till termens premie (`GET /v1/premium-plans?policyId=…`). | Steg 2, finns |
| B2 | Varje faktura summerar till sina rader, och varje rad hör till en plan. En faktura med `invoice.credited` har `credited` lika med kreditnotornas summa. | Steg 2, finns |
| B3 | Varje inbetalning som låtsasbanken skickat ger `payment.succeeded` och syns i `GET /v1/received-payments`, antingen kopplad till ett konto eller bland de okopplade (`status=unmatched`). Ingen försvinner. En inbetalning med en fakturas OCR och hela beloppet ger `invoice.paid`. | Steg 3, finns |
| B4 | **Varje utbetalningsorder betalas ut exakt en gång** med samma belopp: `claim.payout_ordered` följs av `payout.paid` med samma `orderId`, och mottagarens konto i låtsasbanken ökar med beloppet. En order med `clinicId` går till kliniken bara om den har ett avtal om direktreglering (`GET /v1/clinic-agreements`). En utbetalning som väntar på uppgifter eller är spärrad räknas som "väntar". | Steg 3, finns |
| B5 | En obetald faktura ger `invoice.overdue` (påminnelse) och sedan `policy.cancelled` med skälet `unpaid-premium` för varje policy på fakturan, i den ordningen och med marknadens dagar (7 och 21 dagar efter förfallodagen). En betalning före uppsägningsdagen ger `policy.reinstated`. | Steg 4, finns |
| B6 | Efter ett avslut: det kunden betalat minus termens premie efter `refund` blir ett tillgodohavande. Det används på nästa faktura (`invoice.paid` med `paidWith: credit`) eller betalas tillbaka (`refund.ordered` och `payout.paid` med `purpose: premium-refund`), och bankens saldo för kunden stämmer med det. | Steg 5a, finns |
| B7 | Dagsavslutet balanserar: debet är lika med kredit per dag och valuta, och varje händelse med pengar finns i en verifikation (`GET /v1/verifications?objectId=…`). | Steg 6, finns |
| B8 | **Banken och Petvold är överens:** för varje kund och klinik är summan av in- och utbetalningar i låtsasbanken lika med det Petvold har registrerat (`GET /v1/payments`, `GET /v1/payouts`). | Steg 3, finns |

**B3, B4 och B8** finns i `src/bank-checks.ts`:
- **Vad de jämför:** bankens inbetalningar, händelserna, och Petvolds inbetalningar (`GET /v1/payments`, där `providerRef` är bankens id), inbetalningarna i billing (`GET /v1/received-payments`) och utbetalningarna (`GET /v1/payouts`). Listorna läses samtidigt med kontrollerna, och högst var 30:e sekund.
- **B4** jämför varje utbetalning med ordern och dess belopp. En order utan utbetalning väntar utan tidsgräns, eftersom den kan vänta på kundens betaluppgifter eller på någon som släpper den.
- **B8** jämför varje inbetalning och utbetalning för sig, inte bara summorna.

**B1, B2 och B5–B7** finns i `src/money-checks.ts`:
- **B1** läser premieplanerna per policy (`GET /v1/premium-plans?policyId=`), eftersom API:t inte listar alla. Det blir ett anrop per policy, åtta åt gången. Svaren återanvänds i fem minuter, om ingen ny termin har kommit.
- **B2** läser alla fakturor (`GET /v1/invoices`). Varje rad ska vara en delbetalning i en plan med samma belopp, och det krediterade ska vara summan av `invoice.credited`.
- **B5** räknar dagar i Stockholmstid med Petvolds förval för SE: påminnelse efter 7 dagar och uppsägning efter 21.
  - Uppsägningen ska ha en påminnelse om en faktura med policyn före sig.
  - En betalning efter uppsägningen men före dagen den gäller ska ge `policy.reinstated`.
- **B6** kontrollerar att varje `refund.ordered` betalas ut en gång med sitt belopp. Hur stort tillgodohavandet blir efter ett avslut kontrolleras inte än.
- **B7** kontrollerar att varje stängd dag balanserar, och att kontoplanen har ett nummer för varje kontoslag. Att varje händelse med pengar har en verifikation kontrolleras inte än, eftersom det kräver ett anrop per objekt.

Nya kontroller läggs till som en funktion och en rad i tabellen. Varje kontroll har ett test med inspelade händelser där den stämmer och ett där den inte gör det.

## Låtsasbanken

Låtsasbanken spelar både banken och kunden, så att pengarna i Petvold kan jämföras med pengar som faktiskt "flyttats".

**Konton.** Banken har ett konto per kund (efter `partyId`), ett per klinik (efter `clinicId`) och ett för försäkringsbolaget. Varje kundkonto börjar med ett saldo som är en inställning (`DEMO_START_BALANCE`, förval 10 000 kr). Belopp är heltal i minsta enhet med valuta, som i Petvold.
- **Bankens egna inbetalningar** sparas i tabellen `bank_payment`, med Petvolds svar på aviseringen, och ändras aldrig.
- **Saldot sparas inte.** Det räknas fram ur bankens inbetalningar och utbetalningarna i `payout.paid`: startsaldot, minus det Petvold tog emot, plus det Petvold betalat ut.
- **Testdatans inbetalningar** gjordes av testdatans egen bank, innan demotjänsten fanns. Banken känner inte till dem, så bolagets saldo kan vara negativt efter `reset.sh`.

**Inbetalningar till Petvold** skickas som `fake`-adapterns aviseringar till `POST /provider-notifications/fake`, signerade med `PETVOLD_FAKE_BANK_SECRET` på samma sätt som Petvolds webhooks. Formatet står i [Premier och betalningar](../funktion/premier.md#låtsasbanken-fake):

```json
{
  "schema": "petvold-fake-bank.v1",
  "payments": [
    { "id": "fb_1", "market": "SE", "currency": "SEK", "amount": 41200,
      "reference": "202600000121", "bookedOn": "2026-12-01" }
  ]
}
```

- `id` är bankens eget id för betalningen. Samma id två gånger är samma betalning.
- Svaret är `200` med antal nya och redan mottagna, `401` vid fel signatur och `400` vid fel innehåll.

**I demotjänsten** finns banken på `/bank` (`src/bank.ts`, `src/bank-views.ts`):
- **Fakturor att betala:** obetalda och delvis betalda fakturor från API:t, de som förfaller först överst.
- **Knappar per faktura:** fem knappar, en per handling i tabellen nedan.
  - För lite är halva beloppet.
  - För mycket är 100 kr extra.
  - Två gånger är två inbetalningar i samma avisering.
- **`bookedOn`** är dagen i Stockholm.
- **Kundens sida** visar kontot i banken med saldo och rörelser.

**Utbetalningar från Petvold** betalar `fake`-adaptern direkt. Banken ser dem i `payout.paid` (`partyId` eller `clinicId`, `amount` och `orderId`) och sätter in beloppet på mottagarens konto. Kontonumret finns aldrig i händelsen, och banken behöver det inte.

**Vad man kan göra som kund:**

| Handling | Vad som skickas till Petvold | Vad Petvold gör | Kontroll |
| --- | --- | --- | --- |
| Betala en faktura | En inbetalning med fakturans OCR och belopp | Kopplar den och skickar `invoice.paid` | B3, B8 |
| Betala för lite | En inbetalning med OCR och ett lägre belopp | Fakturan blir `partly-paid` | B3 |
| Betala för mycket | En inbetalning med OCR och ett högre belopp | Fakturan betalas, resten går till äldsta förfallna och sedan till tillgodohavande | B3, B6 |
| Betala utan referens eller med fel referens | En inbetalning utan OCR, eller med en okänd | Den hamnar bland de okopplade tills en handläggare kopplar den | B3 |
| Betala samma faktura två gånger | Två inbetalningar med samma OCR | Den andra går till kontots äldsta förfallna faktura, och det som blir över blir tillgodohavande | B3, B6 |
| Ge eller byta betaluppgifter | `POST /v1/payees/{partyId}/accounts` med `dev-all` | Väntande utbetalningar skickas, eller spärras om uppgifterna är nya | B4 |
| Låta en dragning studsa | En dragning som först lyckas och sedan återförs | Finns inte än: kommer med Autogiro (steg 7) | B5 |

**Automatiskt läge.** En inställning på sidan Banken låter banken betala varje faktura på förfallodagen, så att en lång demo kan köras utan klick.
- **Hur ofta:** banken ser efter en gång i minuten.
- **Vad den betalar:** fakturor som har förfallit och har något kvar att betala, och som banken inte redan betalat.
- **Andel som aldrig betalas** (förval 0 %): det går att se påminnelser och uppsägningar. Vilka fakturor som lämnas räknas fram ur fakturans id, så det blir samma varje gång.

**Bankfiler (steg 7):** banken läser Petvolds `pain.001` och betalar ut, och skriver `camt.054` med dagens inbetalningar som Petvold läser in. Banken validerar filerna mot ISO 20022-schemat och visar fel i klartext. Stripe, Surfboard, Autogiro och Swish testas mot respektive tjänsts egen testmiljö, inte mot låtsasbanken.

**Körningar.** Fakturering, påminnelser och uppsägningar är körningar i Petvold (ADR 0037).
- **Knapparna** på sidan Banken startar `billing.invoicing`, `billing.dunning` och `billing.credits` i SE med `POST /v1/jobs/{job}/runs`, så att man inte behöver vänta på schemat.
- **Token:** knapparna använder `DEMO_OPERATIONS_TOKEN` (förval `dev-operations`).
- **Svaret** visas överst på sidan, till exempel hur många fakturor som gjordes.

## Brevlådan

Brevlådan spelar bolagets dokumentsystem för offerter (ADR 0047, O3). Den finns på `/mail` (`src/mail.ts`, `src/mail-views.ts`).

- **När:** efter `notice.created` eller `notice.document_made` för ett meddelande av typen `offer`, när svaret till Petvold är skickat. Dessutom en gång i minuten och med knappen **Skicka väntande**, för en PDF som gjordes senare eller ett anrop som misslyckades. Ett utskick i taget, så att ingen offert skickas två gånger.
- **Så:** brevlådan läser meddelandet och väntar om det saknar dokument. Den läser offerten och skickar bara en offert som är `open`. Den tar namn och e-postadress från offerten, eller från parten. Kundens länk gäller till dokumentets `customerLinksUntil`. Till sist rapporterar den utskicket med `channel: email`, eller att det misslyckades med skälet.
- **Mejlet** visas som kunden skulle se det, på svenska eller engelska efter meddelandets språk, med länken till PDF:en och när länken slutar gälla. Det sparas i demons inställning `mailbox`, de senaste 200. Petvold sparar inte länken, men brevlådan gör det, som ett riktigt mejl.
- **Token:** `DEMO_DOCUMENTS_TOKEN`, rollen `document-service`. Den behöver `offers:read`, så kör `npm run roles:sync -- --apply` på en installation där rollerna är sparade.

## Data och teknik

Samma stack som Petvold, så att den är lätt att läsa för den som känner kärnan, men utan gemensam kod.

| Del | Val |
| --- | --- |
| Språk och server | TypeScript på Node 24 med Hono, en process som både tar emot webhooks och serverar gränssnittet |
| Gränssnitt | Sidor som servern bygger med `hono/html`, med Petvolds tokens och referenskomponenter (`design/components.css`). Listan uppdateras med server-sent events. Lit och Web Awesome kan komma med låtsasbanken i fas 3, om den behöver mer än formulär. |
| Lagring | En egen databas `petvold_demo` i samma Postgres som Petvold, med en egen roll `demo_service`, node-postgres och migreringar med dbmate i `apps/demo/db/`. Aldrig Petvolds databas. |
| Typer | Genererade från `modules/api/openapi.yaml` och `modules/api/asyncapi.yaml`, så att en ändring i kontraktet syns som typfel |
| Tester | Kontrollerna som rena funktioner med inspelade händelser, signaturen mot Standard Webhooks testvektorer, och ett flöde med Playwright |

**Tabeller:**

| Tabell | Innehåll |
| --- | --- |
| `event` | En rad per händelse (CloudEvent `id`): typ, subject, marknad, `time`, `sequence`, `data` som JSON, första mottagning |
| `delivery` | En rad per godkänt anrop: `webhook-id`, tid, Petvolds rubriker och händelsens SHA-256. Fler än en per händelse är en dubblett. |
| `rejected` | Anrop med fel signatur eller för gammal tidsstämpel, med skälet |
| `bank_payment` | Låtsasbankens inbetalningar till Petvold, med kundens handling och Petvolds svar. Konton och saldon räknas fram. |
| `setting` | Prenumerationens id och hemlighet, och inställningar som ändrats i gränssnittet |

**Inställningar** (miljövariabler, förval för den lokala miljön):

| Variabel | Förval | I demon på servern |
| --- | --- | --- |
| `PETVOLD_API_URL` | `http://localhost:8787` | `http://api:8080` |
| `PETVOLD_BACKOFFICE_URL` | `http://localhost:5180` | `DEMO_PUBLIC_URL` utan `/demo` |
| `DEMO_PORT` | `8790` | `8790` |
| `DEMO_PUBLIC_URL` | `http://localhost:8790` | `http://demo:8790`, adressen Petvold skickar webhooks till |
| `DEMO_BASE_PATH` | `/` | `/demo`, där Caddy visar tjänsten |
| `DEMO_DATABASE_URL` | `petvold_demo` i dev-containern | `petvold_demo` i demons Postgres, med rollen `demo_service` |
| `DEMO_INTEGRATION_TOKEN`, `DEMO_READ_TOKEN`, `DEMO_OPERATIONS_TOKEN` | `dev-integration`, `dev-all`, `dev-operations` | Samma |
| `DEMO_BANK_SECRET` | Dev-serverns hemlighet för låtsasbanken | `PETVOLD_FAKE_BANK_SECRET` ur `.env` |
| `DEMO_DOCUMENTS_TOKEN` | `dev-documents` | Samma |
| `DEMO_CHECK_WAIT_SECONDS` | `120` | `120` |
| `DEMO_START_BALANCE` | `1000000` (10 000 kr i öre) | Samma |

**Lokalt:** `npm run dev -w @petvold/demo` kör migreringarna och startar tjänsten på `http://localhost:8790`. Den kräver att Petvolds dev-server kör (`npm run dev`) och att `npm run dev:up` har körts. `DEMO_DATABASE_URL=memory` håller allt i minnet. En knapp "Börja om", som tömmer demons databas och skapar prenumerationen igen, kommer i fas 2.

**I demon på servern** är tjänsten `demo` i `deploy/demo/compose.yaml`, på det interna nätet och bakom Caddy på `/demo/` med samma kaka som resten. Caddy tar bort `/demo` från sökvägen, och sidornas länkar börjar med `DEMO_BASE_PATH`. Tjänsten `demo-migrate` skapar databasen `petvold_demo` om den saknas och kör migreringarna som ägaren. Rollen `demo_service` skapas av `initdb/01-roles.sh` som modulernas roller. `reset.sh` gör i den här ordningen:
1. Töm Petvolds och demotjänstens databaser.
2. Kör testdatan med `DEMO_WEBHOOK_URL=http://demo:8790/webhooks/petvold`.
3. Starta allt. Demotjänsten byter hemligheten, och Petvold skickar historiken.

## Det Petvold behöver lägga till

Demon ska bara använda kontraktet. Det här saknas eller behövde bekräftas i Petvold, kontrollerat mot kontrakten 2026-11-23. Punkterna byggs i Petvold, inte i demon.

| # | Vad | Varför | När |
| --- | --- | --- | --- |
| 1 | Tillägget `sequence` i CloudEvent-kuvertet: platsen i modulens outbox, 20 siffror, ökar per källa | Sortera händelser från samma modul. Ett glapp betyder inte att något saknas. | Klart (PR #128) |
| 2 | `source` i kuvertet täcker alla moduler som skickar händelser | Annars underkänns händelsen av schemat | Klart (PR #128), också `/petvold/billing` och `/petvold/payments` |
| 3 | `payout` i `claim.decided` är skadans totala ersättning efter beslutet | Kontroll S3 | Klart (PR #128) |
| 4 | `termNo` på `policy.issued` och `policy.cancelled`, och försäkringstagaren på `policy.renewed` | Kontroll P2, P3 och B1 utan extra anrop | Öppen |
| 5 | En mottagare för `fake`-adapterns aviseringar, och utbetalningar som banken ser | Låtsasbanken | Klart (PR #138, #146) |
| 6 | Ett sätt att hämta utgående bankfiler och lämna in inkommande | Bankfiler i låtsasbanken | ADR 0040, steg 7 |
| 7 | Testdatan prenumererar på demotjänsten innan något händer (`DEMO_WEBHOOK_URL`) | Demotjänsten får hela historiken | Klart (PR #148) |
| 8 | Livets underlag i `claim.decided` (belopp, ålder och andel), och livet i `policy.changed` | Kontroll S4 | Klart (PR #199, #197) |

Körningar startas redan med `POST /v1/jobs/{job}/runs`, så det behöver inte ändras.

## Leverans i faser

Fas 1 och 2 kan byggas nu. Fas 3 kan börja med B1–B4 och B8, eftersom steg 3 i ADR 0040 är klart.

1. **Fas 1: ta emot.** Prenumerationen vid start, mottagning med signaturkontroll, lagring och listan Händelser.
    - Klart när en policy som tecknas i back office syns i listan inom tio sekunder, med giltig signatur. **Klart:** en skada som anmäldes lokalt syntes efter två sekunder.
    - Klart när ett anrop med fel signatur eller för gammal tidsstämpel får `401` och syns bland avvisade. **Klart.**
    - Klart när en händelse som Petvold skickar igen syns som dubblett, inte som en ny händelse. **Klart**, med knappen Tappa nästa svar. Back office skickar bara om leveranser som gett upp (`dead`), och de har aldrig kommit fram.
    - Klart när demon på servern visar hela historiken efter `reset.sh`. Prövas på servern.
2. **Fas 2: visa och kontrollera.** Översikten, vyerna för policy, skada och kund, och kontrollerna H1–M1.
    - Sidorna för policy, skada och kund. **Klart.**
    - Klart när alla fem scenarier i [End-to-end-scenarier](../end-to-end-scenario.md) kan köras i back office och ger "Allt stämmer" i demon. **Delvis:** testdatan för sex och tretton månader (3 200 och 8 400 händelser) ger "Allt stämmer", med förslag som väntar på attest och meddelanden från sista dagen som väntar. Scenarierna prövas för hand.
    - Klart när varje kontroll har ett test där den stämmer och ett där den inte gör det. **Klart** (`apps/demo/test/checks.test.ts`).
3. **Fas 3: pengar.** Låtsasbanken och kontrollerna B1–B8, ett steg i taget när ADR 0040 levererar det.
    - Kontrollerna B1, B2 och B5–B7, det automatiska läget och knapparna för körningarna. **Klart.** Med testdatan för sex och tretton månader stämde B1–B8. Det som väntade var två utbetalningar till exempelkunderna.
    - Banken med kundens handlingar och kontrollerna B3, B4 och B8. **Klart.** Prövat mot sex månaders testdata med Petvold i samma process. De fem handlingarna gav betald, delvis betald, betald, okopplad och betald, och B3, B4 och B8 stämde.
    - Klart när en hel kundresa med teckning, faktura, betalning i banken, skada, utbetalning till banken och avslut med premie tillbaka ger "Allt stämmer", och kundens saldo i banken stämmer med Petvold.
    - Klart när varje kundhandling i banken ger det utfall som tabellen säger.
4. **Fas 4: exempel för bolag.** En kort guide i `apps/demo/README.md` om hur en integration tar emot händelser från Petvold, med demons kod som exempel. **Klart:** åtta steg från prenumeration till avstämning, och en checklista.

## Öppna frågor

- **I CI?** Ska scenarierna köras mot demon i CI, med "Allt stämmer" som krav, eller räcker Petvolds egna tester?
- **Flera marknader.** Räcker en prenumeration på alla marknader, eller ska demon kunna visa en marknad i taget? Testdatan har bara Sverige än.

**Besvarade sedan 2026-11-21:**
- **Tid i demon:** testdatan skapar sex månaders historik dag för dag (ADR 0041). Det som ligger framåt, till exempel förnyelser, händer i takt med den riktiga klockan.
- **ADR 0041:** beslutad 2026-11-22. Den beskriver demon som helhet. Gränsen för demotjänsten står här: bara kontraktet, aldrig i drift, egen databas.
