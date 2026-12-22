# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-22 (pass 33)

**Gjort**
- Import av bestånd I4, PR #251, är ihopslagen i main. Demoservern är uppdaterad till migration 0095 och har fått ett nytt lösenord. Uppdateringen stoppade först, eftersom den utcheckade koden saknade rollen `imports_service`.
- Import av bestånd I5, PR #NNN (ADR 0049): vyn Importer i back office med prövning, inläsning med fyra ögon, avstämning och fel per rad, och avstämningen som CSV. Kontrollsummor i filhuvudet och avstämningen läst tillbaka från modulerna (migration 0096). Importerade premier får `pricing.source: 'import'`.
- Exempelfiler i `modules/api/seed/import-example/` som går att läsa in i dev-servern och demon. Exempeldatan lägger till rollen `migration` med fyra ögon.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Sökning av policyer på när de skapades, i ett datumintervall och de senaste först (önskat 2026-12-22). Egen PR.
3. Sanktionskontrollen (#244) väntar.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Importen tar inte med medgivanden för Autogiro eller tillgodohavanden på betalarkonton, fast ADR 0049 nämner dem. Gallringen känner inte till den importerade skadehistoriken. Importen skickar inga händelser, och reserverna kommer inte med i den ingående verifikationen (se byggloggen för I4). Kontrollsummorna är valfria i huvudet, och det förbrukade beloppet stäms av per valuta, inte per år.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
