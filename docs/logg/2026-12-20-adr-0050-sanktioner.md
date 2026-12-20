# ADR 0050: sanktionskontroll före utbetalning, föreslagen (PR #NNN)

**Datum:** 2026-12-20 **ADR:** 0050 (föreslagen) **Moduler:** – (bara dokumentation)

## Vad
Ett förslag till hur Petvold kontrollerar mottagaren mot EU:s sanktionslistor före varje utbetalning och återbetalning, och vad som händer vid en träff.

## Hur det fungerar
Inget är byggt. ADR:n föreslår:
- **En port i betalningsmodulen** med en adapter per tjänst, och en egen adapter mot EU:s samlade lista som hämtas varje dag.
- **Ett nytt steg före utbetalningen**, efter spärren för nya betaluppgifter.
- **Vid en möjlig träff** hålls utbetalningen tills en person avgjort den: falsk träff eller frysning.

## Val och avvägningar
- **Kontroll vid varje utbetalning**, inte bara vid tecknande, eftersom listorna ändras.
- **Hellre vänta än betala utan kontroll** när tjänsten inte svarar.
- **Petvold anmäler inte själv** en frysning till myndigheten. Bolaget gör det med underlaget från Petvold.

## Att känna till
- Penningtvättslagen gäller inte djurförsäkring. Sanktionerna gäller ändå.
- Den egna adaptern jämför normaliserade namn och alias, utan fonetik.

## Filer
- `docs/adr/0050-sanktionskontroll.md`, `docs/adr/README.md`, `docs/roadmap.md`
