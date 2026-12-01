# 0042. Autogiro, SEPA-autogiro och Swish direkt

- Status: Beslutad
- Datum: 2026-11-30, beslutad 2026-12-01

## Sammanhang

ADR 0040 lägger betaltjänsterna i steg 7, i ordningen bankfiler, Stripe eller Surfboard, Autogiro och SEPA, och Swish. Bankfilerna (7a och 7b) och Stripe (7c) är byggda. Kvar är återkommande dragningar från kundens konto och Swish direkt.

Djurförsäkring i Sverige betalas till stor del varje månad med autogiro. Utan Autogiro kan Petvold bara ta betalt med faktura, kort och engångs-Swish, och det räcker inte för ett bolag som vill ha månadspremier.

ADR 0040 har redan bestämt:
- **Betalarkontot har ett betalsätt:** faktura, autogiro eller direktdebitering, Swish eller sparat kort.
- **`billing` beställer en dragning** av `payments` på förfallodagen.
- **`payments` äger medgivandena** och betaluppgifterna.
- **En återförd dragning** öppnar fakturan igen.
- **Med autogiro** är fakturan ett besked om dragningen.

Det som saknas är hur medgivandena kommer in, hur filerna till och från Bankgirot byggs, hur resultaten blir inbetalningar, och vilka tidsgränser som gäller.

**Fakta från Bankgirots publika manualer** (se Källor):
- **Filerna:** Autogiro sköts med filer i fast format, 80 tecken per post, i ISO 8859-1 med CRLF. Filer till Bankgirot har avsnitt med en öppningspost (TK01) följd av:
  - medgivanden: TK04 nytt, TK03 makulering, TK05 byte av betalarnummer
  - betalningar: TK82 dragning, TK32 utbetalning
  - makuleringar och datumändringar: TK23–TK29
- **Svaren:** Bankgirot svarar i den nya layouten med:
  - en medgivandeavisering (TK73, med informations- och kommentarskoder)
  - en betalningsspecifikation (TK15, TK82, TK16, TK32, TK17, TK77 och TK09, med statuskod 0 genomförd, 1 täckning saknas, 2 koppling saknas och 9 förnyad täckning)
  - avvisade betalningar (TK82 och TK32 med kommentarskoder)
- **Förändringsskydd:** varje fil till Bankgirot måste ha det, till exempel ett leveranssigill med HMAC SHA-256 (TK00 först, TK99 sist). Sigillet ska skapas av sigillprogramvaran, inte av programmet som gör betalningsunderlaget.
- **Tidsgränser:**
  - Ett nytt medgivande ska vara hos Bankgirot sex bankdagar före den första dragningen.
  - Betalningsunderlaget ska vara där senast bankdagen före betalningsdagen, gärna två bankdagar före om beloppet återkommer och fem bankdagar före om det inte gör det.
  - Betalaren ska aviseras senast åtta bankdagar före betalningsdagen.
  - Bolaget makulerar ett medgivande med 30 dagars varsel, utom när täckning saknats flera gånger eller kontot avslutas.
  - En begäran från betalaren om att makulera ska verkställas inom två bankdagar.
- **Betalaren** identifieras med ett betalarnummer, upp till 16 siffror, som är unikt hos bolaget. Medgivandet ska arkiveras och kunna visas inom två arbetsdagar.
- **Återbetalning:** betalaren kan få en dragning återbetald genom sin bank, enligt lagen om betaltjänster. Den kommer som TK77 med en orsakskod.

## Beslut

### 1. Betalsätt på betalarkontot

`PayerAccount.paymentMethod` får värdena `invoice`, `autogiro` och `sepa-direct-debit`. Swish och sparat kort förblir engångsbetalningar på en faktura (steg 7c). Ett byte av betalsätt gäller från nästa delbetalning som inte är fakturerad. Det kräver ett aktivt medgivande, utom vid byte till faktura.

### 2. Medgivanden i `payments`

Ett medgivande (`mnd_`) hör till en part och ett betalarkonto. Det har:
- schemat (`autogiro` eller `sepa`) och marknaden
- betalarnumret (Autogiro) eller mandatreferensen (SEPA, samma som id:t)
- kundens bankkonto: clearing- och kontonummer, eller IBAN
- hur det lämnades (`channel` eller `internetbank`), och när det signerades
- `pending`, `active`, `rejected` eller `cancelled`, med Bankgirots kod när det avvisas

Bankuppgifterna sparas som betaluppgifterna (ADR 0040, punkt 8): maskerade i API:t, loggade och raderade med parten.

**Hur ett medgivande kommer in:**
- **Från bolagets kanal:** kanalen samlar in medgivandet, till exempel med BankID på bolagets webb, och registrerar det med `POST /v1/mandates`. Det signerade dokumentet läggs i arkivet (ADR 0038), så att det kan visas inom två arbetsdagar.
- **Från internetbanken:** Bankgirots fil med nya medgivanden (TK51–TK56) läses in, och Petvold godkänner det om betalarnumret stämmer. Det byggs efter kanalens väg.
- **Medgivanden på papper** registreras av en person i back office, med det inskannade dokumentet.

**Makulering:**
- En begäran från kunden makuleras direkt och skickas i nästa fil, inom två bankdagar.
- Bolagets egen makulering anger dagen den gäller, minst 30 dagar fram, och ett meddelande till kunden (ADR 0032). Undantagen (upprepat utan täckning, kontot avslutat) gäller direkt.

### 3. Betalarnumret

Varje betalarkonto med autogiro får ett betalarnummer ur en nummerserie per installation (16 siffror, med kontrollsiffra enligt 10-modulen). Personnumret används inte, eftersom det då hamnar i fler filer och system än det behöver.

### 4. Dragningar

- **Faktureringen gör samma faktura** som förut (ADR 0040, punkt 5). För ett konto med autogiro är meddelandet till kunden ett besked om dragningen, med texten "Beloppet dras via Autogiro" och dagen. Fakturans framförhållning (förval 20 dagar) ger det minst åtta bankdagar före.
- **`billing` beställer dragningen** när fakturan görs: belopp, förfallodag och fakturans OCR. *Byggt så (2026-12-01): `invoice.issued` har betalsättet, och `payments` beställer dragningen från den. Det behövs ingen egen händelse `collection.ordered`.* `payments` lägger in den i nästa betalningsunderlag. En dragning per faktura, som engångsbetalning (periodkod 0) med OCR som referens. Ingen självförnyande dragning används, eftersom beloppen ändras med delbetalningar, ändringar och tillgodohavanden.
- **En faktura som krediteras eller betalas** innan dragningen gjorts ger en makulering av just den dragningen (TK25, med betalningsdag, belopp och referens) i nästa fil. TK23 makulerar alla betalningar för betalarnumret och används inte. *Rättat 2026-12-01 när filen byggdes.*
- **Betalningsdagen** är förfallodagen, eller närmast följande bankdag.

### 5. Filerna

Samma modell som bankfilerna i 7a och 7b:
- **Petvold gör filen till Bankgirot** när en person eller integration ber om den, med rättigheten `payments:export`. Filen har medgivanden, dragningar och makuleringar som väntar.
- **Utan sigill.** Bolagets filöverföring eller sigillprogramvara lägger på förändringsskyddet och skickar filen, så som Bankgirot kräver. Petvold har därför aldrig sigillnyckeln.
- **Bankgirots rapporter läses in** med `POST /v1/payment-files` och rättigheten `payments:import`: medgivandeavisering, betalningsspecifikation, avvisade betalningar och makuleringar.
- **Bara den nya layouten.** Den gamla saknar information som bara finns i Autogiro Online.
- **Varje fil sparas** med kontrollsumma, vem och när, som förut. En fil med kontonummer töms när en betalare i den raderas.

### 6. Resultaten

| Från Bankgirot | I Petvold |
| --- | --- |
| TK73, nytt medgivande godkänt (kommentarskod 32) | Medgivandet blir `active` |
| TK73, avvisat eller makulerat, med kommentarskod | Medgivandet blir `rejected` eller `cancelled` med koden. Kontot får faktura som betalsätt, och kunden ett meddelande. |
| TK82 med status 0 | En inbetalning med fakturans OCR (`payment.succeeded`), som kopplas som förut |
| TK82 med status 1 eller 2 | Dragningen misslyckades (`collection.failed`). Fakturan står kvar som obetald, och påminnelsen följer (ADR 0040, punkt 7). |
| TK82 med status 9 | Förnyad täckning: dragningen väntar på ett nytt försök |
| Avvisad betalning (kommentarskod) | Dragningen misslyckades, med koden |
| TK77, återbetalning | Inbetalningen återförs (`payment.reversed`), och fakturan öppnas igen. Bokföringen vänder inbetalningen. |

### 7. Bankdagar

En kalender för svenska bankdagar i `common`: alla dagar utom lördag, söndag, allmänna helgdagar enligt lagen (1989:253) om allmänna helgdagar, midsommarafton, julafton och nyårsafton. Den är ren och testas mot påsken och midsommaren flera år framåt. Andra marknader får sin kalender när de behöver den.

### 8. SEPA-autogiro

Samma modell för EUR-marknader, med `pain.008` ut och `pain.002` eller `camt.054` in:
- Mandatreferensen är medgivandets id.
- Bolagets borgenärs-id är en inställning per marknad.
- Förhandsbeskedet går som i Autogiro, med regelbokens förval på 14 dagar.
- Returkoderna (till exempel `AM04` täckning saknas och `MD06` återbetalning) får samma utfall som tabellen ovan.

Detaljerna kontrolleras mot EPC:s regelbok och implementationsriktlinjer när steget byggs.

### 9. Swish direkt

- **Utbetalningar av ersättning till ett Swish-nummer** genom Swish API för utbetalningar, med bolagets avtal och signeringscertifikat, och ett id per utbetalning som Petvold sätter.
- **Swish för en faktura** går redan genom Stripe. Swish direkt för det byggs bara om ett bolag inte vill ha Stripe.
- **Återkommande Swish** planeras inte. Ingen publik dokumentation beskriver det.

Detaljerna kontrolleras mot Swish dokumentation för utvecklare när steget börjar.

### 10. Bokföringen

Inga nya kontoslag. En dragning är en inbetalning, och en återbetalning (TK77) vänder den med samma konton.

## Steg

| Steg | Innehåll |
| --- | --- |
| **7d** | Bankdagar i `common`. Medgivanden i `payments` med `POST /v1/mandates`, makulering och lista. Betalarnummer. Medgivandet på partens sida i back office. |
| **7e** | Betalsätt `autogiro` på betalarkontot, med byte. Beskedet om dragningen i stället för faktura. `collection.ordered` från `billing`. Filen till Bankgirot med medgivanden, dragningar och makuleringar. |
| **7f** | Bankgirots rapporter in: medgivandeavisering, betalningsspecifikation, avvisade och makuleringar. Inbetalningar, misslyckade dragningar och återbetalningar som öppnar fakturan igen. |
| **7g** | SEPA-autogiro med `pain.008` och `pain.002`. |
| **7h** | Swish direkt, utbetalningar först. |

**Demon:** låtsasbanken får spela Bankgirot. Den läser Petvolds Autogiro-fil, svarar med medgivandeavisering och betalningsspecifikation, och låter en del dragningar sakna täckning. Demotjänstens kontroller får en för dragningarna: varje dragning ger en inbetalning eller ett misslyckande.

## Konsekvenser

- **Bolaget behöver avtal om Autogiro med sin bank**, ett kundnummer och ett bankgironummer hos Bankgirot, och en filöverföring med sigill. Petvold skickar inga filer själv.
- **Bankgirots rapporter måste läsas in varje bankdag**, av en person eller en integration. Annars blir dragningar som gått igenom inte inbetalningar, och påminnelser går ut i onödan. Kön av filer som inte lästs in syns i back office.
- **Kundens personnummer och kontonummer** hamnar i filen med nya medgivanden. Filen töms vid radering, som utbetalningsfilerna.
- **En återbetalning från kundens bank** kan komma långt efter dragningen, för en obehörig dragning upp till 13 månader enligt Bankgirot. Den öppnar en faktura som redan kan ha varit betald länge, och påminnelsen följer.

## Alternativ

- **En betaltjänst som sköter Autogiro**, till exempel en tjänst som skickar filerna åt bolaget. Det blir färre filer i Petvold, men ett beroende till. Dessutom har de flesta bolag redan en bank som sköter deras Autogiro. Adapter-porten (ADR 0017) gör att en sådan tjänst kan läggas till senare.
- **Självförnyande dragningar** (periodkod 1–8). De blir färre i filen, men varje ändring av beloppet kräver en makulering och en ny dragning, och beloppen ändras ofta.
- **Petvold sigillerar filen själv.** Det skulle ge Petvold sigillnyckeln, och Bankgirot kräver att sigillprogramvaran gör sigillet.
- **Personnumret som betalarnummer.** Det är enklare för bolaget att söka på, men sprider personnumret till fler ställen.

## Källor

- Bankgirot, *Bg Autogiro Teknisk manual*, november 2021. bankgirot.se/globalassets/dokument/tekniska-manualer/autogiro_tekniskmanual_sv.pdf
- Bankgirot, *Bg Autogiro Användarmanual*, december 2025. bankgirot.se/globalassets/dokument/anvandarmanualer/autogiro_anvandarmanual_sv.pdf
- Bankgirot, *Medgivande till betalning via Autogiro* (blanketten), och *Bankernas kontonummeruppbyggnad*, användarmanual: Swedbanks femsiffriga clearingnummer anges med de fyra första siffrorna. bankgirot.se/globalassets/dokument/anvandarmanualer/bankernaskontonummeruppbyggnad_anvandarmanual_sv.pdf
- Bankgirot, *Teknisk manual Förändringsskydd*, juli 2020. bankgirot.se/globalassets/dokument/tekniska-manualer/forandringsskydd_tekniskmanual_sv.pdf
- Lagen (1989:253) om allmänna helgdagar. riksdagen.se
- Lagen (2010:751) om betaltjänster. riksdagen.se
- European Payments Council, *SEPA Core Direct Debit Scheme Rulebook* (EPC016-06) och *Implementation Guidelines* (EPC130-08). europeanpaymentscouncil.eu
- ISO 20022, meddelanden `pain.008`, `pain.002` och `camt.054`. iso20022.org
- SEB, *Swish Utbetalningar*. seb.se
- ADR 0001, 0017, 0018, 0028, 0032, 0037, 0038 och 0040 i det här repot.
