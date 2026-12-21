# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-18 – 2026-12-21 (pass 32)

**Gjort**
- ADR 0045 P3 till P6 (#233, #235–#238), simuleringen (#239), kvittningen (#240) och färdplanen (#241) är ihopslagna i main.
- Simulering mot sparade priser, PR #239: en tariff eller prisvillkor prövas mot priserna på termer och ändringar som börjar i en period, med samma anrop som skaderegler (`kind: "prices"`). Den andra sorten stannar på prisets version. Back office visar priser som ändras, priser som inte går att räkna ut och årspremierna före och efter.
- Kvittning av obetald premie, PR #240 (UTB-10): före en utbetalning till försäkringstagaren kvittas förfallen premie, om marknaden och produkten (`billing.offsetUnpaidPremium`) tillåter det. Utbetalningen blir resten, `premium.offset` bokförs, och förklaringen till kunden visar kvittningen.
- Färdplanen inför ledningsgruppen, PR #241: import av bestånd, sanktionskontroll, åtkomstlogg, klagomålsregister och häst i exempeldatan som kryssrutor. Anmäla skada står först i kundkanalen.
- ADR 0048, PR #242 (beslutad med förvalen): kundkanal med skrivrätt bunden till kundens part, stark inloggning för att skriva, och skadeanmälan först.
- ADR 0049, PR #243 (beslutad med förvalen): import av befintligt bestånd med det gamla systemets id, prövning före inläsning, ingående balanser för förbrukat belopp och premier, och avstämning mot kontrollsummor.
- Back office, PR #245: knappen Lägg till numret på djuret och parten ligger i linje med fälten.
- Kundkanalen bunden till kunden, PR #246 (ADR 0048, steg 1): tokenen bär kundens part, Petvold slår upp policyerna, kunden står som den som gjorde något, och `PETVOLD_CUSTOMER_WRITE_ACR` kräver starkare inloggning för att skriva.
- Kundens skadeanmälan, PR #247 (ADR 0048, steg 2): kundportalen anmäler skador på kundens policyer med bilagor, svarar på komplettering till kunden, tar tillbaka före beslut och lämnar egna betaluppgifter. Rättelse ligger kvar hos handläggaren.
- Import av bestånd I1, PR #248 (ADR 0049): den nya modulen `imports` prövar filer från det gamla systemet och läser in dem med fyra ögon. Parter och djur, med koppling från det gamla id:t. Rollen `imports_service` behövs före migration 0092.
- Import av bestånd I2, PR #249 (ADR 0049): policyer med första dag, termer, ändringar, undantag och uppsägning, och betalare med plan för resten av termen och öppna fakturor. Inget skickas, faktureras eller bokförs vid inläsningen.
- Import av bestånd I3, PR #250 (ADR 0049): avslutade skador som historik (`GET /v1/claim-history`), förbrukat belopp som ingående balans som bedömningen räknar med, och öppna självriskperioder. Migration 0094.
- Import av bestånd I4, PR #NNN (ADR 0049): öppna skador med kanalen `import`, gamla numret, reserv, bilagor och frist från det gamla systemet, och en ingående verifikation för de öppna fakturorna. Migration 0095.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn, datumfälten och offerterna på demoservern. Kör `npm run roles:sync -- --apply` där för `offers:*`.
3. Nästa är importens I5 (back office och exempelfiler), med kontrollsummorna i filhuvudet och `pricing.source: 'import'` som saknas från I1 och I2. Sanktionskontrollen (#244) väntar.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Importen tar inte med medgivanden för Autogiro eller tillgodohavanden på betalarkonton, fast ADR 0049 nämner dem. Gallringen känner inte till den importerade skadehistoriken. Importen skickar inga händelser, och reserverna kommer inte med i den ingående verifikationen (se byggloggen för I4).
- Regelserier kan inte börjas i back office, bara kopieras (#216).
