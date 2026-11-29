# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-11-29 – (pass 29)

**Gjort**
- Demotjänsten, fas 2: kontrollerna, PR #184: översikten säger "Allt stämmer" eller listar det som inte gör det, och sidan Kontroller visar H1–M1 med objekten som väntar eller inte stämmer. Kontrollerna är rena funktioner med ett test där de stämmer och ett där de inte gör det. Testdatan skickar nu meddelandena som bolagets dokumentsystem, och sex och tretton månader av den ger "Allt stämmer".

**Nästa steg**
1. Demotjänstens fas 2, resten: vyerna för policy, skada och kund ([specen](teknik/demotjanst.md)). Sedan prövas scenarierna i [End-to-end-scenarier](end-to-end-scenario.md) för hand, och fas 1 och 2 på servern med `./reset.sh`.
2. ADR 0040, steg 7: Autogiro via Bankgirot och SEPA-autogiro, och Swish direkt utan Stripe. Bankfiler och Stripe är byggda.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
