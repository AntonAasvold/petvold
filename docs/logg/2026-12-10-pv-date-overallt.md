# Alla datumfält med pv-date (PR #225)

**Datum:** 2026-12-10 **ADR:** – **Moduler:** back office

## Vad
Alla 31 datumfält i back office använder `<pv-date>` med Vaadins kalender i stället för `wa-input type="date"`. Det gäller till exempel födelsedag, startdag, uppsägning, priser, perioder, grupper och bokföringens dagar.

## Hur det fungerar
- Varje `<wa-input type="date">` blev `<pv-date>` med samma `label`, `value`, `min`, `max` och `hint`. Filen importerar `components/pv-date.ts`.
- `@input` blev `@change`. `<pv-date>` skickar bara `change`, när värdet sparas med Enter, ett val i kalendern eller när fältet lämnas. Formulären läser ändå sitt tillstånd när de skickas, och det sker efter att fältet lämnats.
- `<pv-date>` sätter `autoOpenDisabled`, så kalendern öppnas bara med knappen.

## Val och avvägningar
- **Kalendern öppnas inte när man skriver.** Vaadin öppnar den annars, och då ligger den över formuläret och döljer resten av sidan för skärmläsare. Webbläsartesterna fastnade på det, och den som skriver ett datum vill inte ha en kalender i vägen.
- **Fält med datum och klockslag** (`datetime-local`) är kvar som `wa-input`. Det gäller tre fält: undertecknat medgivande, godkännande i Ny försäkring och "känt vid" i policyn på en dag.
- Bytet gjordes med ett skript och granskades fil för fil. Inga andra ändringar i vyerna.

## Att känna till
- Ett test som fyller i ett datum och sedan läser fältets värde behöver trycka Enter eller lämna fältet först.
- I webbläsartester är det ena `<pv-date>` inte längre ensamt på sidan. Välj det med `pv-date[label="…"]`.

## Filer
- `apps/backoffice/src/components/pv-date.ts`
- 18 vyer och komponenter i `apps/backoffice/src/`
- `apps/backoffice/e2e/date-field.spec.ts`, `policy-snapshot.spec.ts`
- `docs/teknik/designsystem.md`
