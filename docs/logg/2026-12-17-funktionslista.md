# Funktionslistan för det som inte är beslutat (PR #234)

**Datum:** 2026-12-17 **ADR:** 0030, 0036, 0040, 0045 **Moduler:** inga, bara dokumentation

## Vad
`docs/funktionslista.md` samlar funktioner som diskuterats men inte är beslutade, med id `FL-nn`, varför de behövs och vad som måste avgöras.

## Hur det fungerar
En tabell per funktion. När en punkt beslutas blir den en ADR eller en punkt i roadmap, och PR:en tar bort den ur listan. Roadmap och dokumentationens startsida länkar till listan.

## Val och avvägningar
Roadmap har redan Öppna frågor, men de gäller sådant som finns eller är beslutat. En egen lista håller isär det som är lovat och det som bara är idéer. Issues valdes bort som enda plats, eftersom listan ska kunna läsas på dokumentationssajten.

## Att känna till
Samma PR lägger till två avsnitt i färdplanen: Kundkanal med självservice och Extraskydd som moment. De är bestämda att göras men saknar ADR, så de står i färdplanen och inte i funktionslistan.

Simulering av tariffer och prisvilkor står inte i listan, eftersom den redan finns i roadmap (M4).

## Filer
- `docs/funktionslista.md`
- `docs/roadmap.md`, `docs/README.md`
