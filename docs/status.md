# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-12-08 – 2026-12-15 (pass 30)

**Gjort**
- Scenarierna städade, PR #215: tabellen i scenario 3, Autogiro efter scenario 6, steg för ADR 0044 och ändring i fel ordning, och en ny räkning av det som saknas i back office (31 av 211 operationer).
- Ny produkt i back office, PR #216: knappen **Ny produkt** frågar efter koden, och en produkt utan versioner har **Skriv den första versionen** med ett tomt formulär. Ingen ändring i API:t.
- ADR 0046 föreslagen, PR #217: dokumentationen i back office på svenska och engelska, med svenskan som källa, kontrollsumma per översättning och en kontroll i CI. Väntar på beslut.
- Flödesdiagrammen ritas, PR #218: Mermaid i back office (laddas bara vid behov, färger från tokens) och på dokumentationssajten.
- Menyn i grupper, PR #219: rubrikerna Dagligt arbete, Att hantera, Ekonomi, Produkt och Drift, och nya namn som Kunder, Ägarbyten och dödsfall, Kundbrev och Betalningar. Adresserna är desamma.
- Ny försäkring, PR #220: kundtjänst tecknar i åtta steg, med prisjämförelse innan något registreras och kund och djur som hittas eller registreras i flödet. Ersätter formuläret på `/policies/new`.
- ADR 0047 föreslagen, PR #221: offerter till blivande kunder, som ett mejl via dokumentsystemet med en länk till en PDF. Priset gäller till offertens sista dag. Väntar på beslut.
- Offerter O1, PR #222: ADR 0047 beslutad med standardvärdena. Offerten i `policies` (migration 0082) med pris som gäller till `validUntil`, `/v1/offers`, rättigheterna `offers:read` och `offers:write`, händelserna `offer.*` och körningen `policies.offer-expiry`.
- Datumfältet, PR #223: `<pv-date>` med Vaadins kalender (Apache-2.0) i Petvolds utseende, först för startdagen i Ny försäkring. ISO-datum, måndag först, i dag streckad och vald dag helfylld. Vaadins användningsstatistik är utbytt mot en tom modul.
- Offerter O2, PR #224: PDF:en med mallen `offer` och förköpsinformationen görs med offerten (migration 0083). En kundlänk gäller till slutet av offertens sista dag, och länkarna spärras när offerten går ut eller dras tillbaka. Utan Gotenberg finns offerten ändå, med `pdfProblem`.
- Alla datumfält med `<pv-date>`, PR #225: 31 fält i back office. Kalendern öppnas med knappen och inte när man skriver. Fälten med datum och klockslag är kvar.
- Offerter O3, PR #226: meddelandet `offer` till offertens mottagare, utan part och utan personuppgifter (migration 0084), med offertens PDF som dokument. `document-service` får `offers:read`. Demotjänstens brevlåda spelar dokumentsystemet och visar mejlet.
- Offerter O4, PR #227: teckna med `offerId` till offertens premie när produkt, val, djur och zon stämmer, annars tariffens pris med skälen. Offerten antas i samma transaktion, och `POST /v1/offers/{id}/party-links` knyter den till en identifierad kund (migration 0085).
- Offerter O5, PR #228: en offert som inte antogs tappar namn, e-postadress och djurets namn 90 dagar efter sista dagen, och PDF:en raderas (migration 0086). Detsamma sker på begäran med `POST /v1/offers/{id}/erasures` och när kunden anonymiseras. Lagringstiden `offerRetentionDays` sätts per marknad.
- Offerter O6, PR #229: back office har Skicka som offert och Teckna från offert i Ny försäkring, sidan Offerter med sök på e-post och offertnummer, och offertens sida med mejlet, PDF:en, knyta till kund, dra tillbaka och radera. Kundens sida listar offerterna. ADR 0047 är klar.
- Generell prissättning P1, PR #230: ADR 0045 beslutad med förslagen (från #214). Egna fält för priset som referensdatans sort `price-field` (migration 0087), med värden på djurets revision och på policyns term och ändring (0088, 0089), och katalogen över uppgifterna i `GET /v1/price-facts`.
- Generell prissättning P2, PR #231: tariffmodellen `tariff.v2` med grundpremie och faktorer som tabeller (`bands`, `map`, `grid`), härledda uppgifter och villkor, kontrollerad mot katalogen med egna fält. Priset sparar de uppgifter tariffen läste (`facts.used`). `tariffV2From` gör om en `tariff.v1` till samma pris.
- Ny försäkring, PR #232: kunden och djuret som följde med från djurets, kundens eller offertens sida hoppas över. Steg 3 väljer kundens enda djur som stämmer med prissteget, eller öppnar registreringen utan att fråga efter art, ras och födelsedag igen. Kundens födelsedag har också `<pv-date>`.
- Generell prissättning P3, PR #NNN: prisvillkoren `price-terms.v2` med rabatter som regler: villkor, giltighet, procent eller belopp per år, och exklusiva grupper. Policymodulen anger `term.transaction`. `priceTermsV2From` gör om `price-terms.v1` till samma pris.

**Nästa steg**
1. Besluta ADR 0046 (#217).
2. Pröva Ny försäkring, menyn och datumfälten på demoservern, och scenarierna för hand mot demotjänsten.
3. Pröva offerterna på demoservern: skicka, läs mejlet i demotjänstens brevlåda, teckna och radera. Kör `npm run roles:sync -- --apply` på demoservern för de nya rättigheterna (`offers:*`, och `offers:read` för `document-service` och `privacy-officer`). Därefter ADR 0045, P4 till P6.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
- Regelserier kan inte börjas i back office, bara kopieras (#216).
