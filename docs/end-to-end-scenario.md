# End-to-end-scenarier: en hel kundresa

Scenarierna följer en kund från första kontakten till att kunden lämnar: teckning, prövning, skada, livet med policyn, pengarna och radering. Varje steg beskriver hur det testas för hand i back office och vad som ska hända. Efter varje scenario står vad [demotjänsten](teknik/demotjanst.md) ska visa, eftersom den kontrollerar händelserna och pengarna utifrån, som bolagets andra system. Sist finns en lista över det som saknas i gränssnittet.

*Uppdaterat 2026-12-08, efter Autogiro (ADR 0042), kull i ett anrop, ändring i fel ordning och självriskperioden över förnyelsen (ADR 0044).*

Petvold är headless. Kunden har inget eget gränssnitt, utan bolagets kanaler (webb, app, telefon) anropar API:t. I back office gör en handläggare det som kunden gör i en kanal.

## Förberedelser

1. Starta allt från tomt, så att exempeldatan och meddelandena skapas på nytt:
   ```
   npm run dev:reset
   npm run dev:up        # Postgres, SeaweedFS, Gotenberg och migreringar
   npm run roles:sync -- --apply
   npm run dev           # API:et på http://localhost:8787
   npm run ui:dev        # back office på http://localhost:5180
   npm run dev -w @petvold/demo   # demotjänsten på http://localhost:8790
   ```
   Demotjänsten prenumererar själv på alla händelser när API:et svarar, och signerar låtsasbankens inbetalningar med dev-serverns hemlighet. Starta den innan scenarierna, så får den allt från början.
2. Logga in med en dev-token. `dev-all` når allt utom det som kräver fyra ögon. Använd rollerna nedan för att se att behörigheterna stämmer.

| Token | Roll | Används till |
| --- | --- | --- |
| `dev-registrar` | registrerar djur och parter | kund och djur |
| `dev-seller` | tecknar policyer | teckning, ändring, uppsägning och förslag |
| `dev-underwriter` | prövar ansökningar | manuell prövning |
| `dev-handler` | handläggare, beslutsgräns 25 000 kr | skador |
| `dev-approver` | attestant | belopp över handläggarens gräns |
| `dev-documents` | bolagets dokumentsystem | meddelanden och utskick |
| `dev-communications` | kommunikation | texter och vem som gör dokumenten |
| `dev-operations` | drift | körningar |
| `dev-privacy`, `dev-privacy-2` | dataskydd | radering med fyra ögon |
| `dev-billing` | ekonomi | okopplade inbetalningar, spärrade utbetalningar, kreditnotor och återbetalningar |
| `dev-billing-manager` | ekonomichef | kreditförslag över ekonomins gräns |
| `dev-accountant` | redovisning | verifikationer och dagsavslut |
| `dev-admin`, `dev-admin-2` | administratörer | roller och gränser med fyra ögon |

**Exempeldata:**
- Anna (`pty_owner001`) och Bella (`ani_bella`, `pol_bella`) har fyra skador, en i varje kö.
- Erik (`pty_owner002`) äger Doris.
- Sara (`pty_owner003`) äger Max, Ludde och Smilla.
- Kajsa, Rocky och Sixten är ansökningar: godkänd med ett undantag, hänvisad till prövning och avslagen.

**Tid:** dev-servern startar inte schemaläggaren. Förnyelse, fakturering, påminnelser och dagsavslut körs med "Kör nu" under Körningar (`dev-operations`). Faktureringen, påminnelserna och tillgodohavandena går också att starta från sidan Banken i demotjänsten.

**Demotjänsten efter varje scenario:** översikten på `http://localhost:8790` ska säga **Allt stämmer**. Det som väntar räknas för sig och är inget fel:
- ett förslag som väntar på attest
- ett meddelande som inte skickats än, men har tid kvar till sin sista dag
- en utbetalning som väntar på betaluppgifter

Ett meddelande som inte rapporterats som skickat före sin sista dag blir ett fel i kontroll M1. Rapportera därför utskicken som `dev-documents` i scenarierna.

## Scenario 1: ny kund tecknar en försäkring

**Mål:** en ny kund med en hund får en policy, ett försäkringsbrev och dokumentet i sin lista.

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-registrar`: Kunder → **Registrera part**. En person med namn, adress och språk sv. Knappen syns bara med rättigheten `parties:write`. | Partens sida öppnas med ett nytt `pty_`-id. |
| 1b | Kunder → sök på en del av namnet, "Namn eller e-post". | Parten finns i listan över träffar med status Aktiv, och en rad öppnar partens sida. |
| 2 | Partens sida → **Registrera djur**: hund, ras, kön, födelsedag och chipnummer. Ägaren är redan ifylld. | Djurets sida visar ägaren. Partens sida visar djuret under "Djur som parten äger i dag". |
| 3 | `dev-all`: partens sida → djurlistan → **Ny försäkring** på djuret. Djuret och kunden är ifyllda, och produkterna som säljs för arten visas med pris. Välj en produkt utan hälsofrågor, till exempel `SE-HUND-BAS@2026.1`. | Priset till höger visar premien per år och för terminen. Ett startdatum som ligger för långt fram nekas (`maxStartAheadDays`). |
| 4 | Prova kampanjkoden `PUPPY2026`. | Priset ändras, och koden syns i prisets underlag. |
| 5 | **Fortsätt** genom kund och djur. Kryssa i de dokument som kunden har fått, välj betalning och tryck **Teckna försäkringen** i sammanfattningen. | Resultatet säger att försäkringen är tecknad, med en länk till policyns sida med termin, villkor och historik. |
| 6 | **En ny försäkring till** för samma djur och period. | Steget Djur säger att djuret redan är försäkrat och när en ny policy kan börja, och Fortsätt går inte vidare. |
| 7 | `dev-documents`: Meddelanden → fliken Väntar. | Ett försäkringsbrev (`policy-confirmation`) för policyn, med "Skicka senast" om tre dagar och lagrummet FAL 2 kap. 4 §. |
| 8 | Öppna det och tryck **Gör PDF**. | En PDF/A skapas och visas under "PDF från Petvold". **Öppna** visar brevet med kundens namn och adress, djurets namn, villkoren och dokumenten. |
| 9 | **Rapportera ett utskick**: Skickat, kanal `digital-mailbox`, och dokument-id och sha256 från bolagets arkiv. | Status blir Skickat, och utskicket syns i tabellen. |
| 10 | `dev-all`: kundens sida → kortet **Dokument**. | Försäkringsbrevet finns med, både PDF:en från Petvold och utskicket från bolagets arkiv. |

**Demotjänsten:** `policy.issued` och `notice.created` syns under Händelser. Policyns sida i demotjänsten (`/policies/{id}`) visar försäkringstagaren, djuret, terminen med premien, premieplanen och kontrollerna. Efter steg 9 har meddelandet `notice.delivered`.

**Variant 1b, Petvold gör breven:** som `dev-communications`, gå till Inställningar → Meddelanden → **Vem gör dokumenten**, välj Petvold, skriv ett skäl och tryck **Spara en ny version**. Teckna sedan en ny policy.
- **Förväntat:** försäkringsbrevet har en PDF utan att någon trycker "Gör PDF". "Dokumentet görs av" visar Petvold, och rapporten om utskick frågar bara efter kanal.
- **Utan Gotenberg:** inställningen nekas med ett meddelande om `PETVOLD_GOTENBERG_URL`.

## Scenario 2: ansökan med hälsofrågor och manuell prövning

**Mål:** en produkt med hälsofrågor ger en ansökan som godkänns, godkänns med ett undantag eller avslås.

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-seller`: Policyer → **Ny försäkring**. Ange hund och födelsedag, visa priserna och välj `SE-HUND-PLUS@2026.1`. Sök fram Sara och välj hunden Max. | Steget **Hälsofrågor** finns med, och priset säger vad svaren skulle ge när alla är besvarade. |
| 2 | Svara Ja på en fråga om tidigare öroninflammation, gå vidare till sammanfattningen och tryck **Skicka ansökan**. | Resultatet säger att ansökan väntar på manuell prövning, med sista dag för svar. Den syns under Ansökningar. |
| 3 | `dev-underwriter`: öppna ansökan → **Pröva** → **Godkänn och teckna policyn**, med undantaget diagnoskoden `ORA-OTIT`. | Policyn tecknas, och undantaget syns under Förbehåll på policyns sida. |
| 4 | Skicka en ny ansökan för en annan hund och **Avslå** den med ett skäl. | Ansökan är avslagen, och ett meddelande `application-declined` skapas. |
| 5 | `dev-documents`: öppna avslaget under Meddelanden. | Märkt "Text saknas", eftersom bolagets text om hur ett beslut prövas inte finns. Avslaget ligger i kön. |
| 6 | `dev-communications`: Inställningar → Meddelanden. Fyll i "Hur ett beslut prövas (sv)" och spara. | Nya avslag blir kompletta. Ett avslag som redan skapats behåller det det skapades med. |
| 7 | Skicka en ansökan och **Återkalla** den innan den prövas. | Ansökan är återkallad och kan inte längre prövas. |

**Demotjänsten:** `application.accepted` följs av `policy.issued` med samma ansökan (kontroll P1). Avslaget ger `application.declined` och ett meddelande.

## Scenario 3: skada från anmälan till beslut

**Mål:** en skada regleras med karens, komplettering, attest, skadebesked och omprövning.

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-handler`: Skador → **Registrera skada** på den nya policyn från scenario 1, med behandlingsdatum dagen efter start. | Förhandsvisningen visar avslag på grund av karens. Steget visar att karensen fungerar. |
| 2 | Registrera en skada på `pol_bella` med en faktura på 6 000 kr och diagnosen öroninflammation. | Ett beslut eller förslag med beräkningen steg för steg: fakturerat, det som inte ersätts, fast och rörlig självrisk. |
| 3 | Öppna en skada och **Begär komplettering** av kunden, till exempel en journal. | Skadan har status "Väntar på komplettering". Ett meddelande `claim-information-request` skapas. Tiden på en månad (FAL 7 kap. 1 §) räknas från när underlaget är komplett. |
| 4 | Ladda upp journalen som PDF under **Bilagor** → **Lägg till bilagan**, och registrera kundens svar. | Bilagan sparas i arkivet och öppnas med en länk som gäller i 15 minuter. Kompletteringen är besvarad. |
| 5 | Registrera en skada på över 25 000 kr och föreslå **Godkänn utbetalning**. | "Väntar på attest". Handläggaren kan inte attestera sitt eget förslag. |
| 6 | `dev-approver`: **Attestera**, eller **Skicka tillbaka till handläggaren**. | Beslutet fattas, eller förslaget går tillbaka med en kommentar. |
| 7 | `dev-documents`: skadebeskedet (`claim-decision`) under Meddelanden → **Gör PDF**. | PDF:en visar utfall, beräkning, eventuell motivering och bolagets text om hur man klagar. |
| 8 | `dev-handler`: **Begär prövning** för kundens räkning på ett automatiskt beslut. | "Prövning begärd". Ett nytt beslut av en person besvarar begäran. |
| 9 | Rätta skadan (rättelse) med ett nytt belopp, och **Ompröva**. | Rättelsen blir en ny revision. Ett nytt beslut fattas bara om utfallet ändras. |
| 10 | Registrera en dubblett och **Stäng utan beslut** (Avvisa skadan). | Stängd utan beslut. Inget betalas, och inget av försäkringsbeloppet används. |
| 11 | `dev-handler`: skadans historik → **Varför?** vid ett beslut → **Räkna om från underlaget**. | Samma resultat som det sparade beslutet, eller en lista över vad som skiljer sig (ADR 0018). |
| 12 | Registrera en skada på en policy från testdatan som har förnyats, med en behandling som började före förnyelsen och slutade efter. | Skadan regleras automatiskt och hör till året behandlingen började, eftersom skyddet fortsätter utan uppehåll med samma försäkringstagare (`policy.continues_during_treatment`, ADR 0044). |

**Demotjänsten:** skadans sida (`/claims/{id}`) visar varje steg från anmälan till beslut. Ett beslut som höjer ersättningen har en utbetalningsorder med höjningen, och en sänkning har `claim.payout_reduced` (kontroll S3). Ett förslag som väntar på attest räknas som väntande. Utbetalningen följer i scenario 6.

## Scenario 4: livet med policyn

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-seller`: policyns sida → **Ändra valen**, till exempel självrisken, från ett datum. | En ny version gäller från datumet och syns under "Versioner över tid". Premien räknas om. |
| 1b | **Ändra valen** igen, till exempel försäkringsbeloppet, från ett datum före ändringen i steg 1. | Den nya ändringen gäller fram till den förra ändringens dag, och den förra läggs om ovanpå med ett nytt nummer (`change.rebased`). Tariffen prissätter båda igen. En produkt utan tariff ger 409. |
| 2 | **Förnya för hand**, eller som `dev-operations` Körningar → förnyelse → **Prova körningen** och **Kör nu**. | En ny termin skapas med ett nytt pris från tariffen och djurets nya ålder, och ett meddelande `renewal-notice` listar det som ändrats med den förra premien. Prova-körningen ändrar ingenting. |
| 3 | `dev-registrar`: djurets sida → **Ägarbyte** → **Byt ägare** till Erik. | Ett erbjudande om att ta över policyn skapas. Det syns under Ägarbyten och dödsfall, och meddelandet `transfer-offer` skapas. |
| 4 | `dev-seller`: Ägarbyten och dödsfall → **Godkänn**, med var den nya ägaren godkände. | Policyn har Erik som försäkringstagare från datumet. |
| 5 | **Säg upp policyn** med kundens uppsägning. Gör sedan **Ångra uppsägningen**. | Uppsägningen får ett slutdatum och ett meddelande `cancellation-confirmation`. Ångra återställer policyn. |
| 6 | Djurets sida → **Rätta uppgifterna** och ange ett dödsdatum. Godkänn sedan förslaget att avsluta policyn under Ägarbyten och dödsfall. | Djuret märks "Dött" och kan inte byta ägare. Policyn avslutas från dödsdatumet först när förslaget har godkänts. |

**Demotjänsten:** policyns sida visar terminerna i ordning (kontroll P2), ägarbytet från rätt försäkringstagare (P5), uppsägningen med premie tillbaka inom terminens premie (P3) och att den ångrats en gång (P4). Varje ändring, förnyelse och avslut ger en ny premieplan eller en kreditnota (B1, B2).

## Scenario 4b: livförsäkring

**Mål:** en hund med livförsäkring får livet ändrat, dör, och livskadan regleras (ADR 0043).

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-seller`: öppna en policy på `SE-HUND-VV-LIV` från testdatan som började för mer än 30 dagar sedan, med livförsäkring 10 000 kr. Den syns i kolumnen Livförsäkring i terminstabellen. En ny policy med liv går att teckna för en hund som är högst sex år, men har då 30 dagars karens vid sjukdom. | Terminen på policyns sida visar livet med period, andel efter ålder och karens. |
| 2 | Policyns sida → **Ändra valen** → höj livet till 20 000 kr från i dag, med en ny premie. | Terminen visar 20 000 kr och höjningen, med 10 000 kr under karensen. |
| 3 | `dev-handler`: **Registrera skada** → Livförsäkring, dödsdag i dag, sjukdom, avlivad utan veterinärens bedömning. | Inom karensen för höjningen bygger beräkningen på 10 000 kr. Regeln `VET_STATEMENT` kräver granskning, så skadan går till en handläggare. |
| 4 | **Besluta** och godkänn. | Ersättningen är 10 000 kr gånger andelen för hundens ålder, med en utbetalningsorder. |

**Demotjänsten:** kontroll S4 räknar om livskadans ersättning från beloppet och andelen i `claim.decided`, och jämför beloppet med policyns livbelopp dagen hunden dog.

## Scenario 5: kunden lämnar

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 0a | `dev-registrar`: lägg till ett personnummer på fel part. Tryck **Ta bort** vid numret, ange ett skäl och tryck **Ta bort numret**. Lägg sedan till numret på rätt part. | Numret visas under "Borttagna nummer", maskerat och med skälet. Det går att lägga till på den andra parten. |
| 0b | `dev-privacy`: partens sida → **Begränsning**. Ange ett datum och ett skäl och tryck **Begränsa behandlingen**. Häv sedan med **Häv begränsningen**. | Parten är märkt "Begränsad till". Den syns inte för `dev-registrar` vid sökning, men syns igen när begränsningen hävts. |
| 0c | `dev-registrar`: för Bellas ägare Anna (`pty_owner001`), **Avsluta parten** med orsaken Avliden. | Nekas, eftersom Anna är försäkringstagare på `pol_bella`. Svaret anger policyn. |
| 0d | Avsluta en part som inte har någon policy som löper, till exempel parten från 0a, med orsak, datum och skäl. Gör sedan **Öppna parten igen**. | Parten är märkt "Avslutad" med datumet, och Ny försäkring och Registrera djur försvinner. När den öppnats igen är den aktiv. En policy som sagts upp löper till slutdatumet, och fram till dess kan försäkringstagaren inte avslutas. |
| 1 | `dev-privacy`: partens sida → **Begär radering**. | Begäran väntar på en andra person. Det som lagen kräver att bolaget sparar raderas inte. |
| 2 | `dev-privacy-2`: Radering → öppna begäran och godkänn den. | Parten anonymiseras. Namn och adress försvinner, men beslut och belopp finns kvar. |
| 3 | `dev-operations`: Körningar → gallringen → **Prova körningen**. | Listan visar vad som skulle gallras enligt inställningen för gallring per marknad. |

**Demotjänsten:** inget nytt för pengarna. En anonymiserad kund visar `Anonymiserad` i stället för namnet på kundens sida i demotjänsten, men händelserna och beloppen finns kvar.

## Scenario 6: pengarna

**Mål:** en kund betalar med låtsasbanken, får ersättning för en skada till sitt konto och får premie tillbaka när policyn avslutas. Petvold och banken ska vara överens om varje krona. Kör det mot en ny kund från scenario 1, eller mot en kund i exempeldatan.

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-seller`: teckna en ny policy med **Betalar** satt till **Per månad**, start i dag. | Policyns sida visar betalningsintervallet. Partens sida får ett betalarkonto. |
| 2 | Demotjänsten → **Banken** → **Fakturering** (eller `dev-operations`: Körningar → `billing.invoicing` → **Kör nu**). | En faktura med den första delbetalningen och en OCR-referens. Den syns under Fakturor att betala i banken, och under betalarkontot i back office. |
| 3 | Banken: **För lite** på fakturan. | Fakturan blir delvis betald. Inbetalningen syns på kundens konto i banken. |
| 4 | Banken: **Betala** på samma faktura. | Fakturan blir betald (`invoice.paid`). |
| 5 | Kör faktureringen igen när nästa delbetalning är nära, eller teckna en till policy. Banken: **Utan referens** på den nya fakturan. | Inbetalningen hamnar under Betalningar → **Okopplade inbetalningar**. Fakturan är fortfarande obetald. |
| 6 | `dev-billing`: Betalningar → Okopplade inbetalningar → **Koppla** till kundens betalarkonto. | Inbetalningen kopplas, och fakturan blir betald. |
| 7 | `dev-handler`: registrera en skada på policyn efter karenstiden och besluta en ersättning. | En utbetalningsorder (`claim.payout_ordered`). Utbetalningen väntar på betaluppgifter. |
| 8 | `dev-all`: partens sida → **Ge nya uppgifter** med ett svenskt konto. | Utbetalningen betalas ut (`payout.paid`), eller spärras om nya uppgifter ska kontrolleras först. Då släpper `dev-billing` den under Betalningar → **Spärrade utbetalningar**. |
| 9 | `dev-seller`: **Säg upp policyn** med ånger inom fjorton dagar. | Policyn avslutas med premie tillbaka. Fakturan krediteras med en kreditnota, och det som betalats blir ett tillgodohavande på betalarkontot. |
| 10 | `dev-billing`: betalarkontot → **Betala tillbaka**, eller kör `billing.credits` från banken. | En återbetalning (`refund.ordered`) som betalas ut till kundens konto (`payout.paid` med `purpose: premium-refund`). |
| 11 | `dev-operations`: Körningar → `accounting.day-close` → **Kör nu**. `dev-accountant`: Bokföring → dagsavslutet. | Dagen balanserar, med kontonummer från kontoplanen. |

**Demotjänsten:**
- **Översikten** säger **Allt stämmer**.
- **Kontrollerna:**
  - B3: varje inbetalning från banken finns i Petvold och i billing.
  - B4: utbetalningsordern är betald en gång.
  - B6: återbetalningen är betald.
  - B7: dagen balanserar.
  - B8: banken och Petvold är överens.
- **Kundens sida** i demotjänsten visar kontot i banken: startsaldot minus inbetalningarna plus ersättningen och premien tillbaka.

**Variant, obetald premie:** låt en faktura vara obetald och kör `billing.dunning` från banken på dagar efter förfallodagen, eller slå på bankens **automatiska läge** med en andel som aldrig betalas.
- **Förväntat:** en påminnelse (`invoice.overdue`) tidigast 7 dagar efter förfallodagen, och uppsägning för obetald premie tidigast efter 21 dagar. En betalning före uppsägningsdagen återställer policyn (kontroll B5).
- **Tips:** på dev-servern går tiden inte fram. Testa varianten i demon på servern, där testdatan har sex månader bakåt.

## Scenario 6b: Autogiro

**Mål:** ett medgivande blir aktivt hos Bankgirot, och en faktura dras med Autogiro (ADR 0042).

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-billing`: öppna en kund från testdatan med personnummer, alltså en av Skatteverkets testpersoner. Partens sida → **Medgivanden för Autogiro**. | Medgivandet är aktivt, med betalarnummer och maskerat konto. Betalarkontot betalar med autogiro. |
| 2 | Kundens betalarkonto → fakturorna. | En faktura har `paymentMethod: autogiro`, och meddelandet till kunden säger "… dras via Autogiro den …". |
| 3 | `GET /v1/collections?partyId=…` och `GET /v1/autogiro-reports`. | Dragningarna är betalda eller misslyckade, och rapporterna från låtsasbanken visar vad varje rapport gav. |

**Demotjänsten:** kontroll A1 följer att varje faktura med autogiro blir betald, misslyckas eller krediteras inom fem dagar efter förfallodagen. `mandate.activated`, `collection.failed` och `payment.reversed` syns bland händelserna.

## Scenario 7: bolagets inställningar med fyra ögon

| # | Gör (token) | Förväntat |
| --- | --- | --- |
| 1 | `dev-admin`: Inställningar → Roller och gränser → ändra handläggarens gräns och tryck **Föreslå ändringen** med ett skäl. | Förslaget väntar. Gränsen är oförändrad, och **Godkänn** är avstängd för den som föreslog. |
| 2 | `dev-admin-2`: samma sida → **Godkänn**. | Den nya gränsen gäller direkt. Versionen visar båda administratörerna. |
| 3 | `dev-handler`: besluta en skada mellan den gamla och den nya gränsen. | Beslutet går till attest eller inte, efter den nya gränsen. |
| 4 | `dev-admin`: föreslå en ändring och **Dra tillbaka** den med ett skäl. | Förslaget är avslaget, och ett nytt kan föreslås. |

## Vad som saknas i gränssnittet

Kontrollerat mot kontraktet 2026-12-08: 31 av 211 operationer används inte av back office. De flesta är uppslag av ett enda objekt som back office visar på ett annat sätt, de gamla vägarna för körningar (`POST /v1/renewal-runs` med flera) som Körningar har ersatt, eller utbytet av filer med Bankgirot. Det som påverkar kundresan:

| Saknas | Var i resan | Testas i dag |
| --- | --- | --- |
| **Kundens egen kanal** | Ansökan, svar på komplettering, begäran om prövning, godkänt erbjudande | Headless med avsikt. Handläggaren gör det i back office, eller kanalen anropar API:t med `dev-customer` på API-sidan `/docs`. |
| **Länkarna till ett dokument, och att spärra en länk** | Efter att ett brev delats med kunden | API: `GET /v1/documents/{id}/links` och `…/revocations` |
| **Premieplanen** | Policyns och betalarkontots sida | API: `GET /v1/premium-plans?policyId=…`. Demotjänstens policysida visar den. |
| **Klinikens uppslag av djur** | Kliniken anmäler en skada | API: `GET /v1/animal-summaries` med `dev-clinic` |
| **Kull i ett anrop** | Teckning för en uppfödare | API: `POST /v1/litters/{id}/policies`. Back office tecknar en valp i taget. |
| **PDF av andra meddelanden** | Förnyelse, uppsägning, avslag, komplettering, erbjudande | Mallar finns för skadebesked, försäkringsbrev och faktura. Övriga gör bolagets dokumentsystem, eller rapporteras som skickade. |
| **Autogiros filer och rapporter** | Utbytet med Bankgirot | API: `/v1/autogiro-files` och `/v1/autogiro-reports`. I demon gör låtsasbanken det. |
| **SEPA-autogiro och Swish direkt** | Återkommande dragning i en EUR-marknad, och Swish utan betallänk | Planerat i ADR 0042. |

Det som stod här förut och nu finns: premier, fakturor, betalningar och utbetalningar (ADR 0040), Autogiros medgivanden, betalsätt och dragningar, omräkning av ett beslut, policyns läge en viss dag, översikten på startsidan, simulering av regler och ändring av referensdata. Webhooks har en mottagare i demotjänsten.
