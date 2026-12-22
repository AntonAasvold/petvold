# Back office

Ett gränssnitt för handläggare och back office, byggt på Petvolds API (ADR 0035). Bolaget kan använda det som det är, eller bygga sitt eget med API:t.

## Vad som finns

| Del | Gör | Kräver |
| --- | --- | --- |
| Skador | Arbetsköerna: väntar på beslut, väntar på komplettering, väntar på attest, prövning begärd och beslutade. Ett ärende med uppgifter, beräkning, bedömning regel för regel, beslut och förklaring. | `claims:read` |
| Besluta | Godkänn eller avslå. Mot förslaget krävs skälkod och motivering. Över gränsen blir beslutet ett förslag. | `claims:decide`, och `claims:override` mot förslaget |
| Attestera | Attestera eller skicka tillbaka någon annans förslag | `claims:approve` |
| Pröva | Begär prövning av ett automatiskt beslut för kundens räkning, med kundens synpunkt. En begäran besvaras av ett nytt beslut. | `claims:request-review`, `claims:decide` |
| Ompröva | Bedöm ärendet igen med det som är känt nu | `claims:reassess` |
| Bilagor | Lägg till en bilaga som adress i bolagets arkiv med kontrollsumma, eller ersätt en | `claims:register` |
| Rätta | Rätta behandlingsdagar, diagnos, fakturarader och kanal, med skäl. Ärendet får en ny revision. | `claims:register` |
| Komplettera | Begär underlag av kunden eller kliniken, registrera att det kommit in, eller återkalla begäran | `claims:request-information`, och `claims:register` för att registrera svaret |
| Policyer | De senast tecknade policyerna, med ett intervall för när de tecknades och kolumnen Tecknad. Sök på policy-, djur- eller part-id, personnummer eller chipnummer. Policyn med termer, förbehåll, versioner över tid och historik. | `policies:read`, och `parties:read` eller `animals:read` för personnummer och chip |
| Offerter | Offerter till blivande kunder (ADR 0047), först de öppna, med flikar per status och sök på e-postadress eller offertnummer. Offertens sida visar det som erbjöds, priset, mottagaren, giltighetstiden, mejlet och om kunden öppnat PDF:en. Till höger finns Teckna, Knyt till kund, Dra tillbaka, Radera personuppgifter och historiken. | `offers:read`, `offers:write` för att knyta och dra tillbaka, `policies:write` för att teckna, `parties:erase` för att radera |
| Ansökningar | Kön för manuell prövning, och godkända och avslagna ansökningar. Ansökans sida är byggd som skadans: rubriken "Ansökan för Rocky", djuret och sökanden som länkar, reglernas kontroller, svaren och uppgifterna till vänster. Till höger finns prövningen (godkänn eller avslå, som val med en rad om vad som händer, och motivering), beslutet när det är fattat, återkallelse och historiken. | `policies:read`, `policies:underwrite` för att pröva, `policies:write` för att återkalla |
| Ägarbyten och dödsfall | Förslag som väntar på svar: överlåtelse till ny ägare och avslut när djuret dött. Godkänns eller avböjs från policyn. | `policies:read`, `policies:write` för att svara |
| Kundbrev | Det som behöver en person: misslyckade, försenade och de som saknar en text som lagen kräver. Meddelandets sida är byggd som skadans: typen som rubrik med id, status och flaggor, mottagaren, policyn, ansökan eller skadan som länkar, och sista dag att skicka. Till vänster innehållet med schemat, lagrummet, utskicken och uppgifterna. Till höger PDF:en från Petvold, rapporten om ett utskick (skickat eller misslyckat som val med en rad om vad som händer) och historiken. | `notices:read`, `notices:deliver` för att rapportera |
| Webhooks | Prenumerationer och händelser som inte kom fram. Skapa en prenumeration. Prenumerationens sida är byggd som skadans: beskrivningen som rubrik med id och status, adress, marknader och senaste ändring som fakta, utskicken per flik (kom inte fram, väntar, levererade) och uppgifterna till vänster, och åtgärderna till höger: skicka alla igen, stänga av och sätta på, och ny hemlighet. | `webhooks:read`, `webhooks:manage` för att ändra |
| Inställningar | Roller och gränser, gallring och bolagets texter för meddelanden, som versioner med skäl och historik | `access:read`, `parties:privacy` eller `notices:read`. Att ändra kräver `access:manage`, `parties:erase` eller `notices:configure`. |
| Produkter | Produkterna och varje produktversion med innehåll, säljperiod och livscykel. Produktens sida är byggd som skadans: rubrik och fakta (den publicerade versionen, antal utkast och versioner), versionerna och den valda versionens innehåll till vänster, och den valda versionen med status och åtgärder till höger (skicka till granskning, publicera, ändra, nytt utkast, skicka tillbaka, avsluta försäljning). Ett utkast redigeras i vänsterkolumnen. | `catalog:read`, `catalog:write` för utkast, `catalog:publish` för att publicera, skicka tillbaka och avsluta försäljning |
| Betalningar | Köerna för pengarna: okopplade inbetalningar som kopplas för hand, utbetalningar som spärrats för nya betaluppgifter och släpps av någon annan, utbetalningar som väntar på betaluppgifter, kreditnotor och avskrivningar över gränsen som attesteras eller skickas tillbaka, och avtal med kliniker. Räknaren visar okopplade inbetalningar. | `billing:read` eller `payments:read`. `billing:write` för att koppla, `payments:release` för att släppa, `billing:credit` för att attestera. |
| Bokföring | Dagsavslut med summor, kontrollsumma och fil, saldo per konto, verifikationer med rader, och kontoplanen med versioner | `accounting:read`, och `accounting:configure` för att ändra kontoplanen |
| Dokumentation | Affärsprocesserna och affärsreglerna, och funktionerna, sökbara | Inloggad |
| Arter och raser | Arter, raser och kön med namn per språk, om koden erbjuds för ny data och historiken. En ny kod, och en ändring som ny revision med skäl. | `catalog:read`, `catalog:write` för att ändra |
| Regler och tariffer | Serierna (skaderegler, tariffer, prisvillkor och teckningsregler) och varje version med livscykel. Seriens sida är byggd som produktens. Tariffer och prisvillkor i v1 och v2 har formulär, och en v1 kan bli ett nytt utkast i v2 ([pris](pris.md)). | `rules:read`, `rules:write` för utkast, `rules:publish` för att publicera, skicka tillbaka och avveckla |

## Översikt

Startsidan är **Översikt**, för alla som är inloggade. Den visar det som väntar på en person, i de köer rollen får se:

| Grupp | Köer |
| --- | --- |
| Skador | att besluta, förslag att attestera (`claims:approve`) och begärda prövningar |
| Policyer och kunder | ansökningar att pröva, förslag att besvara och meddelanden som behöver en person |
| Betalningar | okopplade inbetalningar, spärrade utbetalningar, utbetalningar som väntar på betaluppgifter, kreditförslag och återkrav |
| Drift och personuppgifter | raderingar att besluta, webhooks som inte kom fram och händelser som fastnat |
| Drift och bokföring | körningar vars senaste körning misslyckades (`jobs:read`), och senast stängda dag per marknad med en varning när kontoplanen saknar konton (`accounting:read`) |

- **Varje kö är ett kort** med antal, namn och en rad om vad som väntar. Ett kort öppnar kön, på rätt flik, till exempel `/money?tab=recoveries`.
- **Köer med något som väntar** står först i sin grupp. En tom kö har en streckad ram och texten "Inget väntar".
- **Antalen** kommer från köernas egna listor, som menyns räknare, och visar högst 100, sedan "100+".

**Exempel:** ekonomi loggar in och ser två utbetalningar som väntar på betaluppgifter och inget annat. Kortet öppnar fliken under Betalningar.

## Toppraden och menyn

- **Toppraden** visar Petvold och Back office, ett sökfält, språkval, vem som är inloggad och Logga ut.
- **Sökfältet** öppnar en skada (`clm_…`), policy (`pol_…`), ansökan (`app_…`) eller ett meddelande (`ntc_…`) direkt. Allt annat söks bland policyerna: djur- eller part-id, personnummer och chipnummer. Ett personnummer hamnar aldrig i webbadressen.
- **Menyn** visar de avsnitt användaren har rätt till, i grupper med en rubrik över varje. Det man använder mest står överst:

  | Grupp | Avsnitt |
  | --- | --- |
  | | Översikt, startsidan, och under den **Ny försäkring** för den som får teckna (`policies:write`) |
  | Dagligt arbete | Skador, Policyer, Offerter, Kunder och Djur |
  | Att hantera | Ansökningar, Ägarbyten och dödsfall, Kundbrev och Radering av personuppgifter |
  | Ekonomi | Betalningar och Bokföring |
  | Produkt | Produkter, Regler och tariffer, och Arter och raser |
  | Drift | Körningar, Webhooks och Inställningar |
  | | Dokumentation sist, under ett streck |

  En roll ser bara sin del, i samma ordning, och bara rubrikerna för de grupper där den ser något. Det valda avsnittet är svart med vit text. Adresserna följer API:ts namn och är desamma som förut, till exempel `/parties` för Kunder och `/proposals` för Ägarbyten och dödsfall. En räknare visar hur många som väntar i:
  - skadornas kö för beslut
  - ansökningar till manuell prövning
  - ägarbyten och dödsfall som inte är besvarade
  - kundbrev som behöver en person
  - radering som väntar på beslut
  - okopplade inbetalningar
  - reläets döda poster
  - webhooks som inte kom fram

  Räknaren visar högst 100, och "100+" om det finns fler. Den uppdateras när man byter sida.

## Kunder

Avsnittet Kunder (rätten `parties:read`) gäller personer och organisationer (ADR 0026):

- **Hitta en part** med en del av namnet eller e-postadressen, med personnummer, organisationsnummer eller med part-id. En sökning på namn visar upp till 50 parter i en lista med namn, typ, marknad, e-post, ort och status (Aktiv, Begränsad eller Avslutad). Det som söks skickas i sökningens innehåll och hamnar aldrig i en adress. Ett `pty_`-id i sökfältet i toppraden öppnar parten direkt.
- **Registrera en part** (rätten `parties:write`): person eller organisation, marknad, namn, kontaktuppgifter, adress, språk och ett nummer om det finns. Appen säger vad som saknas innan något skickas, till exempel en adress som bara delvis är ifylld.
- **Partens sida:**
  - **uppgifterna**, med personnummer och organisationsnummer först, där personnummer visas maskade. Ett nummer läggs till med "Lägg till ett nummer" i samma kort och tas bort med "Ta bort" på sin rad. Det blir ingen ny revision, eftersom numret har sin egen historik.
  - **djuren som parten äger i dag**, med kolumnen "Försäkrad". Den visar policyn som försäkrar djuret i dag, vem som än är försäkringstagare. Ett djur utan policy har knappen "Ny försäkring", som öppnar Ny försäkring med djuret och parten ifyllda.
  - policyerna där parten är försäkringstagare, för den som får läsa policyer
  - **dokumenten** (ADR 0038): alla dokument om kunden i en lista, nyast först, med typ, vad de gäller och var de finns. Det gäller filer i Petvolds arkiv, brev som bolagets dokumentsystem har skickat och bilagor i bolagets arkiv. "Öppna" ger en länk som gäller i 15 minuter för en fil i Petvolds arkiv, och går till adressen för en fil i bolagets arkiv. Ett brev från bolaget visar sitt id i bolagets arkiv. Listan visar bara det man får se.
  - historiken med varje revision
- **Ändra uppgifterna** (rätten `parties:write`): formuläret börjar på de nuvarande uppgifterna och kräver ett skäl. Varje ändring blir en ny revision.
- **Lägg till ett nummer** (rätten `parties:write`) i kortet Uppgifter, och **ta bort** ett nummer med ett skäl. Borttagna nummer visas under "Borttagna nummer". Ett nummer rättas genom att det tas bort och det rätta läggs till (ADR 0039).
- **Avsluta parten** (rätten `parties:write`) med orsak, datum och skäl, och **öppna den igen**. En avslutad part är märkt "Avslutad", och knapparna för att teckna en försäkring och registrera ett djur försvinner.
- **Begränsa behandlingen** och **häv begränsningen** (rätten `parties:privacy`) med datum och skäl.
- **Begär radering** (rätten `parties:privacy`) med ett skäl utan personuppgifter. En annan dataskyddsansvarig beslutar (ADR 0028).

En anonymiserad part kan inte ändras.

## Teckna och ändra policyer

- **Ny försäkring** (rätten `policies:write`) är kundtjänstens väg för att teckna, ett steg i taget (se [Teckning](../processer/teckning.md#kundtjänstens-väg)). Den startar från sidan Policyer, från djurets sida med djur och ägare ifyllda, och från kundens sida med kunden ifylld. Överst finns stegen. Ett avklarat steg har hel ram och går att gå tillbaka till, det aktuella är svart och de som återstår har streckad ram. Till höger visas priset hela vägen.
  1. **Pris:** art, ras, födelsedag, postnummer och startdag räcker. **Visa priserna** räknar ett pris (`POST /v1/quotes`) för varje produktversion som säljs för arten den dagen, med produktens förval, och visar dem bredvid varandra med försäkringsbelopp, självrisk och om produkten har hälsofrågor. Valen kommer efter att en produkt valts: försäkringsbelopp, självrisk, **livförsäkring** (ADR 0043, inte för ett djur över produktens högsta ålder) och kampanjkod. Priset räknas om vid varje val. **Priset beror på** visar de uppgifter produktens tariff och prisvillkor läser som Petvold inte vet själv (ADR 0045, `GET /v1/price-facts`): djurets kastrering, kön och egna fält så länge djuret inte är registrerat, policyns egna fält, och betalsättet så länge kunden inte är vald. Det som inte anges prissätts som okänt. Det som angetts följer med prisindikationen och offerten, djurets uppgifter fylls i när djuret registreras, och policyns egna fält sparas på policyn. En produkt utan tariff får premien för en term angiven för hand. Postnumret skickas bara med prisanropet och sparas inte. Startdagen väljs i en kalender eller skrivs som `ÅÅÅÅ-MM-DD` (eller `ÅÅÅÅMMDD`). En dag före i dag godtas inte.
  2. **Kund:** sök med personnummer, eller med namn eller e-post, och välj. **Ny kund** registrerar kunden i samma steg, med postnumret från prissteget ifyllt. En begränsad, anonymiserad eller avslutad kund kan inte teckna.
  3. **Djur:** kundens levande djur av samma art att välja bland, eller **Registrera ett nytt djur** med kunden som ägare. Har kunden ett enda djur av arten med födelsedagen från prissteget är det valt. Har kunden inget djur av arten öppnas registreringen direkt. Den frågar inte igen efter art, födelsedag och ras (om rasen angavs), utan visar dem med en länk tillbaka till prissteget. Är djuret redan försäkrat på startdagen säger steget vilken policy och när en ny kan börja.
  4. **Hälsofrågor,** bara för en produkt med teckningsregler (ADR 0031). En fråga om diagnoser som besvaras med ja kräver diagnoskoderna. När alla är besvarade visar priset vad svaren skulle ge.
  5. **Information och godkännande:** vilka dokument kunden fått (villkor och förköpsinformation krävs, ADR 0032), kanal, tid och referens.
  6. **Betalning:** hur ofta kunden betalar, av produktens intervall. Autogiro läggs till efteråt på betalarkontot.
  7. **Sammanfattning** att läsa upp, med priset räknat för det riktiga djuret och kunden. Skiljer det sig från prisindikationen i första steget säger sammanfattningen det.
  8. **Resultat:** policyn, eller ansökan som godkänd, till manuell prövning med sista dag för svar, eller avslagen.

  **Fortsätt** stannar på det första steget där något saknas och säger vad. Kunden och djuret som följde med från djurets, kundens eller offertens sida hoppas över av **Fortsätt** och **Tillbaka**, så länge inget saknas i dem. De står som avklarade i steglistan och kan öppnas där för att byta. Inget sparas förrän kunden eller djuret registreras, eller försäkringen tecknas.

  **Skicka som offert** (rätten `offers:write`) finns i prissteget när en produkt med tariff har ett pris. Steget frågar efter namn, e-postadress, språk, hur personen bad om offerten och djurets namn. Har kunden redan valts går offerten till kunden. **Skicka offerten** gör offerten och PDF:en, och dokumentsystemet mejlar den (ADR 0047). Ingen kund och inget djur registreras. Kvittot visar offertens nummer och sista giltiga dag, eller att PDF:en inte kunde göras.

  **Teckna från offert:** knappen **Teckna** på offertens sida öppnar Ny försäkring med `?offer=`. Produkten, valen, startdagen och djurets art, ras och födelsedag är ifyllda, och kunden om offerten har en. Kundtjänst hittar eller registrerar kunden och djuret och går vidare som vanligt. Sammanfattningen säger om offertens pris gäller, eller vad som skiljer (en annan produktversion, andra val, ett annat djur eller en annan zon) så att tariffens pris gäller. API:t avgör när försäkringen tecknas.
- **Policyns sida** är byggd som skadans sida (se [Designsystemet](../teknik/designsystem.md#detaljsidan)):
  - **rubriken** "Policy för Bella", med id, status och Registrera skada
  - **en rad med fakta:** djuret och försäkringstagaren som länkar, marknad, sedan när och terminen, och offerten den tecknades från
  - **terminen som gäller**, med produkt, premie, självrisk och försäkringsbelopp, livförsäkringen när terminen har den (belopp, från och till, andel efter ålder och karens), och för den som har `limits:read` hur mycket som betalats ut detta försäkringsår, hur mycket som återstår och en stapel som visar det
  - **skadorna på policyn**, med status och ersättning, för den som har `claims:read`
  - förbehåll, terminer och versioner över tid
  - i högerkolumnen förslag att svara på, åtgärderna och historiken
- **Åtgärderna på policyns sida** är:
  - **Ändra valen** från i dag eller senare, med skäl. För en produkt med livförsäkring kan livet tas bort, sänkas, läggas till eller höjas. Terminen på policyns sida visar livet efter ändringarna, med höjningar som fortfarande kan ha karens.
  - **Säg upp** med det skäl lagen känner till. Skälet avgör från när, och vissa skäl kräver dag eller anteckning.
  - **Ångra uppsägningen,** bara när den är policyns senaste transaktion
  - **Förnya för hand,** för en policy som förnyelsekörningen listat för beslut

## Radering av personuppgifter

Avsnittet Radering av personuppgifter (rätten `parties:privacy`) är kön för att anonymisera parter (ADR 0028). Menyn räknar begäranden som väntar.

- **Begäran** görs från partens sida, med ett skäl utan personuppgifter, eller av körningen för gallring.
- **Godkänna** (rätten `parties:erase`) anonymiserar parten för alltid. Den som begärde kan aldrig godkänna, utan ser "Någon annan måste godkänna din begäran".
- **Avslå** (rätten `parties:privacy`) när uppgifterna måste sparas, till exempel för en pågående skada (GDPR artikel 17.3). En begäran från personen själv kräver då ett datum som uppgifterna är begränsade till (artikel 18).

## Offerter

Avsnittet Offerter (rätten `offers:read`) under Dagligt arbete listar offerterna till blivande kunder (ADR 0047, se [Offerter](offerter.md)).

- **Listan** börjar med de öppna. Flikarna visar antagna, utgångna, tillbakadragna och alla. Sök med en e-postadress för att se en persons offerter med alla statusar, eller med ett offertnummer (`ofr_…`) för att öppna offerten.
- **Offertens sida** har rubriken "Offert för Rex", med id och status. Raden med fakta visar mottagaren eller kunden, sista giltiga dag, hur offerten begärdes, när den gjordes och policyn eller ansökan den blev. Till vänster finns det som erbjöds (premie, betalningsintervall, period, försäkringsbelopp, självrisk, livbelopp, kampanjkod, djuret och zonen) och mejlet: meddelandets status, när kunden först öppnade PDF:en och **Öppna PDF:en** med en intern länk.
- **Åtgärderna** till höger visas bara för en öppen offert, efter rättigheterna:
  - **Teckna** öppnar Ny försäkring med offerten.
  - **Gör PDF:en** när offerten saknar en.
  - **Knyt till kund** söker kunden med personnummer och sparar hur kunden identifierades. Offerten knyts aldrig till en kund på e-postadressen.
  - **Dra tillbaka** med ett skäl.
- **Radera personuppgifter** (rätten `parties:erase`) är för den som inte blev kund och ber om radering. Den dataskyddsansvariga söker personens e-postadress på sidan Offerter och raderar varje offert med ett skäl. Namnet, e-postadressen och djurets namn tas bort och PDF:en raderas. En öppen offert dras först tillbaka. En antagen offert raderas med kunden.
- **Kundens sida** visar kundens offerter för den som har `offers:read`.

## Grupper

Partens sida visar kull- och hushållsgrupper där parten är försäkringstagare, och den som har rätten `policies:write` kan skapa en ny (ADR 0007). En kullgrupp pekar på kullen i djurregistret. Gruppens sida visar medlemmarna över tid och har två åtgärder:
- lägga till en policy från en dag. Gruppens försäkringstagare måste ha policyn, och en policy är med i en grupp i taget.
- avsluta ett medlemskap med skäl

## Djur

Avsnittet Djur (rätten `animals:read`) gäller djurregistret (ADR 0024, 0027):

- **Hitta ett djur** med chipnummer, registreringsnummer, pass, ägare (part-id) eller djur-id. Ett `ani_`-id i sökfältet i toppraden öppnar djuret direkt.
- **Registrera ett djur** (rätten `animals:write`): marknad, art, ras, kön, namn, födelsedatum, kastrerad, om kliniker får hitta det, chipnummer och ägare från en dag. Från partens sida är ägaren ifylld. Art, ras och kön väljs ur referensdatan på användarens språk.
- **Djurets sida** visar uppgifter, nummer, ägare över tid, policyer (för den som får läsa policyer), kullen det föddes i och historiken.
- **Rätta uppgifterna** med skäl, till exempel kastrerad, rättad ras eller dödsdatum. Art och marknad ändras aldrig.
- **Ägarbyte** till en annan part från en dag. Det nuvarande ägarskapet slutar den dagen, och en policy på djuret får ett förslag om överlåtelse. Ett dött djur byter inte ägare.
- **Lägg till ett nummer:** chipnummer, registreringsnummer eller pass.
- **Registrera en kull:** uppfödaren äger varje djur från födelsedagen, mor och far anges som djur-id, och varje djur får namn, kön, ras och chipnummer. Kullens sida länkar till djuren.

Partens sida visar också djuren parten äger i dag, med "Registrera djur".

## Körningar

Sidan Körningar (rätten `jobs:read`) visar Petvolds dagliga körningar, köerna och reläets döda poster. **Köer** har en rad per modul: hur många händelser som väntar på reläet, hur gammal den äldsta är och hur många som är döda. Med `webhooks:read` finns också en rad för webhooks till bolagets system. En kö vars äldsta händelse väntat mer än fem minuter är märkt *Efter*. Den som har `jobs:operate` kan köra en körning nu, pausa och återuppta den, och skicka en död post igen. Se [Körningar](korningar.md).

## Logga in

- **I drift** loggar man in med bolagets konto, via bolagets identitetstjänst (OIDC). Appen får en token som bara finns i minnet. En omladdning av sidan loggar in igen genom identitetstjänstens session.
- **Lokalt** väljer man en av dev-serverns tokens, till exempel `dev-handler` eller `dev-approver`.

**Menyerna följer rättigheterna.** Appen visar bara de delar som användaren har rätt till, enligt `GET /v1/me`. API:t prövar ändå varje anrop. Ett ärende utanför det användaren får se visas som "Finns inte", precis som i API:t.

## Arbeta i köerna

- **Flikarna** byter kö.
- **Listan** hämtar 50 åt gången. "Visa fler" hämtar nästa sida, och det görs också när man går till sista raden med tangentbordet.
- **Tangentbordet:**
  - piltangenterna flyttar mellan cellerna
  - Home och End går till radens början och slut
  - Ctrl+Home och Ctrl+End går till listans första och sista cell
  - Page Up och Page Down flyttar tio rader
  - Enter öppnar ärendet

## Registrera en skada

Den som har rätten `claims:register` kan registrera en skada, till exempel en som kunden skickat in på papper. Knappen "Registrera skada" finns i skadornas kö och på en policy. Från policyn är policyn redan ifylld.

1. **Policyn.** Ange policyns id och hämta den. Marknad, valuta och djur kommer från policyn och går inte att ändra i formuläret.
2. **Behandlingen.** Ange kanal (kund eller klinik), första och sista behandlingsdag och diagnoskod. Skadenumret ges av Petvold när skadan registreras.
3. **Fakturan.** En rad per post med beskrivning, kategori, belopp inklusive moms och, om fakturan anger det, momsen. Summan visas under raderna.
4. **Förhandsbedöm.** Skadan bedöms utan att sparas. Svaret visar förslaget, regler som kräver granskning eller inte är uppfyllda, och beräkningen steg för steg.
5. **Registrera skadan.** Knappen visar det fakturerade beloppet. Skadan bedöms igen och kan beslutas automatiskt direkt. Sedan öppnas ärendet.

**En livskada** (ADR 0043). När policyn har livförsäkring väljer man först vad skadan gäller: veterinärvård eller livförsäkring. För livförsäkring anges:
- dagen djuret dog
- diagnoskoden för orsaken
- om det var sjukdom eller olycksfall
- om djuret avlivades, och i så fall om veterinärens bedömning finns bifogad

Det finns ingen faktura. Skadans sida visar uppgifterna, och beräkningen visar livbeloppet, avdraget för djurets ålder och ersättningen. En livskada kan rättas: dagen, diagnosen och kanalen. Orsaken och avlivningen går inte att rätta. Är de fel avvisas skadan och registreras på nytt.

Appen säger vad som saknas innan något skickas. Ett skadenummer som redan används ger ett besked från API:t.

## Stänga en skada utan beslut

En skada som inte har beslutats kan stängas i kortet "Stäng utan beslut" (ADR 0036):

- **Återkallad av kunden** (rätten `claims:register`). Kunden vill inte längre få skadan prövad.
- **Avvisa** (rätten `claims:decide`), med skälet dubblett, registrerad av misstag eller inte en skada. Vid dubblett anges den andra skadans id.

Båda kräver en motivering. Ett stängt ärende visar avslutet i stället för beslutskortet, och märket i huvudet är helfyllt. Skadornas kö har flikarna Återkallade och Avvisade.

## Bilagor

Kortet "Bilagor" under detaljerna listar ärendets bilagor (ADR 0036):
- typ, mediatyp, storlek, vem och när
- kontrollsumman
- "Öppna": en fil i Petvolds arkiv öppnas med en länk som gäller i 15 minuter, och en fil i bolagets arkiv öppnas där. Arkivet avgör vem som får se filen.

En ersatt bilaga är överstruken och märkt "Ersatt". "Lägg till bilaga" öppnar formuläret med två val (ADR 0038):
- **Ladda upp till Petvolds arkiv** (förval): välj typ och fil, PDF, JPEG, PNG eller HEIC, högst 25 MB. Filen sparas i arkivet och blir en bilaga med adressen `urn:petvold:doc:{id}`. Kontrollsumma, storlek och mediatyp kommer från arkivet.
- **I bolagets arkiv:** adress, kontrollsumma, mediatyp och storlek anges för hand, som förut.

Båda valen kan ersätta en tidigare bilaga.

## Rätta en skada

Knappen "Rätta" i ärendets huvud öppnar samma formulär som för en ny skada, ifyllt med ärendet som det är nu (ADR 0036). Policyn går inte att ändra. Raderna behåller sina id:n, och en ny rad får ett id som ärendet inte har. Förhandsbedömningen visar vad den rättade skadan skulle ge. Ett skäl krävs.

Efter rättelsen visar huvudet "Revision 2". Historiken visar rättelsen med de ändrade uppgifterna och skälet, och vid ett beslut står revisionen det fattades på. Var det senaste beslutet en persons öppnas ärendet igen: läget blir "Väntar på beslut", en rad säger varför, och beslutskortet kommer tillbaka. Knappen visas inte för ett stängt ärende eller när ett förslag väntar på attest.

## Komplettering

Den som har rätten `claims:request-information` kan begära underlag som saknas (ADR 0036). Knappen "Begär komplettering" öppnar formuläret:

1. **Till:** kunden eller kliniken.
2. **Saknas:** specificerad faktura, journal, remiss eller annat. Minst en.
3. **Vad som saknas,** med egna ord.
4. **Svar senast** är valfritt. Lämnas det tomt gäller produktens skaderegler, normalt 30 dagar med påminnelse efter 14.

Ärendet får läget "Väntar på komplettering", och kortet för kompletteringen hamnar först i högerspalten. Beslutskortet visas inte förrän begäran är stängd. Kortet visar mottagaren, vad som saknas, svarsdatumet och påminnelsen. Där finns två knappar:
- **"Underlaget har kommit in"** (rätten `claims:register`). Ärendet går tillbaka till kön.
- **"Återkalla begäran"**, med en anteckning om varför.

Ett meddelandes sida har kortet "PDF från Petvold" (ADR 0038). Den som har `notices:deliver` kan göra ett skadebesked eller försäkringsbrev till en PDF med Petvolds mall, och de PDF:er som gjorts öppnas med en länk som gäller i 15 minuter. Sidan visar också vem som gör dokumentet. När det är Petvold frågar rapporten om utskick bara efter kanal och tid. Under Inställningar → Kundbrev väljer den som har `notices:configure` om Petvold eller bolagets dokumentsystem gör dokumenten för marknaden.

Historiken visar meddelandena till kunden om ärendet, med typ och läge, och "Öppna" går till meddelandet. Det gäller skadebeskedet och meddelandena om komplettering. Under Inställningar kan meddelandet om utgång stängas av.

Går svarsdatumet ut utan svar står det i kortet att underlaget inte kom in. Kön visar då märket "Underlag saknas". Ett sent svar kan registreras ändå.

**Fristen i FAL 7 kap. 1 §:**
- Raden under rubriken visar när underlaget blev komplett, och för ett obeslutat ärende hur många av de 30 dagarna som är kvar.
- Efter 30 dagar blir märket helfyllt.
- Kön har kolumnen "Underlaget komplett", som går att sortera bland de ärenden som är hämtade.
- Ett beslut som fattats mer än 30 dagar efter att underlaget var komplett märks i historiken.

## Skadeärendet

- **Huvudet** har en brödsmula tillbaka till kön, skadenumret som rubrik och ärendets id. Klickar man på id:t kopieras det. Status är ett helfyllt märke när ärendet är beslutat och ett streckat när det väntar på någon.
- **En rad under rubriken** visar djuret, kunden, policyn (en länk) och hur och när skadan kom in. Djurets och kundens namn visas bara för den som får läsa djur och parter.
- **Två spalter.** Till vänster ligger underlaget: beräkningen, bedömningen regel för regel och detaljerna. Till höger ligger beslutet och historiken. Högerspalten följer med när man rullar. På smala skärmar hamnar den under underlaget.
- **Beräkningen** visas steg för steg, en rad per steg: det fakturerade beloppet, varje avdrag och ersättningen. Varje rad har en stapel som visar hur stor del av det fakturerade beloppet steget är. Avdragen är skrafferade och har en rad om regeln, till exempel "25 % av det som är kvar efter den fasta självrisken". Avdrag som är noll visas inte. Under stegen står hur mycket som är kvar av försäkringsbeloppet och vad kunden betalar.
- **Historiken** är svart och visar nyast först:
  - när skadan kom in
  - varje beslut, med "Varför?" som öppnar förklaringen
  - förslag som väntar på attest eller har skickats tillbaka
  - begäranden om prövning

  Det som väntar på någon har ett streckat märke. Varje rad visar också händelsens namn, till exempel `claim.decided`, så att handläggare och utvecklare ser samma sak.

## Besluta och attestera

Ärendet visar de åtgärder som användaren har rätt till just nu.

1. **Besluta.** Beslutskortet har en kraftigare ram än resten.
   - **Därför behövs en handläggare.** Kortet börjar med skälen till att ärendet inte reglerades automatiskt: vilken regel som kräver granskning eller inte är uppfylld, med regelns egen text, och om ersättningen är över produktens gräns för automatisk reglering.
   - **Två valkort,** Godkänn utbetalning och Avslå, med en rad om vad som händer. Förslaget från bedömningen är förvalt och märkt.
   - **Knappen säger vad som händer:** "Godkänn utbetalning · 12 165 kr" eller "Avslå ersättningen".
   - **Ett avslag kräver alltid en motivering.** Om man väljer det andra utfallet än förslaget kräver appen också en skälkod. Båda sparas med beslutet (ADR 0018).
2. **Över gränsen.** Om ersättningen är högre än användarens gräns blir beslutet ett förslag som väntar på attest (ADR 0019). Appen säger det direkt.
3. **Attestera.** Den som har rätt att attestera ser förslaget, vem som gjorde det och deras gräns, och kan attestera eller skicka tillbaka med en motivering. Den som gjorde förslaget ser att någon annan måste attestera det.
4. **Underlaget ändrades.** Varje beslut skickar bedömningens `inputHash`. Om ärendet har ändrats sedan det öppnades, till exempel för att en annan skada förbrukat försäkringsbeloppet, svarar API:t `409`. Appen säger det och erbjuder att ladda om.
5. **Förklaringen.** "Varför?" på ett beslut visar huvudskälet, eventuell avvikelse från förslaget och beräkningen steg för steg, på användarens språk.
6. **Omräkningen.** I förklaringen räknar **Räkna om från underlaget** om beslutet från det sparade underlaget med dagens motor (ADR 0018). Svaret är *samma resultat*, vilka värden som skiljer sig med sparat och omräknat värde, eller att motorn inte längre har beräkningsmodellen. Inget sparas och inget bokförs. Det visar en revisor eller kunden att beslutet går att göra om.

Varje åtgärd skickas med en idempotensnyckel. Om nätverket svajar och man försöker igen blir det inte två beslut.

## Policyer, ansökningar, ägarbyten och dödsfall

- **Sökningen** känner igen vad man skriver: `pol_…` öppnar policyn, `ani_…` och `pty_…` listar djurets eller försäkringstagarens policyer.
  - Ett personnummer söks med `POST /v1/parties/searches`, så att numret aldrig hamnar i en adress eller logg.
  - Ett chipnummer på 15 siffror söks i djurregistret.
- **Policyn** visar det som gäller i dag överst. Under det finns:
  - termerna med försäkringsbelopp, självrisk och premie
  - förbehållen och var de kom ifrån
  - versionerna över tid, med när varje version blev känd och när den ersattes
  - historiken över alla ändringar
  - **Policyn en viss dag:** det skademotorn ser en dag, så som det var känt vid en tidpunkt (ADR 0006). Det är versionen och dess status, produktversionen, försäkringsåret, den första dagen som karenstiden räknas från, försäkringsbeloppet, självrisken, karenstiden och förbehållen. Lämnas "känt vid" tomt visas det som är känt nu. Med en tidpunkt före en retroaktiv ändring syns det som skademotorn såg innan ändringen.
- **En ansökan i kön** visar djuret som det var när ansökan kom in, svaren och varje kontroll i reglerna med regelversion. Den som prövar godkänner eller avslår, alltid med en motivering:
  - Ett godkännande tecknar policyn med de förbehåll som reglerna föreslår.
  - Ett avslag kräver en skälkod, och den sökande får ett meddelande med skälen (ADR 0032).
  - Har startdagen passerat anges en ny.
- **Ett förslag** öppnas från policyn. En överlåtelse godkänns med var den nya ägaren godkände villkoren, till exempel per telefon. Ett avböjande kräver ett skäl.

## Kundbrev och webhooks

- **Kundbrev** börjar på fliken "Behöver en person", alltså samma kö som `GET /v1/notices?attention=true`.
  - Varje rad visar varför meddelandet hamnade där: misslyckat, försenat eller text saknas.
  - Meddelandet visar innehållet som fält, lagrummen och varje utskick med kanal, tid och dokument-id.
  - Den som har `notices:deliver`, till exempel dokumentsystemet eller en person som har skickat ett brev för hand, kan rapportera utskicket.
- **Webhooks:**
  - Listan visar prenumerationerna. En prenumeration som misslyckas markeras innan den stängs av automatiskt.
  - Fliken "Kom inte fram" listar döda händelser för alla prenumerationer.
  - En ny prenumeration visar hemligheten en enda gång, med en knapp för att kopiera den. Detsamma gäller en ny hemlighet.
  - Från prenumerationen kan man skicka döda händelser igen, en i taget eller alla, och stänga av eller sätta på den.

## Inställningar

Varje inställning är versionerad (ADR 0020, 0028, 0032). En ändring blir en ny version, bygger på den som gäller och kräver ett skäl. Hann någon annan ändra först, svarar API:t `409` och appen erbjuder att ladda om. Historiken visar varje version med vem, när och varför.

- **Roller och gränser:** tabellen visar varje roll, vad den är bunden till, gränserna för att besluta och attestera, och rättigheterna. En gräns ändras per roll, sort och valuta i kronor eller euro, och ett tomt belopp tar bort gränsen för valutan. Ändringen föreslås och gäller först när en annan administratör har godkänt den. Förslaget som väntar visas med skälet och rollerna det ändrar, och kan godkännas, avslås eller dras tillbaka. Versionerna visar vem som godkände. Rättigheter ändras med API:t (`POST /v1/settings/roles/changes`) eller `npm run roles:sync`.
- **Gallring:** år efter den senaste relationen per marknad. En marknad som inte finns med gallras aldrig automatiskt.
- **Kundbrev:** per marknad:
  - dagar för "snarast"
  - de typer som lagen inte kräver och som stängs av
  - avsändare och text om prövning på svenska och engelska

  Utan text om prövning blir ett avslag ofullständigt (ADR 0032).

## Betalningar

**Betalningar** i menyn har sju flikar (ADR 0040, steg 8). Flikarna följer behörigheten: inbetalningar, kreditförslag och återkrav kräver `billing:read`, och utbetalningar, kliniker och bankfiler kräver `payments:read`. En rad öppnas till höger med uppgifterna och åtgärden. Efter åtgärden försvinner raden ur kön, och ett besked visar hur det gick.

| Flik | Visar | Åtgärd |
| --- | --- | --- |
| Okopplade inbetalningar | Inbetalningar utan användbar referens, äldst först: bokföringsdag, belopp, referens och marknad | **Koppla** till ett betalarkonto (`bac_…`) eller en faktura (`inv_…`), med en valfri motivering. Kontot betalar den äldsta förfallna fakturan först, och en faktura betalar den fakturan först ([Inbetalning](../processer/inbetalning.md), `BET-08`). |
| Spärrade utbetalningar | Utbetalningar som väntar för att betaluppgifterna är nya: sedan när, belopp, mottagare och vad de avser | **Släpp** efter att uppgifterna kontrollerats med mottagaren på ett nummer ur registret, med en valfri anteckning. Den som gav uppgifterna får inte släppa, och API:t säger nej då (`UTB-07`). |
| Väntar på betaluppgifter | Utbetalningar till en mottagare som inte gett något konto | **Öppna mottagaren** och ge uppgifterna där. För en klinik ges de direkt i kortet. Utbetalningen skickas när uppgifterna finns (`UTB-06`). |
| Kreditförslag | Kreditnotor och avskrivningar över förslagsställarens gräns | **Attestera** eller **skicka tillbaka** med ett skäl. Den som föreslog ser förslaget men inte knapparna (`KRED-08`). Räcker inte den egna gränsen säger API:t nej. |

| Bankfiler | Bankens filer som lästs in: när, av vem, nya inbetalningar och sådana som redan lästs in. Utbetalningsfilerna med dag, antal och summa. | Med `payments:import`: **läs in** bankens `camt.054`. Nya inbetalningar utan användbar referens hamnar under Okopplade inbetalningar (`BET-11`). Med `payments:export`: **gör en utbetalningsfil** (`pain.001`) för marknad och valuta, och **hämta** den (`UTB-11`). |
| Återkrav | Sänkta ersättningar som föreslås för återkrav: när, skada, belopp och kund | Med `billing:credit`: **besluta** att kräva tillbaka, avräkna mot tillgodohavandet (bara om kunden har ett betalarkonto) eller skriva av, med en valfri motivering (`UTB-12`) |
| Kliniker | Avtal om direktreglering: klinik, marknad, från, till och om det gäller i dag | Med `payments:agreements`: **gör ett avtal** (klinik, marknad, första dag och eventuellt sista dag, som inte ingår), och **avsluta** ett avtal från en dag med ett skäl. Ett valt avtal visar också klinikens betaluppgifter (`UTB-03`). |

### Betaluppgifter

**Partens sida** visar betaluppgifterna för den som har `payments:read`, med de nyaste först. Den uppgift som används är märkt, och numret visas bara med de fyra sista siffrorna (`UTB-05`). Under dem visas utbetalningarna till parten med status. Med `payments:payee-write` går det att **ge nya uppgifter**:
- **Svenskt bankkonto:** clearingnummer med 4 eller 5 siffror och kontonummer med 6 till 12. Mellanslag och bindestreck tas bort.
- **IBAN**, kontrollerat efter ISO 13616, och eventuellt BIC.

Nya uppgifter ersätter de gamla. Om marknaden spärrar nya uppgifter väntar nästa utbetalning tills någon annan släpper den under **Betalningar** (`UTB-07`). Klinikens betaluppgifter ges på samma sätt från avtalet.

**Exempel:** Sara ringer och ger sitt konto, 8327-9 123 456 789. Kundservice skriver in det. Raden visar kontot med bara de fyra sista siffrorna, märkt som det som används.

### Medgivanden för Autogiro

**Partens sida** visar medgivandena för en part i SE för den som har `payments:read` (ADR 0042). Kolumnerna är betalarnumret i grupper om fyra, kontot med de fyra sista siffrorna, status och när och hur det signerades. En makulering som gäller senare visas med sin dag.

Med `payments:mandates` går det att:
- **Registrera ett medgivande**, till exempel ett på papper. Välj partens betalarkonto, ange clearing- och kontonummer, hur det kom in och när kunden signerade. Det inskannade medgivandet laddas först upp bland partens dokument, och dess id anges. Medgivandet väntar sedan på Bankgirot.
- **Makulera** ett medgivande med ett skäl. Kundens begäran, upprepat utan täckning och avslutat konto gäller i dag. Bolagets eget skäl kräver en anteckning och gäller tidigast om 30 dagar.

En part utan betalarkonto i SE kan inte få ett medgivande än. Kontot skapas med den första premieplanen.

**Exempel:** Anna skickar in ett medgivande på papper. Ekonomiavdelningen registrerar det på hennes betalarkonto. Raden visar betalarnumret `0000 0000 0000 0018` och "Väntar på Bankgirot".

### Betalarens konto

**Partens sida** visar partens betalarkonton, ett per marknad och valuta, med det som är kvar att betala och tillgodohavandet. Kortet kräver `billing:read`. En rad öppnar kontot (`/payer-accounts/bac_…`):

- **Överst** står att betala och tillgodo, och hur betalaren betalar, med faktura eller autogiro.
- **Fakturorna** visas med den senaste först: nummer, förfallodag, summa, att betala och status. Har körningen för obetald premie gjort något visas det, till exempel *Påmind* eller *Uppsägning skickad*.
- **En vald faktura** visar referensen (OCR eller RF), vad som är krediterat och betalt, och policyerna på den. Med `billing:credit` går det att ta ner den:
  - med en **kreditnota**, högst det som tidigare kreditnotor lämnat, också på en betald faktura (`KRED-06`)
  - med en **avskrivning**, högst det obetalda (`KRED-07`)

  Inom den egna gränsen görs den direkt. Över gränsen blir den ett förslag under **Betalningar** (`KRED-08`).
- **Återbetalningar** visas med datum, belopp och varför.
- **Hur betalaren betalar** (ADR 0042) kan bytas med `billing:write` och ett skäl. Bytet gäller från nästa faktura.
  - **Betala med autogiro** går när kontot har ett aktivt medgivande, i SE med SEK. Annars står det varför.
  - **Betala med faktura** går alltid.
- **En faktura med autogiro** visar dragningen: beställd, skickad till Bankgirot, dragen, misslyckad med Bankgirots kod, makulerad eller att Bankgirot försöker igen, med betalningsdagen. Det kräver `payments:read`.
- **Betala tillbaka tillgodohavandet** finns med `billing:write` när kontot har ett tillgodohavande. Det gäller hela tillgodohavandet eller en del (`KRED-12`), och `payments` betalar ut det till betalaren.

**Exempel:** Erik ringer om sin faktura på 3 600 kr. Ekonomi öppnar honom, öppnar kontot och väljer fakturan. En kreditnota på 10 kr med skälet "Goodwill efter klagomål" görs direkt. En avskrivning på 2 000 kr är över kontoristens gräns på 1 000 kr och hamnar under **Betalningar** för ekonomichefen.

**Exempel:** en inbetalning på 731 kr kommer in utan OCR. Ekonomi ser i bankens meddelande att den gäller Bellas försäkring, kopplar den till Annas betalarkonto med motiveringen "Betalaren angav policyn i meddelandet", och raden försvinner ur kön.

## Bokföring

**Bokföring** i menyn är för redovisningen (`accountant`, ADR 0040, steg 8). Den har fyra flikar. Marknad och period väljs överst, och förvalet är innevarande månad.

| Flik | Visar | Åtgärd |
| --- | --- | --- |
| Dagsavslut | Stängda dagar, den senaste först: antal verifikationer, debet och kredit per valuta, och en markering när kontoplanen saknar konton för dagen eller när debet och kredit inte går ihop | **Hämta filen (CSV)** för en vald dag. Filen görs om från dagen och ger samma kontrollsumma (`BOK-10`). |
| Saldon | Debet, kredit och saldo per konto och valuta för perioden | – |
| Verifikationer | Nummer, bokföringsdag, text och belopp. En vald verifikation visar raderna och händelsen den kom från. | – |
| Kontoplan | Petvolds konton med ert nummer och namn för den valda marknaden, och versionerna | Med `accounting:configure`: ändra nummer och namn och **spara en ny version** med ett skäl. Ett tomt nummer tar bort kontot ur planen. En stängd dag behåller sin version. |

**Exempel:** redovisningen öppnar Dagsavslut, väljer gårdagen och hämtar `petvold-verifications-SE-2026-11-23.csv` till ekonomisystemet. Dagen är markerad för att kontoplanen saknar konton. De läggs in under Kontoplan, med skälet "Vår kontoplan från 1 december". Dagar som stängs efter det får kontonumren.

## Dokumentation

**Dokumentation** i menyn visar dokumentationen för användarna, för alla som är inloggade. Den har två delar:

- **Processer och regler** ([docs/processer](../processer/README.md)): affärsprocesserna steg för steg, med reglerna i tabeller med id, källa och inställning.
- **Funktioner** (`docs/funktion`): hur funktionerna används och ställs in.

Sidorna är filerna i `docs/` och byggs in i back office. Det finns ingen egen kopia att hålla i takt, och en ändring i dokumentationen syns efter nästa bygge. Arkitekturbesluten (ADR), den tekniska dokumentationen, API:ts kontrakt och byggloggen är för utvecklare. De finns på GitHub och på dokumentationssajten, inte här. En länk från en process till ett beslut visas som text.

**Sökningen** hittar avsnitt där alla orden finns. Ett ord i sidans rubrik väger mest, sedan avsnittets rubrik och en rad som börjar med ordet. Därför kommer raden som definierar en regel före en rad som hänvisar till den. Sökningen ligger i adressen (`/docs?q=OBET-05`), så en sökning går att länka till, och en träff leder till avsnittet (`/docs/processer/obetald-premie#regler`).

**Exempel:** sök på `tillgodohavande`. Först kommer processen *Kreditering och tillgodohavanden*, sedan avsnitten i *Premier och betalningar*.

Dokumentationen är på svenska oavsett språket i gränssnittet.

**Flödesdiagrammen** ritas som bilder, i designsystemets svart och vitt, som på GitHub och på dokumentationssajten (`npm run site`). De skrivs som ett ` ```mermaid `-block i sidan, och ett diagram som inte går att rita visas som kod. Allt ritas i webbläsaren, och inget skickas till någon annan tjänst.

## Arter och raser

**Arter och raser** i menyn visar arterna, raserna och könen (ADR 0022), en flik för varje.
- **Listan** visar koden, namnet på svenska och engelska, rasens art och om koden erbjuds för ny data.
- **En vald kod** visar namnen på alla språk och historiken. Med `catalog:write` sparas en ändring som en ny revision med skäl. Koden själv ändras aldrig, och data som redan sparats behåller den. En kod som inte längre ska erbjudas stängs av, men går fortfarande att läsa.
- **En ny kod** föreslås från det engelska namnet, till exempel *Labrador Retriever* för hund som `dog-labrador-retriever`. En ny ras kräver sin art.

[Referensdata](referensdata.md) beskriver koderna och API:t.

## Produkter och regler

Produkter och regeluppsättningar har samma livscykel (ADR 0021, 0023): utkast, granskning och publicering. En produkts försäljning kan sedan avslutas, och en regelversion kan avvecklas.

1. **Nytt utkast.** "Nytt utkast från den här" kopierar innehållet från vald version. För en produkt föreslås nästa versionsnamn, till exempel `2026.2`. Regelversioner numreras av API:t.
   - **En ny produkt** börjar med **Ny produkt** i listan, med `catalog:write`. Ange produktkoden, till exempel `SE-KATT-BAS`: versaler, siffror och bindestreck. En kod som redan finns nekas. Produktens sida säger att den inte har några versioner än, och **Skriv den första versionen** öppnar ett tomt formulär med årets första versionsnamn och dagens datum. Ingenting sparas förrän utkastet sparas, och produkten syns i listan först då. I API:t är det samma anrop som för ett nytt utkast, `POST /v1/products/{product}/versions` med en ny kod.
   - **En ny regelserie** går ännu inte att börja i back office. Skapa den första versionen med `POST /v1/rule-sets/{series}/versions`.
2. **Ändra.** Formuläret används för produkter och skaderegler, men det går också att växla till JSON.
   - **En produkt:** marknad och valuta, namn per språk, arter, serierna för skaderegler, tariff, prisvillkor och teckningsregler, försäkringsbeloppen, självriskerna och inställningarna för policyer. En självrisk har kod, namn, fast belopp och hur ofta det tas ut, periodens längd, rörlig procent och högre procent efter ålder. Tomma inställningar får förvalet, som visas i grått. Produktens dokument redigeras i JSON.
     - **Livförsäkring** (ADR 0043) slås på med en ruta. Då anges livbeloppen, den högsta åldern för att lägga till livet, åldern då skyddet upphör, andra åldrar per ras, karensen vid sjukdom och andelen som betalas efter ålder, till exempel `0: 100; 6: 75; 8: 50`. Tariffen behöver livpriser för varje art innan produkten kan granskas.
   - **Skaderegler:** marknad, gränsen för automatiskt beslut, om moms ersätts, kategorier som aldrig ersätts, diagnosgrupper (en per rad, `kod = grupp`), och dagarna för komplettering.
   - **En tariff:** marknad och valuta, grundpremier per art och försäkringsbelopp, faktorer för ålder, rasgrupp, självrisk och zon, lägsta premie, avrundning och livpriser (art; från ålder; procent av livbeloppet per år, till exempel `dog; 0; 3`). Belopp i kronor och faktorer som decimaltal, till exempel 1,15. Tabellerna skrivs en rad per post, till exempel `dog; 60000; 3000` eller `411 = centre`.
   - **Prisvillkor:** grupprabatter, kampanjkoder och den största rabatten sammanlagt, i procent.
   - **Teckningsregler:** marknad, åldersgränser och raser en per rad, hälsofrågorna med text per språk, och vad ett ja leder till: förbehåll, en person eller avslag, med skälkod. Ett förbehåll har beskrivning och undantagna diagnoser.
   - **Kontrollerna:** formuläret säger vad som är fel innan något skickas. Det som formuläret inte visar finns kvar när utkastet sparas. API:t kontrollerar innehållet mot kontraktet och produktens regler, och appen visar varje fält som är fel.
   - **En vald version** visar en sammanfattning, och innehållet som JSON går att fälla ut.
3. **Skicka till granskning.** Innehållet låses med en kontrollsumma.
4. **Publicera eller skicka tillbaka.** Den som skickade in kan inte publicera (fyra ögon), och appen säger det. Att skicka tillbaka kräver ett skäl.
5. **Avsluta.** En produkts försäljning avslutas från en dag, med skäl. Två versioner av en produkt kan inte säljas samma dag, så den gamla avslutas innan den nya publiceras. En regelversion avvecklas med skäl.

**Pröva en version mot sparade beslut** (`rules:simulate`, ADR 0018). Under versionerna av en serie med skaderegler går det att välja en version, ofta utkastet, och en period, förvalt de senaste 90 dagarna. Varje skadas senaste beslut under perioden bedöms igen med versionen, från det sparade underlaget. Resultatet visar:
- hur många beslut som prövades och hur många som skulle ändras
- hur många som skulle gå från automatiskt beslut till en person, och tvärtom
- ersättningarna per valuta före och efter
- de beslut som ändras, med länk till skadan, sparat och nytt utfall, och vad som ändras

Inget sparas. Varje beslut prövas för sig, så följder mellan skador, som självriskperioder, prövas inte.

**Pröva en version mot sparade priser.** För en tariff eller prisvillkor heter kortet i stället så. Priserna för termer och ändringar som börjar under perioden räknas om med versionen. Resultatet visar hur många priser som prövades, hur många som skulle ändras och hur många versionen inte kan prissätta. Det visar också årspremierna per valuta före och efter. Varje pris som ändras visas med länk till försäkringen, sparat pris med sin version, nytt pris och ändringen per år. Ett manuellt pris märks, eftersom premien som debiteras står kvar. Teckningsregler kan inte prövas, så där visas inget kort.

**Exempel:** ett utkast av Hund Extras tariff höjer varje zonfaktor med 0,1. Prövningen mot december visar att 4 av 4 priser ändras, och att årspremierna går från 25 444 kr till 27 659 kr.

**Exempel:** ett utkast höjer gränsen för automatiskt beslut från 10 000 kr till 15 000 kr. Prövningen visar att 12 beslut skulle gå från en person till automatiskt, och att ingen ersättning ändras.

## Språk

Svenska och engelska. Appen börjar på webbläsarens språk, svenska om det inte är engelska. Valet gäller tills fliken stängs.
- Belopp och datum skrivs på språkets sätt.
- Skälen i en bedömning kommer från API:t på samma språk.

## Personuppgifter

- Inget sparas i webbläsaren utom språket under sessionen.
- Personnummer visas maskade, som API:t ger dem.
- Utloggning rensar allt.
