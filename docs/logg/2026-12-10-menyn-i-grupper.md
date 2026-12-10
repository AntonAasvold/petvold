# Menyn i grupper med nya namn (PR #219)

**Datum:** 2026-12-10 **ADR:** – **Moduler:** `apps/backoffice`

## Vad
Back office-menyn har grupper med rubriker: Dagligt arbete, Att hantera, Ekonomi, Produkt och Drift. Nio avsnitt har fått namn som säger vad de innehåller, till exempel Kunder i stället för Parter och Ägarbyten och dödsfall i stället för Förslag. Under Översikt finns **Ny försäkring** för den som får teckna.

## Hur det fungerar
- **`SECTIONS`** i `permissions.ts` har ett fält `group` per avsnitt och står i menyns nya ordning. Översikt och Dokumentation har ingen grupp.
- **`menuOf(sections)`** tar de avsnitt användaren ser och märker det första i varje grupp med rubriken. Ett avsnitt utan grupp efter en grupp får ett streck. En roll som inte ser något i en grupp får alltså inte heller rubriken.
- **`app-shell.ts`** ritar rubriken som `pv-overline` och strecket med `--line`. Ny försäkring är en länk till `/policies/new` med ram (`--line-control`), och visas med `policies:write`. Policyer markeras inte som valt avsnitt på just den sidan.
- **Namnen** är bytta i den engelska texten i koden och i `sv.ts`, med samma id, så att sidornas rubriker, brödsmulor och översiktens kort följer med.

| Förut | Nu | Engelska |
| --- | --- | --- |
| Parter | Kunder | Customers |
| Förslag | Ägarbyten och dödsfall | Transfers and deaths |
| Meddelanden | Kundbrev | Customer notices |
| Radering | Radering av personuppgifter | Data erasure |
| Pengar | Betalningar | Payments |
| Bokföring | Bokföring | Accounting (var Bookkeeping) |
| Regeluppsättningar | Regler och tariffer | Rules and tariffs |
| Referensdata | Arter och raser | Species and breeds |
| Körningar | Körningar | Jobs (var Runs) |

## Val och avvägningar
- **Adresserna är desamma** (`/parties`, `/proposals`, `/money`, `/rule-sets`, `/reference-data`). De följer API:ts namn, och sparade länkar fortsätter att fungera.
- **Policyer behåller namnet.** "Försäkringar" ligger närmare kunden, men "policy" används i hela back office och i dokumentationen.
- **Kunder** gäller också organisationer, till exempel en uppfödare. "Part" står kvar i fält som "part-id" och i API:t, där ordet är exakt.
- **Rubriker i stället för hopfällbara grupper:** menyn är kort nog för att visas hel, och en roll ser sällan mer än två eller tre grupper.

## Att känna till
- Ny försäkring öppnar tills vidare formuläret för att teckna. Det guidade flödet för kundtjänst byggs i nästa steg.
- Inställningar har fliken Kundbrev, eftersom den delar text med avsnittet.
- Byggloggen och ADR:erna behåller de gamla namnen, eftersom de beskriver hur det var när de skrevs.

## Filer
- `apps/backoffice/src/permissions.ts`, `apps/backoffice/src/components/app-shell.ts`
- `apps/backoffice/src/locales/sv.ts`
- `apps/backoffice/test/format.test.ts`
- `docs/funktion/backoffice.md`
