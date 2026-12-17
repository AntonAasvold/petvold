# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-17 (pass 31)

**Gjort**
- Funktionslistan, PR #234: `docs/funktionslista.md` med det som diskuterats men inte är beslutat (FL-01 till FL-07): underlag för aktuarien, ändrad reserv, kvittning mot kommande premie, inkasso i detalj, tak för prishöjning, högsta premie och skadefria år.
- Färdplanen, samma PR: Kundkanal med självservice (mina uppgifter, betalsätt, betaltermin, skadeanmälan, förnyelse) och Extraskydd som moment, med reseskydd som första exempel.
- Städning, samma PR: färdplanens text utan kryssrutor blev uppdrag `- [ ]`, det som redan är byggt i M5 togs bort, två avgjorda öppna frågor togs bort och `skadereglering.md` beskriver reserv, attest och utbetalning som de är.
- Generell prissättning P3, PR #233: prisvillkoren `price-terms.v2` med rabatter som regler: villkor, giltighet, procent eller belopp per år, och exklusiva grupper. Policymodulen anger `term.transaction`. `priceTermsV2From` gör om `price-terms.v1` till samma pris.
- #174 (Cloudflare Tunnel) och #169 (arkitekturdiagram) stängda efter beslut.
- Generell prissättning P4, PR #235: uppgifterna samlas genom portar vid prisindikation, offert, tecknande, ändring och förnyelse. Det gäller kastrering, egna fält, betalningstermin, år som kund, andra policyer, betalningssätt (ny port till `billing`) och kanal. Kanalen kan ange det Petvold inte vet i `facts`. Priset sparar bara det som lästes, och en offert faller med skälet `facts`.
- Generell prissättning P5 del 1, PR #236: kanalen får de uppgifter en produkt frågar efter (`GET /v1/price-facts?productVersion=…&startDate=…`, med `givenByChannel`). Egna fält redigeras under Arter och raser, och värdena anges på djurets och policyns sidor.
- Generell prissättning P5 del 2, PR #237: formulär för `tariff.v2` och `price-terms.v2` med uppgifter ur katalogen, tabeller en rad per värde och villkor som rader. En v1 blir ett nytt utkast i v2 med `GET …/v2-content`.
- Generell prissättning P6, PR #238: Hund Extra och Katt Extra har från 2027-01-01 `tariff.v2` och `price-terms.v2` med kastrering, fler försäkringar och autogiro. Seeden och `catalog:seed` kan lägga till en senare version. Ny försäkring frågar efter de uppgifter produktens pris läser. ADR 0045 är därmed byggd.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn, datumfälten och offerterna på demoservern. Kör `npm run roles:sync -- --apply` där för `offers:*`.
3. Granska och slå ihop ADR 0045 P3 (#233), P4 (#235), P5 del 1 (#236), P5 del 2 (#237) och P6 (#238), som bygger på varandra. Nästa i färdplanen är simuleringen av tariffer och prisvillkor. Välj därefter vilka punkter i funktionslistan som blir ADR.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
