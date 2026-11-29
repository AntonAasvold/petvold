# Demotjänsten, fas 2: policy, skada och kund (PR #185)

**Datum:** 2026-11-29 **ADR:** 0033, 0041 **Moduler:** `apps/demo`

## Vad
Varje policy, skada och kund har en egen sida i demotjänsten, och listan och kontrollernas fynd länkar dit:
- **Sidorna** visar objektet ur händelserna, vad kontrollerna säger om det, och det Petvolds API säger när sidan visas.
- **Från en kund** går det att komma till varje policy, skada, faktura, meddelande och händelse.

## Hur det fungerar
- **`src/objects.ts`** är rena funktioner över händelserna:
  - vilka som hör till en policy, en skada eller en kund
  - policyns berättelse, alltså försäkringstagare, terminer, ändringar, avslut som inte återkallats och skador
  - kundens meddelanden med utfall
- **En policys händelser** är dess egna, de som nämner den (`policyId` eller `policyIds`), och alla händelser för dess skador. Det sista behövs eftersom `claim.decided` bara har `claimId`.
- **`src/petvold.ts`** har anropet till Petvold, som förut låg i `subscription.ts`, och läsningarna sidorna gör, med sidindelning. `got()` gör ett misslyckat anrop till ett värde, så att sidan visar det den har.
- **`src/app.ts`** läser händelserna en gång för både kontrollerna och sidorna, och hämtar från API:t samtidigt med `DEMO_READ_TOKEN`.
- **`src/object-views.ts`** bygger sidorna. Tabellerna rullar i sidled på en smal skärm.

## Val och avvägningar
- **Händelserna först, API:t bredvid.** Terminerna, avsluten och stegen i skadan kommer ur händelserna, eftersom det är dem demon kontrollerar. API:t ger det händelserna inte har: namn, premieplaner, fakturor, utbetalningarnas läge och betalarkontot. Svarar inte Petvold syns händelserna ändå.
- **Inget sparas från API:t**, enligt specen, och varje sida hämtar på nytt.
- **En sida per objekt i stället för en tidslinje med filter.** Den filtrerade listan fanns redan i fas 1. Det som saknades var att se objektet som en helhet, med kontrollerna och pengarna bredvid.
- **Policyer som överlåtits** står kvar hos den förra försäkringstagaren, märkta som överlåtna, så att historiken går att följa.

## Att känna till
- **Prövat mot testdatan för sex månader**, med Petvolds API i samma process:
  - Varje sida byggdes på högst 10 ms.
  - Skärmbilder i bredden 1 280 och 390 såg rätt ut.
- **En faktura kan gälla flera policyer** i samma hushåll. Policysidan visar hela fakturan, med det som krediterats i en egen kolumn.

## Filer
- `apps/demo/src/objects.ts`, `object-views.ts` och `petvold.ts` (nya), `app.ts`, `views.ts`, `subscription.ts`, `config.ts`, `server.ts`, `texts-sv.ts`, `demo.css`, `README.md`
- `apps/demo/test/objects.test.ts` (ny)
- `docs/teknik/demotjanst.md`, `docs/roadmap.md`
