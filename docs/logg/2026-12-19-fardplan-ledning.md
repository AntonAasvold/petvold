# Färdplanen inför ledningsgruppen (PR #241)

**Datum:** 2026-12-19 **ADR:** – **Moduler:** – (bara dokumentation)

## Vad
En granskning inför att Petvold visas för en ledningsgrupp hittade luckor som en försäkringskunnig ser direkt. De står nu som kryssrutor i färdplanen, under *Luckor inför ledningsgruppen*:
- import av befintligt bestånd
- sanktionskontroll före utbetalning
- åtkomstlogg
- klagomålsregister
- häst i exempeldatan

*Anmäla skada* står nu först i Kundkanal med självservice, direkt efter ADR:n.

## Hur det fungerar
Bara `docs/roadmap.md` är ändrad. Källorna står i ett nytt avsnitt sist i färdplanen.

## Val och avvägningar
- **Ett eget avsnitt under Nästa**, inte utspritt i M5 och M6, så att listan från granskningen syns samlad. Klagomålsregistret hänvisar till ADR:n om ärenden i M6, och sanktionskontrollen hör ihop med utbetalningarna i M5.
- **Funktionslistan är orörd.** Punkterna är beslutade och hör därför hemma i färdplanen.

## Att känna till
ADR:erna för kundkanal, import, sanktionskontroll och åtkomstlogg skrivs en i taget, med status föreslagen, och väntar på beslut. Hästen i exempeldatan byggs utan ADR.

## Filer
- `docs/roadmap.md`
