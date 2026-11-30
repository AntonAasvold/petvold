# Scenarierna uppdaterade (PR #193)

**Datum:** 2026-11-30 **ADR:** 0040, 0041, 0042 **Moduler:** inga (bara dokumentation)

## Vad
`docs/end-to-end-scenario.md` stämmer med Petvold som det är nu:
- **Förberedelserna** tar med demotjänsten och tokenen för ekonomi, redovisning och två administratörer.
- **Varje scenario** säger vad demotjänsten ska visa efteråt.
- **Två nya scenarier:**
  - Scenario 6 tar pengarna från faktura och betalning i låtsasbanken till ersättning och premie tillbaka. Det har en variant för obetald premie.
  - Scenario 7 tar fyra ögon för rollinställningen.
- **"Vad som saknas"** bygger på en ny mätning.

## Hur det togs fram
- **Mätningen:** ett skript jämförde kontraktets 198 operationer med anropen i back office. 23 används inte. De flesta är uppslag av ett objekt eller de gamla vägarna för körningar. Det som påverkar kundresan står i tabellen.
- **Etiketterna** i stegen är kontrollerade mot den svenska språkkatalogen, till exempel "Varför?", "Räkna om från underlaget", "Ge nya uppgifter", "Koppla" och "Kör nu".

## Att känna till
- **Scenarierna är inte körda i den här PR:en.** De är underlaget för genomgången på demoservern efter `reset.sh`. Ett steg som inte stämmer rättas när det upptäcks.
- **Obetald premie (variant 6b)** kräver att tiden går, och testas därför i demon på servern.

## Filer
- `docs/end-to-end-scenario.md`
