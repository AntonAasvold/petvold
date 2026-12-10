# Datumfältet pv-date med Vaadins kalender (PR #223)

**Datum:** 2026-12-10 **ADR:** 0035 (back office) **Moduler:** back office

## Vad
Back office har ett datumfält med kalender, `<pv-date>`, i Petvolds utseende. Det används först för startdagen i Ny försäkring. Datum visas och skrivs som `2026-12-01` på båda språken, veckan börjar på måndag, och i dag och vald dag skiljs med streckad och helfylld ram.

## Hur det fungerar
- **`pv-date.ts`** lindar `<vaadin-date-picker>` (`@vaadin/date-picker` 25.3.9). Egenskaperna är desamma som för `wa-input type="date"`. När Vaadin ändrar värdet stoppar komponenten Vaadins `change`, sätter `value` och skickar ett eget `change` från sig själv, så att vyernas `(e.target as HTMLInputElement).value` fungerar som förut.
- **Utseendet** är bara CSS-variabler i `:host`: `--vaadin-*` sätts från `--wa-form-control-*` och tokens. Vaadin 25 har inget eget tema som standard, bara grundstilar med variabler, och kalendern är en popover i komponenten. Variablerna når därför både fältet och kalendern.
- **I dag och vald dag** ligger djupt i kalenderns shadow DOM, utan `::part`. `pv-date-styles.ts` registrerar en stil för `vaadin-month-calendar` med `registerStyles` och importeras före Vaadin, så att stilen finns när elementet definieras.
- **Texterna:** `pickerI18n` i `date-logic.ts` tar månader och veckodagar från `Intl.DateTimeFormat` på appens språk. `parsePickerDate` läser `2026-12-01`, `2026-12-1`, `20261201` och `2026/12/01`, och godtar inte en dag som inte finns.

## Val och avvägningar
- **Vaadin i stället för egen kalender.** En kalender med bra tangentbord och skärmläsare är mycket arbete. Vaadins är Apache-2.0, bygger på Lit och har tangentbordsstöd, ARIA och ett år-rullfält.
- **Användningsstatistiken.** `@vaadin/component-base` drar in `@vaadin/vaadin-usage-statistics`, som i utvecklingsläge skickar komponentnamnen till tools.vaadin.com. Avstängningen sker annars i ett installationsskript, som npm här inte kör. `vite.config.ts` byter därför ut modulen mot en tom med ett alias, både i utvecklingsservern och i bygget. Rotens `package.json` har också Vaadins egen avstängning. Kontrollerat i webbläsaren: inga anrop till vaadin.com, och adressen finns inte i bygget.
- **ISO på båda språken.** Svensk standard är ISO, och det är samma format som API:t och tabellerna. Engelskans `12/01/2026` är tvetydig.
- **Ett fält i taget.** Bara startdagen byts nu. Övriga drygt 30 datumfält byts när komponenten prövats, och fält med klockslag är kvar som `wa-input`.

## Att känna till
- Appens JavaScript växer med omkring 44 kB gzippat.
- Ett datum utanför `min` och `max` står kvar i fältet men markeras som ogiltigt. `checkValidity()` på `pv-date` säger det. Ny försäkring stoppar ändå en startdag som passerat vid prisanropet.
- I Playwright nås kalenderns dagar med namnet, till exempel `gridcell` "6 January 2099, Tuesday", och knappen med `[part~="toggle-button"]`.

## Filer
- `apps/backoffice/src/components/pv-date.ts`, `pv-date-styles.ts`
- `apps/backoffice/src/date-logic.ts`, `test/date-logic.test.ts`
- `apps/backoffice/src/vendor/no-usage-statistics.ts`, `vite.config.ts`
- `apps/backoffice/e2e/date-field.spec.ts`
- `docs/teknik/designsystem.md` (avsnittet Datum)
