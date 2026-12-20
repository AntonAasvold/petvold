# Kundkanalen bunden till kunden (PR #NNN)

**Datum:** 2026-12-20 **ADR:** 0048, steg 1 **Moduler:** api, policies

## Vad
Standardrollen `customer-channel` är bunden till en kund i stället för till en lista med försäkringar i tokenen. Tokenen bär kundens part-id, och Petvold slår upp kundens policyer. Det som kunden gör sparas med kunden som den som gjorde det, och en installation kan kräva starkare inloggning för att skriva. Kunden får inga nya rättigheter än. Skadeanmälan kommer i nästa PR.

## Hur det fungerar
- **Bindningen `customer`** kräver `partyId` i tokenen (anspråket `petvold_party_id`, eller `PETVOLD_AUTH_PARTY_CLAIM`).
  - Middleware frågar policymodulen efter `customerPolicies(partyId)`: alla policyer där parten är eller har varit försäkringstagare, och de den har nu.
  - Alla blir `policyIds` i omfånget, så att alla befintliga kontroller för bundna roller gäller som förut. De nuvarande blir `writablePolicyIds`.
- **Anroparen byts** mot `customer:<partyId>` med portalens subjekt i `via`. Alla handlers sparar alltså kunden som den som gjorde något, utan att någon handler ändrats.
- **`PETVOLD_CUSTOMER_WRITE_ACR`** anger vilka `acr` som får skriva. Ett anrop som skriver med en annan nivå får `403` med typen step-up.
- **`roles:sync`** lägger inte till nya rättigheter i en roll vars bindning skiljer sig från standardrollens, och säger varför. Ett bolag som har `customer-channel` bunden till försäkringar får alltså inte kundens skrivrättigheter förrän bindningen bytts.

## Val och avvägningar
- **Uppslagning vid varje anrop** i stället för en cache. En ny policy syns direkt, och kostnaden är en fråga mot policymodulen per anrop. En cache kan läggas till om det behövs.
- **`policyIds` i omfånget återanvänds** för kundens alla policyer. Då behövs ingen ny kontroll i de över 30 handlers som redan begränsar bundna roller.
- **Bindningen `policies` finns kvar.** Testerna som prövar den använder en egen testroll, `policy-channel`, i `test/support/policy-channel.ts`.

## Att känna till
- `maySeeAndWrite` i `permissions.ts` används först i nästa PR, när kunden kan anmäla skador.
- Utvecklingstokenen `dev-customer` är bunden till `pty_owner001`, som har `pol_bella`, och har `acr` `bankid`.

## Filer
- `modules/api/src/permissions.ts`, `app.ts`, `auth.ts`, `server.ts`, `demo-tokens.ts`, `index.ts`, `scripts/sync-roles.ts`, `openapi.yaml`
- `modules/policies/src/index.ts`
- Tester: `modules/api/test/customer-binding.test.ts`, `permissions.test.ts`, `support/policy-channel.ts` och åtta testfiler som bytt till testrollen
- Dokumentation: `docs/funktion/behorighet.md`, `policyer.md`, `docs/teknik/drift.md`, `arkitektur.md`, `demotjanst.md`
