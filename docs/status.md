# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-08 – 2026-12-10 (pass 30)

**Gjort**
- Scenarierna städade, PR #215: tabellen i scenario 3, Autogiro efter scenario 6, steg för ADR 0044 och ändring i fel ordning, och en ny räkning av det som saknas i back office (31 av 211 operationer).
- Ny produkt i back office, PR #216: knappen **Ny produkt** frågar efter koden, och en produkt utan versioner har **Skriv den första versionen** med ett tomt formulär. Ingen ändring i API:t.
- ADR 0046 föreslagen, PR #217: dokumentationen i back office på svenska och engelska, med svenskan som källa, kontrollsumma per översättning och en kontroll i CI. Väntar på beslut.
- Flödesdiagrammen ritas, PR #218: Mermaid i back office (laddas bara vid behov, färger från tokens) och på dokumentationssajten.

**Nästa steg**
1. Besluta ADR 0045 (#214) och ADR 0046 (#217).
2. Pröva demon på servern efter `./reset.sh`, och scenarierna för hand mot demotjänsten, med scenario 6b för Autogiro.
3. ADR 0045, P1 till P6, och därefter simuleringen av tariffer och prisvillkor.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
