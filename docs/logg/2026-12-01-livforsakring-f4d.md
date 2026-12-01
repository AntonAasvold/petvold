# Livförsäkring, steg F4d: ändra livet under termen (PR #197)

**Datum:** 2026-12-01 **ADR:** 0043, 0029 **Moduler:** `policies`, `claims-core`, `api`, `webhooks`, `apps/backoffice`

## Vad
Livförsäkringen kan ändras från en dag under termen. Den kan tas bort, sänkas, läggas till eller höjas, med samma anrop som andra val. Ett tillägg och en höjning går bara upp till produktens högsta ålder. Ett tillägg får ny karens från dagen. En höjning får karens bara för höjningen: dör djuret av sjukdom under den, betalas det tidigare beloppet.

## Hur det fungerar
- **`change`** i `policies` tar `life: { sum }`, där 0 tar bort livet. Livet efter ändringen räknas fram av `changedLife`:
  - **Sänka:** bara beloppet ändras. En höjning före får inte ge mer än det nya beloppet.
  - **Höja:** beloppet ändras, och `raises` får dagen och beloppet före.
  - **Lägga till:** `lifeTermsFor` från dagen ger ny `coverFrom`.
- **`TermChange`** har `life` eller `lifeRemoved`. Inget av dem betyder att livet är som förut, så äldre ändringar fungerar utan ändring. `effectiveLife(term, version)` ger livet för en version. Det används av:
  - policyns bild för skademotorn
  - förnyelsen, som tar med en höjning som fortfarande är i sin karens
  - nästa ändring
- **Priset:** tariffen prissätter termen med livet efter ändringen. `change.lifeSum` i transaktionen visar beloppet efter, med 0 för inget.
- **`policy.changed`** har `life` när policyn har liv efter ändringen, som `policy.issued`.
- **`assessLife`** går igenom höjningarna från den senaste vid sjukdom. Ligger dödsdagen inom karensen från en höjning gäller beloppet före den. Regeln `WAITING_PERIOD` säger det med `waiting.raised`.
- **Lagringen:** `policies.term_change` har `life` och `life_removed` (migration 0074).
- **Back office:** dialogen Ändra valen har livet. Beloppet skickas bara när det skiljer sig från det nuvarande. Policyns sida visar livet efter ändringarna, med höjningarna.

## Val och avvägningar
- **Höjningar som en lista på livet**, i stället för en ny `coverFrom`. Med en ny `coverFrom` skulle hela beloppet få ny karens, men ADR 0043 säger att bara höjningen ska ha det.
- **`life` och `lifeRemoved`** i stället för `life: null`. pg läser både SQL null och jsonb null som `null`, så det skulle inte gå att skilja "som förut" från "borttaget". Kontraktet undviker också null.
- **0 tar bort livet.** Det är ett heltal som de andra valen, och kontraktet behöver ingen egen form för att ta bort.

## Att känna till
- **Utan `vetCare` i ändringen** får veterinärvården produktens förval, som förut. Den som bara vill ändra livet skickar de nuvarande valen, vilket back office gör.
- **Policyns sida** visar livet efter alla ändringar, också de som gäller från en senare dag.

## Filer
- `modules/policies/src/index.ts`, `postgres.ts`, `test/policy-service.test.ts`, `test-suites/policy-store.ts`
- `db/migrations/0074_policies_life_change.sql` (ny)
- `modules/claims-core/src/types.ts`, `assess.ts`, `test/life.test.ts`
- `modules/api/openapi.yaml`, `asyncapi.yaml`, `src/messages.ts`, `test/policies.test.ts`
- `modules/webhooks/src/index.ts`
- `apps/backoffice/src/policy-form.ts`, `components/policy-actions.ts`, `views/policy-detail.ts`, `locales/sv.ts`, `test/policy-form.test.ts`
- `docs/funktion/policyer.md`, `skadereglering.md`, `backoffice.md`, `produktkonfiguration.md`, `docs/teknik/arkitektur.md`, `docs/roadmap.md`, ADR 0043
