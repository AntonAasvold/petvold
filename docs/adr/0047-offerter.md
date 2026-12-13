# 0047. Offerter till blivande kunder, med PDF och länk

- Status: Beslutad (2026-12-10, med standardvärdena: 30 dagars giltighet, högst 90; gallring efter 90 dagar; inga påminnelser)
- Datum: 2026-12-10

## Sammanhang

En blivande kund ringer eller skriver och vill ha ett pris att fundera på. I dag kan kundtjänst bara läsa upp en prisindikation (`POST /v1/quotes`). Den sparas inte, och kunden får inget skriftligt. Kunden har inte bestämt sig, så kundtjänst vill inte registrera en kund eller ett djur.

Bolaget vill skicka ett mejl med en länk till en PDF med priset, valen och hur länge erbjudandet gäller. När kunden återkommer ska försäkringen kunna tecknas till samma pris, utan att allt sägs om igen.

Mycket finns redan:

- **Prisindikationen** tar emot ett djur som inte är registrerat (art, ras och födelsedag) och ett postnummer (ADR 0030).
- **PDF från Petvolds mallar** görs med Gotenberg, och dokumenten ligger i arkivet med kontrollsumma (ADR 0038).
- **Länkar för kunden** (`/d/{token}`) går inte att gissa. De loggas när de öppnas och kan spärras, men de gäller i högst sju dagar (ADR 0038).
- **Meddelanden** går till bolagets dokumentsystem, som skickar dem och rapporterar tillbaka (ADR 0032). Mottagaren är alltid en part.

Det som saknas:

- ett sparat erbjudande med ett pris som gäller en tid
- en mottagare som inte är kund
- en länk som gäller lika länge som erbjudandet
- en lagringstid för uppgifterna om någon som aldrig blev kund.

## Beslut

### 1. Offerten är ett eget objekt i `policies`

Offerten ligger i `policies`, bredvid ansökan (ADR 0031), eftersom den är ett steg före avtalet och blir en policy eller en ansökan. Den har id `ofr_…` och innehåller:

- **Vad som erbjuds:** marknad, produktversion, startdag, val (försäkringsbelopp, självrisk, livbelopp, kampanjkod) och betalningsintervall.
- **Djuret som det beskrevs:** art, ras, födelsedag och valfritt namn. Djuret registreras inte.
- **Priset:** hela `PriceResult` med tariffens och prisvillkorens versioner och `inputHash` (ADR 0018). Zonen sparas, men aldrig postnumret (TECK-25).
- **Mottagaren:** namn, e-postadress och språk. Valfritt kan en befintlig part anges i stället, och då gäller partens uppgifter.
- **Giltighetstiden** `validUntil`: dagen offerten görs plus produktens `policy.offerValidDays`, med 30 dagar som förval och högst 90.
- **Status:** `open`, `accepted`, `expired` eller `withdrawn`, med vem och när.

Hälsofrågorna ingår inte. De besvaras när kunden tecknar, eftersom svaren ska ges av den som ansöker och gälla den dagen (ADR 0031). Offerten säger att produkten har hälsofrågor och att svaren kan ge förbehåll eller avslag.

### 2. Priset gäller så länge offerten gäller

En policy eller ansökan med `offerId` tecknas till offertens premie när allt detta gäller:

- **Tiden:** offerten är `open` och tecknandet sker senast `validUntil`.
- **Produkten och valen:** produktversion, val och marknad är desamma. Startdagen får flyttas inom produktens gräns (TECK-04).
- **Djuret:** det registrerade djuret har samma art, ras och födelsedag som offerten.
- **Zonen:** kundens adress ger samma zon.

Stämmer något inte räknas priset om, och kundtjänst ser det nya priset i sammanfattningen (som i Ny försäkring). Offertens premie sparas som manuellt pris med offerten som skäl, på samma sätt som en ansökans pris (TECK-18). En ansökan som går till manuell prövning behåller offertens pris.

Offerten blir `accepted` när policyn eller ansökan skapas, och kan bara antas en gång.

### 2b. Offerten blir en försäkring, och knyts till kunden

- **Omvandlingen** är att teckna med `offerId` (`POST /v1/policies` eller `POST /v1/applications`). Kunden och djuret måste finnas. Kundtjänst hittar eller registrerar dem, med offertens namn, e-postadress och språk och djurets art, ras, födelsedag och namn ifyllda. Inget tecknas utan kundens godkännande (TECK-07), även när offerten finns.
- **Offerten får kunden:** när offerten antas sparas kundens part-id (`partyId`) och policyns eller ansökans id på offerten (`acceptedAs: { policyId | applicationId }`). Policyn och ansökan får `offerId`, så att kopplingen går att följa åt båda håll.
- **En offert till en befintlig kund** görs med kundens part-id från början. Den gäller då kunden direkt, och partens namn, e-postadress och språk används.
- **Ingen koppling på e-postadressen.** En offert till en spekulant knyts inte till en kund bara för att e-postadressen är densamma. Kopplingen görs när kunden tecknar, eller av kundtjänst med `POST /v1/offers/{id}/party` när personen är identifierad, till exempel med personnummer. Två personer kan dela en e-postadress, och en felaktig koppling visar en persons offert för någon annan.
- **Efter kopplingen** följer offerten partens lagringstid i stället för offertens egen, men bara om den antagits. En öppen offert som knutits till en kund som aldrig tecknar gallras som andra offerter.

### 3. PDF:en görs med mallen `offer`

- **PDF:en** görs av Petvold när offerten skapas, med en ny mall `offer` per marknad och språk. Den visar produkten, valen, premien per år och för terminen, hur kunden betalar, giltighetstiden, om produkten har hälsofrågor, och offertens nummer att uppge när kunden återkommer.
- **Förköpsinformationen** (ADR 0032) följer med: produktversionens villkor, förköpsinformation och faktablad, listade med kontrollsumma och med egna länkar. När kunden tecknar från offerten kan godkännandet hänvisa till dem (TECK-08).
- **Utan Gotenberg** går det att skapa offerten, men PDF:en görs inte. Det sägs i svaret, och offerten skickas inte.

### 4. Mejlet skickas som ett meddelande

- **Meddelandet:** när offerten skapas skapas också ett meddelande av typen `offer`, som andra meddelanden (ADR 0032). Mottagaren kan nu vara en offert i stället för en part (`recipient: { offerId }`). Meddelandet har offertens e-postadress och språk och offertens dokument.
- **Utskicket:** bolagets dokumentsystem skickar mejlet och rapporterar utskicket, som för andra meddelanden. Det skapar kundens länk med `POST /v1/documents/{id}/links` när det skickar, och lägger den i mejlet. Petvold sparar aldrig adressen.
- **Inget mejl från Petvold.** Petvold skickar inga mejl själv. Bolaget har redan en avsändare med SPF och DKIM, hantering av studsar och en mall för sina mejl.
- **Demon:** där spelar demotjänsten dokumentsystemet och visar mejlet.

### 5. Länken gäller lika länge som offerten

- **Livslängden:** en kundlänk till en offerts dokument får gälla till slutet av `validUntil`, i stället för högst sju dagar. Andra dokument behåller sju dagar.
- **Spärren:** när offerten går ut eller dras tillbaka spärras dess länkar. När den antas får länkarna gälla sin tid ut, eftersom kunden kan vilja läsa det kunden tackade ja till. Försäkringsbrevet blir sedan kundens dokument.
- **Loggen** visar när kunden öppnade offerten.

### 6. Personuppgifter om den som inte blev kund

- **Rättslig grund:** uppgifterna behandlas för att vidta åtgärder på den registrerades begäran innan ett avtal ingås (GDPR artikel 6.1 b). Offerten görs bara när personen själv har bett om den, och kundtjänst anger hur den begärdes (`requestedVia`: `phone`, `email`, `web` eller `other`).
- **Gallring:** en offert som inte antas gallras när `offerRetentionDays` har gått efter `validUntil`. Det är en ny lagringstid per marknad med förvalet 90 dagar (ADR 0028). Gallringen tar bort namn, e-postadress och djurets namn, och raderar PDF:en ur arkivet. Kvar finns det som behövs för statistik och bokföring av försäljningen: produkt, val, pris, zon och status.
- **En antagen offert** hör till policyn eller ansökan och följer deras lagringstid.
- **Begäran om radering** (ADR 0028) gäller också offerter med personens e-postadress, och `GET /v1/offers?email=` hittar dem.
- **Ingen marknadsföring.** Petvold skickar inga påminnelser om en offert. Ett mejl som kunden inte bett om är reklam och kräver samtycke (marknadsföringslagen 19 §). Det beslutar bolaget utanför Petvold.

### 7. API, händelser och rättigheter

| Anrop | Rättighet | Gör |
| --- | --- | --- |
| `POST /v1/offers` | `offers:write` | Skapar offerten, PDF:en och meddelandet |
| `GET /v1/offers/{id}` | `offers:read` | Offerten med status, dokument och meddelande |
| `GET /v1/offers?status=&email=&partyId=&from=` | `offers:read` | Offerter, till exempel en kunds eller de som snart går ut |
| `POST /v1/offers/{id}/party-links` | `offers:write` och `parties:read` | Knyter en offert till en identifierad kund, med skäl |
| `POST /v1/offers/{id}/erasures` | `parties:erase` | Raderar offertens personuppgifter när personen begär det (O5) |
| `POST /v1/offers/{id}/withdrawals` | `offers:write` | Drar tillbaka en öppen offert, med skäl |
| `POST /v1/policies`, `POST /v1/applications` med `offerId` | som förut | Tecknar från offerten |

- **Händelser:** `offer.created`, `offer.accepted`, `offer.expired`, `offer.withdrawn` och `offer.erased`.
- **Körningen** `policies.offer-expiry` sätter `expired` dagen efter `validUntil` och spärrar länkarna (ADR 0037).
- **Gallringen** av offerter körs med den befintliga gallringskörningen.
- **Rättigheterna** `offers:read` och `offers:write` ges till `policy-registrar`. Rollen `customer-channel` är bunden till försäkringar (`bindsTo: policies`) och kan inte läsa en offert utan försäkring; en webbplats som gör offerter själv får en egen roll eller bindning i ett senare steg.

### 8. I back office

- **Ny försäkring:** efter prissteget kan kundtjänst välja **Skicka som offert**. Steget frågar efter namn, e-postadress, språk och hur offerten begärdes, och visar sedan offertens nummer och när mejlet skickas. Ingen kund och inget djur registreras.
- **Teckna från offert:** Ny försäkring med `?offer=` fyller i pris, val och djurets uppgifter. Kundtjänst hittar eller registrerar kunden och djuret och går vidare som vanligt. Sammanfattningen säger om offertens pris gäller.
- **Sidan Offerter** under Dagligt arbete listar öppna offerter, med sök på e-post och offertnummer.
- **Offertens sida** visar innehållet, priset, giltighetstiden, mejlet och om det öppnats, och PDF:en med en intern länk. En öppen offert har knapparna **Teckna** (Ny försäkring med `?offer=`), **Knyt till kund** och **Dra tillbaka**. En antagen offert länkar till policyn eller ansökan.
- **Kundens sida** får kortet **Offerter** bredvid **Policyer som försäkringstagare**: kundens offerter med nummer, produkt, premie, sista dag och status, och **Teckna** på en öppen offert. Kunden ser alltså både det som erbjudits och det som tecknats.
- **Policyns sida** visar offerten den tecknades från, med länk.

## Konsekvenser

- **Bättre:**
  - Kunden får ett skriftligt erbjudande med förköpsinformationen från början.
  - På kundens sida syns både offerterna och policyerna, och en offert blir en försäkring med ett klick och kundens godkännande.
  - Priset som kunden fick hålls, och det går att följa upp hur många offerter som blir försäkringar.
- **Nya mottagare:** meddelanden kan gå till någon som inte är part. Dokumentsystemet måste klara en mottagare utan part-id, och kontraktet för meddelanden får en ny form av `recipient`. Det är ett tillägg, och befintliga meddelanden ändras inte.
- **Länkar med längre livslängd:** en länk som gäller i 30 dagar är längre exponerad än en som gäller i sju. Den kan spärras, den loggas, och dokumentet innehåller bara offerten och inga känsliga uppgifter om hälsa eller betalning.
- **Ett nytt gallringsflöde** för offerter, med en egen lagringstid. Det måste med i [Personuppgifter](../processer/personuppgifter.md).
- **Priset kan avvika från tariffen** så länge offerten gäller. En ny tariff gäller alltså först för offerter som görs efter den.

## Alternativ

- **Bara en PDF, ingen sparad offert.** Det är enklare, men priset kan inte hållas och det går inte att teckna från offerten. Valdes bort.
- **Registrera den blivande kunden som part.** Det ger en mottagare som redan fungerar, men det skapar parter för personer som aldrig blir kunder och låter dem leva med partens lagringstid på tio år. Valdes bort av hänsyn till uppgiftsminimering (GDPR artikel 5.1 c och e).
- **Petvold skickar mejlet själv (SMTP).** Det ger ett komplett flöde utan dokumentsystem, men Petvold skulle då ta över avsändaradress, SPF och DKIM, studsar och bolagets mallar, vilket ADR 0032 lämnar till bolaget. Kan läggas till som adapter senare om installationer utan dokumentsystem behöver det.
- **En signerad adress direkt till lagringen.** Den går inte att spärra, öppnandet loggas inte, och den visar var arkivet ligger. Länken genom Petvold (`/d/{token}`) är lika svår att gissa. Valdes bort.
- **Låta länken gälla i sju dagar, och skapa en ny vid behov.** Kunden får då en länk som slutar fungera innan erbjudandet gör det. Valdes bort.

## Källor

- Försäkringsavtalslagen (2005:104) 2 kap. 1–2 §§: information före avtalet.
- Lagen (2005:59) om distansavtal och avtal utanför affärslokaler, 3 kap.: information vid distansavtal om finansiella tjänster.
- Marknadsföringslagen (2008:486) 19 §: reklam med e-post till fysiska personer kräver samtycke.
- GDPR (förordning (EU) 2016/679) artiklarna 5.1 c och e, 6.1 b och 13.
- ADR 0018, 0028, 0030, 0031, 0032, 0037 och 0038 i Petvold.
