# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-17 (pass 31)

**Gjort**
- Funktionslistan, PR #234: `docs/funktionslista.md` med det som diskuterats men inte är beslutat (FL-01 till FL-07): underlag för aktuarien, ändrad reserv, kvittning mot kommande premie, inkasso i detalj, tak för prishöjning, högsta premie och skadefria år.
- Färdplanen, samma PR: Kundkanal med självservice (mina uppgifter, betalsätt, betaltermin, skadeanmälan, förnyelse) och Extraskydd som moment, med reseskydd som första exempel.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn, datumfälten och offerterna på demoservern. Kör `npm run roles:sync -- --apply` där för `offers:*`.
3. ADR 0045, P3 till P6. Välj därefter vilka punkter i funktionslistan som blir ADR.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
