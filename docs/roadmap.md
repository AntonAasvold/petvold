# Roadmap

Mål: kunna teckna en hundförsäkring och reglera en skada från början till slut, i en marknad, med alla delar i Petvold. Sedan katt, häst och en EUR-marknad.

Varje öppen punkt `- [ ]` är ett uppdrag som kan tas i en egen PR. En punkt som börjar med ADR görs först, och punkterna under den väntar på att ADR:en beslutas. Idéer som inte är beslutade står i [funktionslistan](funktionslista.md).

## Nu

**M0 – Grund**
- [x] Skademotorn med kontrakt, tester och Postgres-schema
- [x] Arbetssätt, roadmap, ADR och CI
- [x] Gemensam kärna i kod: `Money`, `Market`, `DateRange` (`modules/common`)
- [x] Gemensamma kontraktsdelar: `Money`, `Ref`, problem+json, sidindelning
- [x] Lokal miljö med Postgres (docker compose), dbmate och databastester i CI

**M1 – Skademotorn på riktig lagring**
- [x] `ClaimsStore` mot Postgres (klarar den gemensamma sviten)
- [x] Outbox i samma transaktion som ärendet och beslutet, med relä
- [x] Dev-servern på Postgres
- [x] Gemensam testsvit för `ClaimsStore` (lager 4) och databastester (lager 6)
- [x] Beviskedja per beslut (ADR 0018): underlag och motorns version sparas med beslutet
- [x] Motivering krävs när beslutet avviker från förslaget
- [x] Omräkning av sparade beslut, och scenarier som data (lager 3) som räknas om i CI
- [x] Förklaring per beslut och begäran om mänsklig prövning
- [x] Integrationstester mot Postgres
- [x] Behörighet (ADR 0016): rättigheter i kontraktet, omfång per marknad och klinik
- [x] Beslutsförslag, beslut och attest som kedja, med beloppsgränser och fyraögonsprincip (ADR 0019). Ett beslut som höjer ersättningen ger en utbetalningsorder (händelse). Själva betalningen kommer med betalningsmodulen i M5.
- [x] Reserv: bokas i ledgern när ärendet går till handläggare och löses upp när beslutet bokas.
- [x] Gränser och roller som konfiguration per installation, ändringsbara via API med historik (ADR 0020)
- [x] Fyra ögon för ändringar av rollinställningen

## Nästa

**M2 – Produkt och djur**
- [x] Beslutsmotorn `decisioning` (ADR 0018, 0021): regelserier och versioner i databasen, publicering med fyra ögon, kontrollsumma i beviskedjan. Skademotorn läser regler från modulen.
- [x] Simulering av regelutkast mot sparade underlag
- [x] Referensdata i `catalog` (ADR 0022): arter, raser och kön med översättningar och historik
- [x] Produkter och produktversioner i `catalog` (ADR 0023): säljperiod, villkorsalternativ, regelserie och publicering med fyra ögon. Skademotorn hittar regelserien via produktversionen.
- [ ] `assess` och `calculate` flyttas till `decisioning-core`
- [x] Djurregister (ADR 0024): djur, id-nummer och ägarskap med giltighetstid
- [x] Uppslagning av djur för kliniker, styrd per djur (ADR 0025)
- [x] Kullar i djurregistret (ADR 0027)
- [x] Parter (ADR 0026): personer och organisationer, personnummer som aldrig visas, och historik. Roller ägs av modulen som har relationen.
- [x] Djurregistret kontrollerar att ägaren finns som part, i djurets marknad
- [x] ADR om gallring och anonymisering av personuppgifter (ADR 0028)
- [x] Anonymisering med fyra ögon, begäran om radering och begränsning (ADR 0028)
- [x] Gallring enligt ADR 0028: lagringstider per marknad, relationer från djurregistret, gallringskörning och omkörning efter återställning

**M3 – Policy**
- [x] ADR om policyns livscykel: tecknande, ändring, förnyelse, avslut och överlåtelse, med legala ramar per marknad (ADR 0029)
- [x] Tecknande med term, bitemporala versioner och transaktion. Skademotorn läser policyer från modulen.
- [x] Ändring av val under termen, med premiejustering för resten av termen
- [x] Förnyelse:
  - [x] förnyelsekörning före förfallodagen, med framförhållning och termlängd per produkt
  - [x] ny term med den produktversion som säljs, och lista för beslut när det inte går
  - [x] nytt pris med tariffen och djurets nya ålder (ADR 0030), och besked till kunden om det som ändrats. Ingen ny prövning: åldersgränser och hälsofrågor gäller bara nya försäkringar (ADR 0031).
  - [x] händelse `policy.renewed`, som kanalen använder för att meddela kunden
- [x] Avslut:
  - [x] kundens uppsägning, med bindningstiden ut eller direkt med premie tillbaka (produktinställning)
  - [x] ånger inom ångerfristen
  - [x] bolagets uppsägning, och vid utebliven betalning
  - [x] djuret dött eller sålt
  - [x] avslutsdatum bakåt i tiden (bitemporalt)
  - [x] reversering av avslut
  - [x] händelse `policy.cancelled`
  - [x] avslut som alltid är tillåtna oavsett produkt: ånger och när försäkringsbehovet faller bort
- [x] Överlåtelse vid försäljning och förslag till avslut vid dödsfall, från djurregistrets händelser
- [x] Omprövning av skador när en policyversion ersätts
- [x] Policyer och skador rapporterar partens relationer till gallringen (ADR 0028)
- [x] PolicyGroup: kull och hushåll, med medlemskap över tid och utträde vid försäljning (ADR 0007)
- [x] Teckna en hel kull i ett anrop, med en policy per djur och en kullgrupp
- [x] Ändring i fel ordning (en ändring registreras bakåt i tiden efter en senare ändring, ADR 0006)
- [x] Självriskperiod och försäkringsbelopp över termgränsen (ADR 0044):
  - [x] T1: perioden bara med oavbrutet skydd, samma policy och försäkringstagare
  - [x] T2: en behandling över förnyelsen hör till året den började
  - [x] T3: höjd fast självrisk inom en öppen period, en inställning per produkt

**Före första kund** (från [granskningen 2026-11-15](granskning/2026-11-15-arkitektur-och-funktion.md))
- [x] Kompositionsrot för drift: `server.ts` utan exempeldata, med relä för händelser (A1, A5)
- [x] Inloggning med JWT och OIDC mot försäkringsbolagets identitetstjänst (A2)
- [x] "I dag" i marknadens tidszon (A3)
- [x] Markörbaserad sidindelning på alla listor, enligt ADR 0002 (A4)
- [x] Listor för ett gränssnitt: ärenden med arbetsköer, produkter och regelserier
- [x] Inför ett gränssnitt: `GET /v1/me`, CORS, rikare exempeldata och `AGENTS.md`
- [x] Godkännande av villkoren sparas vid tecknande (F3), ADR 0031
- [x] ADR om dokument och meddelanden till kunden: förköpsinformation, villkor, försäkringsbrev, besked om förnyelse och uppsägning (F2), ADR 0032
- [x] Produktens dokument med kontrollsumma, och godkännandet anger vilka som visades (ADR 0032)
- [x] Meddelandemodulen `communications`: kundmeddelanden från policyhändelserna, rapporter om utskick och kö (ADR 0032)
- [x] Meddelanden, del 3: erbjudande om överlåtelse, bolagets texter per marknad (prövning av beslut, avsändare, sista dag för "snarast") och typer som kan stängas av (ADR 0032)
- [x] Konventioner för API-kontraktet, kontrollerade i CI (ADR 0034)
- [x] Rätta adresserna enligt konventionerna (ADR 0034)
- [x] Gå igenom dokumentationen: inaktuella texter, arkitekturen för alla moduler, arkiv för `status.md` och kontroll av länkar
- [x] ADR om leverans av händelser till bolagets system: webhooks med prenumerationer, signatur, CloudEvents och AsyncAPI (ADR 0008, granskningen C1), ADR 0033
- [x] Webhooks, steg 1: modulen `webhooks`, prenumerationer, kö och arbetare, med händelser om policyer, ansökningar och förslag (ADR 0033)
- [x] Webhooks, steg 2: skador, djur, meddelanden och AsyncAPI-kontraktet (ADR 0033)
- [x] Webhooks, steg 3: död post, skicka igen och avstängning (ADR 0033)
- [x] ADR om ett gränssnitt för handläggare och back office, ADR 0035
- [x] Back office, steg 1: grunden, `<pv-data-grid>` och skadornas köer
- [x] Back office, steg 2: beslut, attest och prövning
- [x] Back office, steg 3: policyer och ansökningar
- [x] Back office, steg 4: meddelanden och webhooks
- [x] Back office, steg 5a: inställningar för roller och gränser, gallring och meddelanden
- [x] Back office, steg 5b: produkter och regler med fyra ögon
- [x] Designsystemet Petvold: tokens, tema för Web Awesome, typsnitt och riktlinjer
- [x] Back office enligt designsystemet, PR 1: toppraden och menyn med räknare
- [x] Back office enligt designsystemet, PR 2: skadeärendet med beslut i en egen spalt, och `routing` i bedömningen
- [x] Back office enligt designsystemet, PR 3: `<pv-waterfall>` och `<pv-event-log>`
- [x] Systemdokumentation i back office: affärsprocesser och affärsregler med id och källa, sökbara, tillsammans med funktionerna och besluten
- [x] Affärsprocesser för teckning, policyns livscykel, skadereglering, meddelanden och personuppgifter i `docs/processer`
- [x] Livförsäkring som moment (F4, ADR 0043):
  - [x] F4a: katalogen, tariffen, tecknande och förnyelse med livbelopp, kontrakten och händelserna
  - [x] F4b: livskadan, med bedömning av dödsfall och avlivning
  - [x] F4c: livet i back office och i demons testdata
  - [x] F4d: ändring av livet under termen

**Skadeprocessen hela vägen** (före M5)
- [x] Registrera skada i back office, med förhandsbedömning innan den sparas
- [x] [ADR 0036](adr/0036-skadeprocessen.md) om skadeprocessen
- [x] Skadenummer och id från servern
- [x] Lägen, återkallelse och avvisning
- [x] Komplettering från kund eller klinik, med påminnelse, utgång och `basisCompleteAt` (FAL 7 kap. 1 §)
- [x] Rättelse med revisioner
- [x] Bilagor som referenser till bolagets arkiv
- [x] Skadebesked och meddelanden om komplettering (ADR 0032)
- Utbetalningen kommer med betalningsmodulen i M5.

**Körningar** (före steg 3 i skadeprocessen)

I dag finns förnyelse, gallring och utgång av ansökningar och förslag bara som anrop som något utanför Petvold måste starta. Ingen historik sparas. Reläet och webhook-arbetaren går med ett fast intervall som inte går att se eller ändra.
- [x] [ADR 0037](adr/0037-korningar.md) om körningar
- [x] Schemaläggare i servern med lån i en tabell, och historik över körningar: start, slut, resultat med antal, fel och vem eller vad som startade den (ADR 0037, steg 1)
- [x] Reläet bakom ett lån, med döda poster som sparas (steg 2)
- [x] API och back office: lista över körningar med nästa och senaste körning, historik, "Kör nu", paus med spår, och reläets döda poster med "Skicka igen" (steg 3)
- [x] Schema som går att ändra med fyra ögon, `job.failed` och larm i `/healthz` (steg 4)
- [x] Back office: reläets och webhook-arbetarens kö och eftersläpning
- [x] Påminnelser och utgång för komplettering (skadeprocessen, steg 3) som en körning bland de andra

**Back office: det som saknas** (inventering 2026-11-18: back office använder 68 av API:ets 115 operationer)
- [x] **Policy:** teckna med prisindikation och kundens godkännande, ändra, säga upp, ångra en uppsägning och förnya för hand
- [x] **Policy:** policyns sida enligt designsystemet, med försäkringsbeloppet som återstår och skadorna
- [x] **Policy:** ögonblicksbild
- [x] **Ansökans sida** enligt designsystemet
- [x] **Meddelandets sida** enligt designsystemet
- [x] **Webhookens sida** enligt designsystemet
- [x] **Produktens och regeluppsättningens sidor** enligt designsystemet. Alla detaljsidor följer nu mönstret.
- [x] **Ansökan:** registrera en ansökan med hälsofrågorna, och se vad svaren skulle ge
- [x] **Djur:** sök, registrera och rätta djur, id-nummer, ägarbyte, historik och kullar
- [x] **Parter:** sök, registrera och ändra personer och organisationer, id-nummer, historik och begäran om radering
- [x] **Partens livscykel (ADR 0039):** sökning på namn och e-post, nummer som tas bort, begränsning och avslut
- [x] **Radering (ADR 0028):** begära radering av en part och kön för radering med fyra ögon
- [x] **Grupper (ADR 0007):** kull och hushåll, med medlemmar och utträde
- [x] **Referensdata (ADR 0022):** arter, raser och kön med översättningar och historik
- [x] **Produkter och regler:** formulär för produkter och skaderegler, med JSON som alternativ, och en sammanfattning av vald version
- [x] **Regler:** pröva en version av skaderegler mot sparade beslut
- [x] **Regler:** formulär för tariffer och prisvillkor
- [x] **Regler:** formulär för teckningsregler
- [x] **Skador:** omräkning av ett sparat beslut (ADR 0018)
- [x] **Policy:** försäkringsbeloppet som återstår (PR #122)
- [x] **Översikt:** en startsida med köerna, körningarna och det som fastnat

**Dokument**
- [x] [ADR 0038](adr/0038-dokument-och-arkiv.md) om dokument, arkiv och länkar
- [x] Modulen `documents` med arkivet: S3-lagring (SeaweedFS lokalt), uppladdning, och länkar som slutar gälla, med logg och spärr (steg 1)
- [x] Bilagor till skador laddas upp från back office till arkivet, och kundens sida visar alla kundens dokument, också de i bolagets arkiv (steg 2)
- [x] [Gotenberg](https://gotenberg.dev) (MIT) i en egen container utan nätåtkomst, och mallar i HTML/CSS med designsystemets tokens, versionerade med kontrollsumma, som ger PDF/A (steg 3). Carbone valdes bort på grund av licensen.
- [x] Meddelanden som PDF från Petvold eller från bolagets dokumentsystem, och dokumenten i back office (steg 4)
- [x] Gallring av dokument med parten, genom en krok i partsmodulen (steg 5, se förtydligandet i ADR 0038)

**M4 – Pris och teckning**
- [x] ADR om tariffen (ADR 0030)
- [x] Prisfunktionen (`pricing-core`) och tariffserier i `decisioning`
- [x] Produktversionen pekar på en tariffserie som täcker den
- [x] Prisindikation utan sparat tillstånd (`POST /v1/quotes`)
- [x] Prisvilkor: grupprabatt och kampanjkoder efter grundpriset, med tak
- [x] Priset vid tecknande, ändring och förnyelse, med underlaget sparat på termen, och manuellt pris med egen rättighet
- [x] Simulering av tariffer och prisvilkor mot sparade priser
- [x] Teckningsregler och manuell prövning (F1), ADR 0031
  - [x] Teckningsregler som serie och den rena funktionen `underwriting-core`
  - [x] Ansökan med godkännande (F3), förbehåll på termen och produktens `underwritingSeries`
  - [x] Kö och beslut för manuell prövning, återkallelse och utgång
- [x] Generell prissättning: faktorer och rabatter som regler (ADR 0045):
  - [x] P1: uppgiftskatalogen och egna fält på djur och policy (#230)
  - [x] P2: `tariff.v2` med faktorer som tabeller och villkor (#231)
  - [x] P3: `price-terms.v2` med rabatter som regler (#233)
  - [x] P4: uppgifterna samlas genom portar och sparas med priset (#235)
  - [x] P5: generella formulär i back office
    - [x] Egna fält i back office och vad en produkt frågar efter (#236)
    - [x] Formulären för `tariff.v2` och `price-terms.v2` (#237)
  - [x] P6: exempeldata, och Ny försäkring frågar efter uppgifterna

**Dokumentationen i back office på två språk** (ADR 0046, föreslagen)
- [ ] D1: språket väljs i back office, `lint:docs` och `docs:stamp`
- [ ] D2: affärsprocesserna på engelska
- [ ] D3: funktionerna på engelska
- [ ] D4: en engelsk version krävs av varje sida

**Offerter (ADR 0047, föreslagen)**
- [x] O1: offerten i `policies` med pris som gäller till `validUntil`, API, händelser och körningen `policies.offer-expiry`
- [x] O2: mallen `offer` och PDF:en med förköpsinformationen, och kundlänkar som gäller lika länge som offerten
- [x] O3: meddelandet `offer` till en mottagare som inte är part, och demotjänsten som visar mejlet
- [x] O4: teckna från offert med `offerId`, offertens pris som manuellt pris, och kopplingen offert–kund–policy (`partyId`, `acceptedAs`, `POST /v1/offers/{id}/party`)
- [x] O5: gallring av offerter som inte antas (`offerRetentionDays`) och radering per e-postadress (#228)
- [x] O6: back office: Skicka som offert i Ny försäkring, Teckna från offert, sidan Offerter, offertens sida, och offerterna på kundens och policyns sida (#229)

**Luckor inför ledningsgruppen** (granskningen 2026-12-19). Det här ser en försäkringskunnig direkt.
- [x] Import av befintligt bestånd (ADR 0049, steg I1–I5): parter, djur, policyer med historik, öppna skador och förbrukat försäkringsbelopp, så att ett bolag kan flytta sitt bestånd till Petvold
  - [x] I1: formatet, prövning och inläsning med fyra ögon, kopplingen från det gamla systemets id, parter och djur
  - [x] I2: policyer med termer, ändringar och undantag, och betalare med ingående balans och öppna fakturor
  - [x] I3: skadehistorik, förbrukat belopp och öppna självriskperioder
  - [x] I4: öppna skador med reserv och bilagor, och ingående verifikation i bokföringen
  - [x] I5: back office för körningen och felen, och exempelfiler som går att läsa in i demon
- [x] Policyer efter när de tecknades: de senaste först och i ett datumintervall, i API:t och i back office (önskat 2026-12-22)
- [ ] Sanktionskontroll före utbetalning (ny ADR): mottagaren kontrolleras mot EU:s sanktionslistor genom en port mot en extern tjänst, och en träff stoppar utbetalningen tills en person avgjort den
- [ ] Åtkomstlogg (ADR 0025, 0038): vem som läst personuppgifter och djur, och när. I dag sparas inte vem som slagit upp ett djur.
- [ ] Klagomålsregister, kopplat till ADR:en om ärenden och interaktionslogg (M6): klagomål registreras, besvaras och följs upp, och kan tas ut som rapport
- [ ] Häst i exempeldatan: en produkt med veterinärvård och liv, raser och skaderegler

## Senare

**Demo** (ADR 0041)
- [x] ADR 0041: en egen server med Docker Compose, demoanvändare bakom ett lösenord, och testdata genom API:t med en klocka som går
- [x] `Dockerfile` med målen `api` och `web`, byggd i CI
- [x] Demoläget för inloggningen (`PETVOLD_AUTH=demo`)
- [x] Testdata: `npm run demo:seed`, sex månader dag för dag
- [x] `deploy/demo/` med Compose, Caddy och återställning
- [x] Demon på en annan port, med certifikat från DuckDNS
- [x] Demotjänsten, fas 1: ta emot och visa händelserna
- [x] Demotjänsten, fas 2: kontrollerna och vyerna för policy, skada och kund
  - [x] Kontrollerna H1–M1, översikten och sidan Kontroller
  - [x] Vyerna för policy, skada och kund
- [x] Demotjänsten, fas 3: låtsasbanken och kontrollerna för pengarna
  - [x] Banken: kundens handlingar, kontona och kontrollerna B3, B4 och B8
  - [x] Kontrollerna B1, B2 och B5–B7, automatiskt läge och knappar för körningarna
- [x] Demotjänsten, fas 4: en guide för bolag om att ta emot händelser

**Kundkanal med självservice** (ny ADR). Rollen `customer-channel` får i dag bara läsa och betala. Kunden ska kunna sköta sina egna försäkringar, men bara sina egna.
- [x] ADR 0048: skrivrätt bunden till kunden: egen part i tokenen (`bindsTo: 'customer'`), omfånget räknat av Petvold, stark inloggning för att skriva, och vilka ändringar kunden får göra själv
- [x] Bindningen till kunden (ADR 0048, steg 1): kundens part i tokenen, Petvold slår upp policyerna, kunden som den som gjorde något och starkare inloggning för att skriva
- [x] Anmäla skada (ADR 0048, steg 2): `POST /v1/claims` med bilagor för egna policyer, svar på komplettering, återkallelse före beslut och egna betaluppgifter
- [ ] Mina uppgifter: läsa och ändra egna kontaktuppgifter och adress (`GET /v1/parties/{id}`, `POST …/revisions`)
- [ ] Betalsätt: byta betalsätt och ge autogiromedgivande för eget betalarkonto (`payment-method-changes`, `mandates`). API:t finns, rättigheten saknas.
- [ ] Betaltermin: byta betalningsintervall från nästa period eller nästa förnyelse, med en ny premieplan. Finns inte i dag: intervallet väljs vid tecknandet och behålls vid förnyelse.
- [ ] Förnyelse: se kommande förnyelse och nytt pris, och avböja den (uppsägning till termens slut)
- [ ] Teckna själv och godkänna en överlåtelse, för en kund som ännu inte har någon policy
- Betala faktura finns redan: `GET /v1/invoices` och `POST /v1/invoices/{id}/checkout-sessions` (kort och Swish via Stripe).

**Extraskydd som moment** (ny ADR). I dag finns veterinärvård och liv (ADR 0043). Ett bolag ska kunna erbjuda fler valfria tillägg, till exempel reseskydd.
- [ ] ADR: en generell modell för valfria moment i produktversionen, med egen premie i tariffen, egen bedömning i skademotorn och egen förklaring
- [ ] Lägga till och ta bort ett moment mitt i en term, som en ändring med premiedifferens
- [ ] Reseskydd som första exempel, med villkor från publika källor (ADR 0009)

**M5 – Pengar**
- [x] ADR 0040: premieplaner, fakturor, inbetalningar, utbetalningar och bokföring (beslutad 2026-11-21). Byggs i åtta steg:
  - [x] `billing-core`: premieplan, fördelning av betalningar och avräkning vid avslut
  - [x] `billing`:
    - [x] 2a: betalarkonton och premieplaner från `policy.issued` och `policy.renewed`, produktens inställningar för betalning, läsning i API:et
    - [x] 2b-1: fakturering som körning, nummerserie, betalningsreferens (OCR och RF) och `invoice.issued`
    - [x] 2b-2: fakturan som meddelande till kunden
    - [x] 2c-1: kundens val av intervall vid tecknandet
    - [x] 2c-2a: ändring, avslut och överlåtelse mot planen och fakturorna, med kreditnotor
    - [x] 2c-2b: återkallelse av ett avslut
  - [x] `payments` med `fake`-adapter:
    - [x] 3a: porten, `fake`-adaptern med den gemensamma sviten, inbetalningar och `payment.succeeded`
    - [x] 3b: koppling till faktura och okopplade inbetalningar
    - [x] 3c: utbetalningar från `claim.payout_ordered`:
      - [x] 3c-1: till försäkringstagaren, med betaluppgifter, spärr för nya uppgifter och frisläppning
      - [x] 3c-2: direktreglering till kliniker med avtal
  - [x] Obetald premie: påminnelse, uppsägning och avslut
  - [x] Tillgodohavanden, återbetalningar och kreditnotor med attest:
    - [x] 5a: tillgodohavanden på nästa faktura, och återbetalning som utbetalning
    - [x] 5b: kreditnotor och avskrivningar som en person gör, med attest över beloppsgränsen
  - [x] `accounting`: verifikationer, kontoplan, perioder och dagsavslut:
    - [x] 6a: verifikationer för varje händelse som rör pengar, och saldo per konto
    - [x] 6b: kontoplan, dagsavslut med CSV och `accounting.day_closed`. SIE 4 och perioder som stängs för hand när en installation behöver dem.
  - [ ] Betaltjänster: bankfiler (ISO 20022), Stripe eller Surfboard (kort och Swish), Autogiro och SEPA, och Swish direkt:
    - [x] 7a: bankens `camt.054` in, med inläsning i back office och av en integration
    - [x] 7b: utbetalningar som `pain.001`, och bankens bekräftelse i `camt.054`
    - [x] 7c: Stripe Checkout för kort och Swish, en betalsida per faktura
    - [ ] Autogiro via Bankgirot och SEPA-autogiro, och Swish direkt utan Stripe (ADR 0042):
      - [x] 7d: bankdagar, medgivanden och betalarnummer
      - [x] 7e: betalsätt autogiro, besked om dragningen och filen till Bankgirot
      - [x] 7f: Bankgirots rapporter in: medgivanden, dragningar, avvisade och återbetalningar
      - [ ] 7g: SEPA-autogiro (`pain.008`, `pain.002`)
      - [ ] 7h: Swish direkt, utbetalningar först
  - [x] Back office: betalarens konto, fakturor, okopplade inbetalningar, utbetalningar och återkrav:
    - [x] 8a: köerna i **Pengar**: okopplade inbetalningar, spärrade utbetalningar och kreditförslag
    - [x] 8b: betalarens konto på partens sida, med fakturor, saldo, kreditnota och återbetalning
    - [x] 8c: betaluppgifter och avtal med kliniker
    - [x] 8d: dagsavslut och kontoplan
    - [x] Återkrav, del 1: förslag i `billing` från `claim.payout_reduced`, beslut och bokföring
    - [x] Återkrav, del 2: kön under Pengar i back office
- [x] Kvittning av obetald, förfallen premie mot ersättning (ADR 0040 punkt 8, UTB-10): kvittningsrad i utbetalningsordern och i förklaringen till kunden, styrt av marknadsprofilen och `billing.offsetUnpaidPremium`
- [ ] Bokföring: SIE 4 och perioder som stängs för hand, när en installation behöver dem (ADR 0040, steg 6b)
- [ ] Fler betalsätt: sparat kort via Stripe, och betalningsinitiering med open banking (PSD2)
- [ ] ADR: distribution och provision
  - [ ] vem som sålde en policy: försäkringsbolagets egen kanal, en säljare eller ett ombud (förmedlare), sparat på tecknandet och på varje förnyelse
  - [ ] provisionsavtal per förmedlare och produkt, versionerade som tariffen: andel av premien första året och vid förnyelse, eller fast belopp
  - [ ] provision räknas på premien när den betalas, och återtas per dag vid ånger och avslut
  - [ ] redovisning till förmedlaren, och information om ersättning enligt lagen om försäkringsdistribution (2018:1219) och IDD (EU 2016/97)

**M6 – Stöd**
- [x] Meddelanden och dokument till kunden (ADR 0032, 0038)
- [ ] Kundens preferenser för utskick: kanal och språk
- [ ] ADR: ärenden och interaktionslogg
- [ ] Integration med klinikernas journalsystem, utöver API:t för kliniker

**Händelser utåt**
- [x] Webhooks med CloudEvents och AsyncAPI (ADR 0033)
- [ ] Spårnings-id (W3C Trace Context) i varje händelse, så att allt som hänt i ett ärende kan följas över moduler

**Insikt – läsmodell för portföljen**: en egen modul som bara läser händelser och kan byggas om genom att spela upp dem. Den visar till exempel automatiseringsgrad, andel avvikelser, tid till utbetalning och prövningar. Belopp läses ur ledgern, och modulen håller inga egna. Kärnan ändras inte.
- [ ] ADR och modulen
- [ ] Underlag för aktuarien ([FL-01](funktionslista.md)) kan byggas här när det beslutas

**M7 – Drift**
- [ ] Kubernetes med CloudNativePG
- [ ] Observabilitet: loggar, mätvärden och spårning
- [ ] Säkerhetskopiering med återställningsprov
- [ ] DORA-anpassning
- [ ] Volymprov med genererade portföljer (tusentals försäkringar och skador) mot Postgres, med mål för svarstid och genomströmning

## Öppna frågor

Funktioner som diskuterats men inte är beslutade står i [funktionslistan](funktionslista.md).

- Kvittning av premie mot ersättning: om kunden ska kunna välja bort den (ADR 0040 punkt 8).

- Licens: stängd, källkod tillgänglig eller öppen källkod?
- Gemensamt försäkringsbelopp för en kull.
- Överlåtelseregler per marknad.
- Självriskperiod över förnyelse: konfigurerbart per produkt (`periodEndsAtRenewal`, standard är att perioden fortsätter). Kvar: perioden ska bara fortsätta så länge skyddet är oavbrutet, inte över avslut, uppehåll eller ny ägare.
- Moln och klientlager.

## Källor för punkter som lagts till 2026-11-14

Punkterna om kvittning, bokföringsperioder, spårnings-id, läsmodell och volymprov är allmän praxis. De bygger på publika källor och inte på något annat systems material (ADR 0009).

- Bokföringslag (1999:1078): löpande bokföring, verifikationer och att bokförda uppgifter inte får ändras utan att ändringen dokumenteras.
- W3C Trace Context (W3C Recommendation). w3.org/TR/trace-context
- CloudEvents 1.0, tillägget *Distributed Tracing*. github.com/cloudevents/spec
- Martin Fowler: *CQRS* (2011) och *Event Sourcing* (2005). martinfowler.com
- Kvittning: allmänna civilrättsliga regler och försäkringsvillkoren. Exakta lagrum per marknad fastställs i ADR:n innan det byggs.

## Källor för punkter som lagts till 2026-12-19

Punkterna bygger på publika källor och inte på något annat systems material (ADR 0009).

- Sanktioner: rådets förordning (EU) nr 269/2014 och rådets förordning (EU) nr 833/2014, som förbjuder att medel görs tillgängliga för personer på listorna. EU:s samlade lista över finansiella sanktioner (Financial Sanctions Files) och EU Sanctions Map, sanctionsmap.eu. Lag (1996:95) om vissa internationella sanktioner.
- Åtkomstlogg: dataskyddsförordningen (EU) 2016/679, artikel 5.2 (ansvarsskyldighet) och artikel 32 (säkerhet i behandlingen).
- Klagomål: EIOPA:s riktlinjer för försäkringsföretags klagomålshantering (EIOPA-BoS-12/069) och Finansinspektionens allmänna råd om klagomålshantering (FFFS 2002:23).
- Import av bestånd och häst i exempeldatan: egna idéer.
