# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-18 (pass 32)

**Gjort**
- ADR 0045 P3 till P6 (#233, #235, #236, #237 och #238) är ihopslagna i main, i ordning.
- Simulering mot sparade priser, PR #239: en tariff eller prisvillkor prövas mot priserna på termer och ändringar som börjar i en period, med samma anrop som skaderegler (`kind: "prices"`). Den andra sorten stannar på prisets version. Back office visar priser som ändras, priser som inte går att räkna ut och årspremierna före och efter.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn, datumfälten och offerterna på demoservern. Kör `npm run roles:sync -- --apply` där för `offers:*`.
3. Granska simuleringen (#239). Nästa i färdplanen är kvittning av förfallen premie (UTB-10). Välj därefter vilka punkter i funktionslistan som blir ADR.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
