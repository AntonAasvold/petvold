# Fyra ögon för rollinställningen (PR #189)

**Datum:** 2026-11-30 **ADR:** 0020 (tillägg), 0019 **Moduler:** `access`, `api`, back office

## Vad
En ändring av roller och gränser föreslås av en administratör och gäller först när en annan godkänner den. Den som godkänner får inte ha föreslagit ändringen och får inte ha någon av rollerna den rör. Ett förslag kan avslås med ett skäl, och den som föreslog kan dra tillbaka sitt. Versionerna visar både den som föreslog och den som godkände.

## Hur det fungerar
- **`AccessService.propose`** gör samma kontroller som förut och sparar förslaget med `status: pending` i `access.role_change`:
  - ett skäl
  - giltiga roller
  - rätt `basedOnVersion`
  - att den som föreslår inte rör sina egna roller
- **`approve`** kontrollerar att förslaget väntar, att godkännaren är någon annan, att versionen inte ändrats sedan dess, och att godkännaren inte har en roll som ändras.
  - `RoleConfigStore.approveChange` lägger sedan till versionen och märker förslaget godkänt i samma transaktion.
  - Versionen får den som föreslog i `changedBy` och godkännaren i `approvedBy`.
- **`reject`** kräver ett skäl.
- **API:t** har `GET` och `POST /v1/settings/roles/changes`, och `.../{id}/approvals` och `.../{id}/rejections`. `POST /v1/settings/roles/versions` är borttaget.
- **Back office** föreslår ändringen i formuläret. Förslaget som väntar visas som ett kort med skälet, vem som föreslog, vilken version det bygger på, rollerna det ändrar (`changedRoles` i `settings-logic.ts`), och knapparna. Knappen Godkänn är avstängd för den som föreslog.

## Val och avvägningar
- **Samma mönster som körningarnas schema** (ADR 0037): förslag, godkännande och avslag som egna resurser, och ett förslag i taget.
- **Godkännaren får inte ha en roll som ändras.** Annars kunde två administratörer som båda har en roll höja dess gränser åt varandra.
- **Ett förslag som byggde på en äldre version kan inte godkännas.** Det kan bara avslås och föreslås igen, så att ingen godkänner något annat än det som skulle gälla.
- **Spärrar i databasen också.** Unikt delindex för ett väntande förslag, och checkar för att den som föreslog inte godkänner.
- **`roles:sync` sparar fortfarande direkt.** Det lägger bara till Petvolds standardroller efter en uppgradering. Det körs av den som kör migreringarna med databasens lösenord, och har därmed redan full makt.
- **Det gamla anropet togs bort** i stället för att göras om till ett förslag. Ett anrop som svarar annorlunda än förut är svårare att upptäcka än ett som inte finns.

## Att känna till
- **`dev-admin-2`** är den andra administratören lokalt och i Playwright-testerna. `dev-all` har alla roller och kan därför varken föreslå eller godkänna en ändring av en roll.
- **Bryter mot äldre anrop:** `POST /v1/settings/roles/versions` svarar `404`.

## Filer
- `modules/access/src/index.ts`, `src/postgres.ts`, `test/access-service.test.ts`, `test-suites/role-config-store.ts`, `test-db/role-config-store.test.ts`
- `db/migrations/0071_access_role_change.sql` (ny)
- `modules/api/openapi.yaml`, `src/app.ts`, `src/demo-tokens.ts`, `src/dev-server.ts`, `test/api.test.ts`
- `apps/backoffice/src/views/settings-view.ts`, `src/settings-logic.ts`, `src/auth.ts`, `src/locales/sv.ts`, `src/api/schema.d.ts`, `test/settings-logic.test.ts`, `e2e/settings.spec.ts`
- `apps/demo/src/api/schema.d.ts`
- `docs/adr/0020-roller-och-granser-som-konfiguration.md`, `docs/funktion/behorighet.md`, `docs/funktion/backoffice.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`
