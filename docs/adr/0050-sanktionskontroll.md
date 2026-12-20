# 0050. Sanktionskontroll före utbetalning

- Status: Föreslagen
- Datum: 2026-12-20

## Sammanhang

EU:s sanktioner fryser tillgångar för personer, företag och organisationer på listorna. De förbjuder också att pengar görs tillgängliga för dem, direkt eller indirekt. Det framgår till exempel av rådets förordning (EU) nr 269/2014, artikel 2, och rådets förordning (EG) nr 2580/2001 om terrorism. Förbudet gäller alla i EU, även försäkringsbolag, och en överträdelse är brottslig enligt lagen (1996:95) om vissa internationella sanktioner.

En ersättning från en skada eller en återbetalning av premie gör pengar tillgängliga för mottagaren. I dag betalar Petvold ut när ordern finns och betaluppgifterna är tillräckligt gamla (UTB-06, UTB-07). Ingen kontrollerar mottagaren mot listorna.

Penningtvättslagen (2017:630) gäller livförsäkring men inte skadeförsäkring som djurförsäkring. Det finns alltså inget krav på kundkännedom att luta sig mot. Sanktionerna gäller ändå, och de gäller vid varje utbetalning, eftersom listorna ändras.

En kontroll mot listorna kräver jämförelse av namn med stavningsvarianter, födelsedagar och alias. Det gör specialiserade tjänster bättre än Petvold. EU publicerar också hela listan öppet, så en enkel kontroll går att göra utan en extern tjänst.

## Beslut

### 1. En port i betalningsmodulen, en adapter per tjänst

Betalningsmodulen får en port för sanktionskontroll, `SanctionsScreening`, på samma sätt som betaltjänsterna (ADR 0017):

```ts
screen(subject: {
  kind: 'person' | 'organization';
  name: string;
  birthDate?: ISODate;          // person
  registrationNo?: string;      // organization
  country?: string;
}, ref: string): Promise<{
  result: 'clear' | 'possible-match' | 'unavailable';
  provider: string;
  listVersion: string;          // the list's date or the provider's version
  providerRef?: string;
  matches: { entryId: string; name: string; programme: string; score: number }[];
}>
```

- **Den externa tjänsten** ansluts med en adapter. Bolaget väljer tjänst, och adaptern byggs mot den tjänstens publika API.
- **Petvold har en egen adapter, `eu-fsf`.** Den läser EU:s samlade lista över finansiella sanktioner (Financial Sanctions Files, FSF), som hämtas av en körning varje dag (ADR 0037). Adaptern jämför normaliserade namn och alias, och födelsedag när den finns. Den passar för utveckling, demo och ett litet bolag. Den gör ingen fonetisk matchning, och det står i dokumentationen.

### 2. Kontrollen görs före varje utbetalning

Kontrollen görs när utbetalningen annars skulle skickas, efter väntan på uppgifter (UTB-06) och spärren för nya uppgifter (UTB-07). Den gäller:
- **utbetalningar av ersättning** till försäkringstagaren
- **utbetalningar till en klinik**, där kliniken kontrolleras som organisation
- **återbetalningar av tillgodohavande** till betalaren (UTB-09)

Kontrollen görs inte vid kvittning (UTB-10), eftersom inga pengar lämnar bolaget då.

Resultatet för samma mottagare, samma uppgifter och samma version av listan återanvänds. Det blir alltså en fråga per mottagare och ny lista, inte en per utbetalning.

### 3. En möjlig träff stoppar utbetalningen

Vid `possible-match` hålls utbetalningen med skälet `sanctions` och visas i back office med träffarna. En person med rättigheten `payouts:sanctions-review` avgör:

| Beslut | Vad som händer |
| --- | --- |
| **Falsk träff** | Utbetalningen skickas. Beslutet sparas med skäl och gäller samma mottagare och samma listpost tills posten eller mottagarens uppgifter ändras. Nästa utbetalning stoppas alltså inte av samma träff. |
| **Träff** | Utbetalningen fryses med status `frozen` och skickas aldrig. Ordern ligger kvar. Bolaget anmäler till behörig myndighet enligt artikel 8 i förordning 269/2014. Petvold skickar ingen anmälan själv, men ger underlaget. |

- **Två personer krävs för en träff** (ADR 0019): en som bedömer och en som bekräftar.
- **En frysning kan hävas** av två personer, till exempel när mottagaren tagits bort från listan eller när myndigheten gett tillstånd. Det görs med ett nytt beslut som sparas bredvid, och den frysta utbetalningen ändras aldrig.

### 4. Ingen tjänst, inget svar

Vid `unavailable` hålls utbetalningen och prövas igen av körningen.
- **Efter ett antal timmar** som installationen ställer in går den till en person, med skälet `sanctions.unavailable`.
- **Ingen utbetalning skickas utan kontroll** i en marknad som kräver den. Det gäller också när ingen adapter finns, på samma sätt som UTB-08.

### 5. Inställning per marknad

Marknadsreglerna för betalningar får `sanctionsScreening: 'required' | 'off'`. Förvalet är `required` i alla marknader inom EU och EES. `off` kräver att bolaget anger varför, och skälet sparas med inställningen.

### 6. Underlaget sparas med utbetalningen

Varje kontroll sparas som ett steg på utbetalningen (ADR 0018), med:
- tjänst och listversion
- de uppgifter som skickades
- resultat och träffar
- vem som avgjorde och varför

Det sparas så länge utbetalningen sparas, enligt bokföringslagen. Underlaget gör det möjligt att visa att mottagaren inte fanns på listan den dagen.
- **Rättslig grund:** behandlingen av personuppgifter sker för en rättslig förpliktelse (GDPR art. 6.1 c), och bara de uppgifter som behövs skickas till tjänsten.
- **Händelser** som `payout.screening-held` och `payout.frozen` innehåller inga namn, bara id, skäl och listversion (ADR 0033).

### 7. Senare: vid tecknande och vid nya listor

Samma port kan användas för att kontrollera försäkringstagaren när en policy tecknas, och för att kontrollera hela beståndet när listan ändras. Det ingår inte här. En träff vid tecknande kräver egna regler: rätten att vägra teckna, och vad som händer med en policy som redan finns.

## Steg

| Steg | Innehåll |
| --- | --- |
| **S1** | Porten, marknadsinställningen, steget `sanctions` på utbetalningen med prövning igen, och en adapter för test |
| **S2** | Adaptern `eu-fsf` med körningen som hämtar listan |
| **S3** | Att avgöra en träff, med fyra ögon, frysning och hävning, händelserna och back office |
| **S4** | Dokumentation för att skriva en adapter mot en extern tjänst, och ett exempel |

## Konsekvenser

- Ingen ersättning går till en person eller ett företag på EU:s listor utan att någon har sett det och tagit ställning.
- Varje utbetalning kan dröja om tjänsten inte svarar. Det är ett medvetet val att hellre vänta än att betala utan kontroll.
- Falska träffar kommer att stoppa vanliga kunder med vanliga namn. Bedömningen sparas, så samma träff stoppar inte samma kund igen.
- Bolaget behöver en rutin och en person med ansvar för att bedöma träffar och anmäla frysningar.
- Den egna adaptern är enkel. Ett bolag med många utbetalningar eller kunder utanför Norden bör använda en extern tjänst.

## Alternativ

- **Kontrollera bara vid tecknande.** Det räcker inte, eftersom listorna ändras och en mottagare kan läggas till efter att policyn tecknats. Mottagaren kan också vara en annan än försäkringstagaren, till exempel en klinik.
- **Låta betaltjänsten eller banken kontrollera.** Banken kontrollerar sina egna transaktioner, men ansvaret att inte göra pengar tillgängliga ligger också på bolaget. Bolaget behöver dessutom underlaget själv. Valdes bort som enda kontroll.
- **Bygga full matchning i Petvold.** Fonetik, translitterering och listor från fler länder är ett eget fackområde. Valdes bort till förmån för en port och en enkel egen adapter.
- **Släppa utbetalningen om tjänsten inte svarar.** Det är enklare för kunden men innebär att utbetalningar kan gå ut utan kontroll. Valdes bort.

## Att avgöra

Varje fråga har ett förval, så att ADR:n kan beslutas som den står:

1. **Vilka listor:** förvalet är EU:s samlade lista. Alternativet är att också FN:s säkerhetsråds lista och listor från andra länder som Storbritannien och USA tas med, beroende på bolagets marknader.
2. **Vad som kontrolleras:** förvalet är utbetalningar av ersättning, till kliniker och återbetalningar. Alternativet är att också kontrollera försäkringstagaren vid tecknande redan nu.
3. **Tid innan en person tar över när tjänsten inte svarar:** förvalet är 24 timmar.
4. **Fyra ögon för falsk träff:** förvalet är en person för falsk träff och två för träff. Alternativet är två för båda.

## Källor

- Rådets förordning (EU) nr 269/2014, artikel 2 (frysning och förbud mot att göra medel tillgängliga) och artikel 8 (rapportering till behörig myndighet).
- Rådets förordning (EU) nr 833/2014 om åtgärder med anledning av Rysslands agerande, bland annat om försäkring.
- Rådets förordning (EG) nr 2580/2001 om terrorism.
- Lag (1996:95) om vissa internationella sanktioner.
- Lag (2017:630) om åtgärder mot penningtvätt och finansiering av terrorism, 1 kap. 2 §: vilka verksamheter lagen gäller.
- Europeiska kommissionen: *Consolidated list of persons, groups and entities subject to EU financial sanctions* (Financial Sanctions Files). data.europa.eu och webgate.ec.europa.eu/fsd/fsf
- EU Sanctions Map. sanctionsmap.eu
- Dataskyddsförordningen (EU) 2016/679, artikel 6.1 c.
- ADR 0017, 0018, 0019, 0033, 0037 och 0040 i det här repot.
