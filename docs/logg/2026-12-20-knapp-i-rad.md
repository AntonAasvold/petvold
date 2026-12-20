# Knappen i linje med fälten (PR #NNN)

**Datum:** 2026-12-20 **ADR:** – **Moduler:** back office

## Vad
Knappen Lägg till numret, på djuret och på parten, ligger nu i linje med fälten Nummer och Värde. Det gäller också Skapa gruppen på parten.

## Hur det fungerar
Raden lägger sina delar mot överkanten, så att ett fält med felmeddelande inte flyttar de andra. Knappen har ingen etikett och hamnade därför i höjd med fältens etiketter. Nu läggs en knapp i raden mot nederkanten (`align-self: flex-end`).

## Att känna till
Fälten ligger kvar mot överkanten. Visar ett fält en hjälptext under sig, hamnar knappen i höjd med den. Inget av fälten i de här raderna har någon hjälptext.

## Filer
- `apps/backoffice/src/views/animal-detail.ts`, `apps/backoffice/src/views/party-detail.ts`
