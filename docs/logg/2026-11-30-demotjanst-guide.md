# Demotjänsten, fas 4: guide för bolag (PR #188)

**Datum:** 2026-11-30 **ADR:** 0033 **Moduler:** `apps/demo` (dokumentation)

## Vad
`apps/demo/README.md` har en guide för den som bygger ett försäkringsbolags integration mot Petvolds händelser. Den har åtta steg och en checklista:
1. prenumerationen
2. signaturen
3. att spara först och svara direkt
4. dubbletter
5. ordning
6. detaljer från API:t
7. avstämning
8. det som gått fel

## Hur det fungerar
Varje steg pekar på demotjänstens kod, med korta utdrag, och länkar till [Webhooks](../funktion/webhooks.md) för det som gäller alla mottagare. `docs/funktion/webhooks.md` länkar tillbaka till guiden.

## Val och avvägningar
- **I README, inte i `docs/`**, som specen säger. Guiden handlar om koden bredvid, och den som läser koden hittar den där.
- **Inga upprepade siffror utan källa.** Omförsöken, tidsgränsen på 15 sekunder, de tre dygnen till `dead`, de fem dygnen till avstängning och 30 dagars gallring är kontrollerade mot [Webhooks](../funktion/webhooks.md). Att Petvold levererar minst en gång står i ADR 0033.
- **Utdragen är förkortade.** De visar anropen, inte hela funktionerna, så att de inte blir inaktuella vid varje ändring.

## Att känna till
Ändras mottagaren, prenumerationen eller signaturen i demotjänsten, behöver guiden ses över i samma PR.

## Filer
- `apps/demo/README.md`, `docs/funktion/webhooks.md`, `docs/teknik/demotjanst.md`, `docs/roadmap.md`
