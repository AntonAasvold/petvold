# 0048. Kundkanal med skrivrätt bunden till kunden, först skadeanmälan

- Status: Föreslagen
- Datum: 2026-12-19

## Sammanhang

Bolagets kundportal eller app anropar Petvold med rollen `customer-channel` för en inloggad kund. I dag får rollen bara läsa och betala:
- skador, policyer, meddelanden och dokument
- fakturor
- prisindikationen
- begäran om prövning

Rollen binds till kundens policyer genom `policyIds` i tokenen (ADR 0016, `bindsTo: 'policies'`). Allt kunden vill ändra går därför genom kundtjänst. Den största delen av kundtjänstens samtal i djurförsäkring är skadeanmälningar, och en ledningsgrupp frågar först efter just den.

Fyra saker saknas för att en kund ska kunna skriva själv:

1. **Vem kunden är.** Tokenen säger vilka policyer kanalen får se, men inte vilken part kunden är. Listan i tokenen blir också inaktuell när kunden tecknar en ny policy eller tar över en policy, eftersom identitetstjänsten inte vet om det.
2. **Vem som gjorde det.** `subject` är portalens klient. Ett beslut eller en anmälan måste kunna knytas till kunden, inte bara till portalen.
3. **Hur säkert kunden loggade in.** Att läsa kan räcka med en enkel inloggning. En skadeanmälan som leder till en utbetalning bör kräva stark autentisering, i Sverige BankID.
4. **Vilka anrop kunden får göra, och med vilka gränser.** En kund får anmäla en skada på sin egen policy, men inte bestämma vilken klinik som skickat den eller ändra någon annans uppgifter.

Färdplanen listar sex saker för självservice: mina uppgifter, betalsätt, betaltermin, skadeanmälan, förnyelse och att teckna själv. Skadeanmälan görs först. Den här ADR:n beslutar bindningen för alla sex och vilka anrop som öppnas för skadeanmälan. De andra fem öppnas senare, med samma bindning, i egna PR:er.

## Beslut

### 1. Bindning till en part: `bindsTo: 'customer'`

En ny bindning för roller, bredvid `clinic` och `policies`:
- **Tokenen bär kundens part-id** i ett eget attribut, `partyId` (anspråket ställs in per installation, som `clinicId` i dag). Saknas det svarar API:t `401`, som för en klinik utan klinik-id.
- **Petvold räknar ut omfånget**, i stället för att lita på en lista i tokenen. Kunden ser:
  - de policyer där kunden är försäkringstagare i dag eller har varit det
  - skadorna på de policyerna
  - kundens egna betalarkonton, meddelanden och dokument
- **För tidigare policyer bara läsning.** Skrivning gäller bara policyer där kunden är försäkringstagare i dag.
- **Allt utanför omfånget ger `404`**, inte `403` (ADR 0016).
- `bindsTo: 'policies'` finns kvar för kanaler som redan använder den, men standardrollen `customer-channel` byter till `customer`. `npm run roles:sync` ändrar inte bindningen i en installation som redan har rollen, så bolaget byter själv.

### 2. Kunden står som den som gjorde det

Med bindningen `customer` sparar Petvold `customer:<partyId>`, med portalens `subject` vid sidan av, överallt där det i dag sparas vem som gjorde något. Det gäller till exempel `requestedBy`, `registeredBy` och `by`.
- **Händelser** får inte part-id om de inte redan har det, så att inga personuppgifter går ut i onödan.
- **Back office** visar "Kunden, via kundportalen".

### 3. Stark inloggning för att skriva

Installationen anger vilken inloggningsnivå som krävs för att skriva, genom OIDC-anspråket `acr`. Inställningen heter `PETVOLD_CUSTOMER_WRITE_ACR`, och förvalet är tomt, alltså ingen kontroll. Ett anrop som skriver med en lägre nivå får `403` med `type` …/step-up, så att portalen kan be kunden logga in igen med BankID. Läsningar påverkas inte.

### 4. Skadeanmälan: de anrop som öppnas först

Standardrollen `customer-channel` får rättigheterna:

| Rättighet | Anrop | Med bindningen `customer` |
| --- | --- | --- |
| `claims:register` | `POST /v1/claims` | Bara för en egen policy. `channel` blir alltid `customer`, och `clinicId` får inte anges. |
| `claims:register` | `POST /v1/claims/{id}/documents` och `…/attachments` | Kvitton, journal och bilder på en egen skada |
| `claims:register` | `POST /v1/claims/{id}/information-requests/{rid}/answers` | Svar på en begäran om komplettering som gick till kunden (`recipient: customer`) |
| `claims:register` | `POST /v1/claims/{id}/withdrawals` | Ta tillbaka en egen anmälan före beslut |
| `payments:payee-write` | `POST /v1/payees/{partyId}/accounts` | Bara för den egna parten. Nya uppgifter spärras som i dag (UTB-07), och kanalen kan aldrig släppa en spärrad utbetalning. |

`claims:register` täcker alltså fler anrop för kunden än för en klinik. Därför kontrollerar API-lagret varje anrop mot bindningen, inte bara rättigheten. `…/corrections` (rättelse) ligger kvar hos handläggaren, eftersom en rättelse kan öppna ett beslut igen (ADR 0036).

### 5. Samma bedömning som andra skador

En skada från kunden bedöms med samma regler som en från kliniken.
- **Skillnaden ligger i reglerna.** Skadereglerna kan redan skilja på kanal: `channel` finns i underlaget. Ett bolag som vill att alla skador från kunden prövas av en person första tiden gör det i sin regelserie, med samma fyra ögon och simulering som andra regler (ADR 0018, 0021).
- **Petvold gör inget eget undantag.**
- **Utbetalningen** går till försäkringstagaren, och obetald premie kan kvittas (UTB-10).

### 6. Ordningen för resten av självservicen

Varje steg är en egen PR med samma bindning, och ingen behöver en ny ADR:
1. skadeanmälan
2. mina uppgifter
3. betalsätt
4. förnyelse och avböjande
5. betaltermin
6. att teckna själv

Betaltermin kräver en ny premieplan mitt i en term, vilket inte finns i dag. Det steget kan därför behöva ett eget beslut om hur planen byts.

## Konsekvenser

- En kund kan anmäla en skada dygnet runt, med kvitton, utan kundtjänst. Kundtjänsten får färre samtal och handläggaren samma underlag.
- Varje anrop som en kund kan göra prövas mot kundens part, så att en kund aldrig når någon annans policy eller konto (OWASP API1, BOLA). Det kräver tester per anrop med två kunder.
- Omfånget räknas ut vid varje anrop från policyerna och betalarkontona. Det blir en uppslagning till, som kan cachas per anrop.
- Bolagets identitetstjänst måste lägga part-id i tokenen. Det kräver att kunden finns som part i Petvold, vilket en kund med policy alltid gör.
- Ett bolag som inte vill öppna skrivning behåller rollen utan rättigheterna.

## Alternativ

- **Behålla `policyIds` i tokenen och lägga till skrivrättigheter.** Det är enklast, men listan blir fel så fort kunden får en ny policy, och tokenen säger ändå inte vem kunden är. Valdes bort.
- **En egen kund-API med egna adresser** (`/v1/me/claims`). Det blir tydligt för portalen, men varje anrop måste byggas två gånger och kontraktet blir dubbelt. Valdes bort. Bindningen gör samma anrop säkra för kunden.
- **Petvold sköter kundens inloggning.** Det strider mot ADR 0016: Petvold lagrar inga användare, och bolaget har redan BankID i sin portal. Valdes bort.
- **Att tidigare försäkringstagare får anmäla skador** för tiden de hade policyn. Det är rimligt efter en överlåtelse, men ersättningen går till den som är försäkringstagare den dagen ordern görs (UTB-02). Det tas därför av kundtjänst tills vidare.

## Att avgöra

Varje fråga har ett förval, så att ADR:n kan beslutas som den står:

1. **Inloggningsnivå för att skriva:** förvalet är ingen kontroll, och bolaget ställer in `acr`. Alternativet är att BankID krävs som förval i marknaden SE.
2. **Ta tillbaka en anmälan:** förvalet är ja, före beslut. Alternativet är att bara kundtjänst får göra det.
3. **Betaluppgifter från kunden:** förvalet är ja, med spärren i UTB-07. Alternativet är att uppgifterna bara får lämnas via kundtjänst.
4. **Bindningen för `customer-channel`:** förvalet är att den byter till `customer`. Alternativet är en ny roll, `customer-self-service`, så att `customer-channel` är orörd.

## Källor

- OWASP API Security Top 10 (2023): API1 Broken Object Level Authorization och API5 Broken Function Level Authorization. owasp.org/API-Security
- OpenID Connect Core 1.0, avsnitt 2: anspråket `acr` (Authentication Context Class Reference). openid.net/specs/openid-connect-core-1_0.html
- Dataskyddsförordningen (EU) 2016/679, artikel 5.1 c (uppgiftsminimering) och artikel 32 (säkerhet i behandlingen).
- Försäkringsavtalslagen (2005:104) 7 kap. 1 §: ersättning betalas senast en månad efter att underlaget är komplett. Det gäller oavsett kanal.
- ADR 0016 (behörighet), ADR 0036 (skadeprocessen), ADR 0040 punkt 8 (utbetalning och kvittning).
