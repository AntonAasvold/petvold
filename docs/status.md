# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-18 – 2026-12-19 (pass 32)

**Gjort**
- ADR 0045 P3 till P6 (#233, #235, #236, #237 och #238) och simuleringen (#239) är ihopslagna i main.
- Simulering mot sparade priser, PR #239: en tariff eller prisvillkor prövas mot priserna på termer och ändringar som börjar i en period, med samma anrop som skaderegler (`kind: "prices"`). Den andra sorten stannar på prisets version. Back office visar priser som ändras, priser som inte går att räkna ut och årspremierna före och efter.
- Kvittning av obetald premie, PR #240 (UTB-10): före en utbetalning till försäkringstagaren kvittas förfallen premie, om marknaden och produkten (`billing.offsetUnpaidPremium`) tillåter det. Utbetalningen blir resten, `premium.offset` bokförs, och förklaringen till kunden visar kvittningen.
- Färdplanen inför ledningsgruppen, PR #NNN: import av bestånd, sanktionskontroll, åtkomstlogg, klagomålsregister och häst i exempeldatan som kryssrutor. Anmäla skada står först i kundkanalen.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn, datumfälten och offerterna på demoservern. Kör `npm run roles:sync -- --apply` där för `offers:*`.
3. Granska kvittningen (#240) och färdplanen (#NNN). Därefter ADR:erna för kundkanal, import, sanktionskontroll och åtkomstlogg, en i taget med beslut emellan, och häst i exempeldatan.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
