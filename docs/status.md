# Status

Läses i början och uppdateras i slutet av varje arbetspass. Här står bara det senaste passet, med nästa steg och det som är öppet. Äldre pass finns i [statusarkivet](status-arkiv.md), och detaljerna i [byggloggen](logg/README.md).

## 2026-11-29 – 2026-11-30 (pass 29)

**Gjort**
- Demotjänsten, fas 2: kontrollerna, PR #184: översikten säger "Allt stämmer" eller listar det som inte gör det, och sidan Kontroller visar H1–M1 med objekten som väntar eller inte stämmer. Kontrollerna är rena funktioner med ett test där de stämmer och ett där de inte gör det. Testdatan skickar nu meddelandena som bolagets dokumentsystem, och sex och tretton månader av den ger "Allt stämmer".
- Demotjänsten, fas 2: policy, skada och kund, PR #185: en sida per objekt med händelserna, kontrollernas fynd och det Petvolds API säger när sidan visas (premieplaner, fakturor, utbetalningar och betalarkontot). Inget från API:t sparas.
- Demotjänsten, fas 3: låtsasbanken, PR #186: på `/bank` betalar en kund en faktura, för lite, för mycket, utan referens eller två gånger, som `fake`-adapterns avisering. Utbetalningar kommer till kontona. B3, B4 och B8 kontrollerar att banken och Petvold är överens.
- Demotjänsten, fas 3: kontrollerna för pengarna, PR #187: B1, B2 och B5–B7, bankens automatiska läge och knappar för Petvolds körningar. Testdatan har nu en kontoplan. Med 13 månaders testdata stämmer B1–B8.
- Demotjänsten, fas 4: guide för bolag, PR #188: åtta steg i `apps/demo/README.md` om hur en integration tar emot Petvolds händelser, från prenumeration och signatur till dubbletter, ordning och avstämning, med demotjänstens kod som exempel och en checklista.
- Fyra ögon för rollinställningen, PR #189: en ändring av roller och gränser föreslås och gäller när en annan administratör godkänner den. Godkännaren får inte ha en roll som ändras. `POST /v1/settings/roles/versions` är ersatt av `/v1/settings/roles/changes`. Migration 0071, ny token `dev-admin-2`.
- Gemensamma kontraktsdelar, PR #190: listor, felsvar och värdetyperna (`Date`, `DateTime`, `Market`, `Country`, `Currency`) är delade i båda kontrakten, och `lint:openapi` stoppar en kopia. 109 fält bytta, inget brytande. `Ref` blev ett beslut: ett id med prefix är referensen.
- ADR 0042, föreslagen, PR #191: planen för Autogiro, SEPA-autogiro och Swish direkt, byggd på Bankgirots publika manualer. Medgivanden i `payments`, en dragning per faktura, filer utan sigill som bolagets filöverföring sigillerar, och steg 7d–7h.
- Förnyelse med nytt pris, PR #192: var redan byggt med tariffen (ADR 0030). Ett test visar ett nytt åldersband vid förnyelsen (4 934 kr blir 6 072 kr), och dokumentationen som sa "samma premie tills tariffen finns" är rättad. Ingen ny prövning vid förnyelse, enligt ADR 0031.
- Scenarierna uppdaterade, PR #193: demotjänsten i förberedelserna och efter varje scenario, scenario 6 för pengarna och 7 för fyra ögon, och en ny mätning av vad som saknas i back office (23 av 198 operationer).
- Livförsäkring, steg F4a, PR #194 (ADR 0043): ett valfritt moment i produkten med belopp, åldersgränser, avtrappning och karens. Tariffen prissätter det (`lifeRates`), och policyn får ett livbelopp vid tecknande som följer med vid förnyelse tills djuret fyllt åldern. Migration 0072.
- Livförsäkring, steg F4b, PR #195: livskadan (`kind: life`) bedöms med skydd på dödsdagen, karens vid sjukdom och veterinärens bedömning vid avlivning. Ersättningen är beloppet gånger andelen för åldern, utan självrisk och utan att röra veterinärvårdens försäkringsbelopp. Migration 0073.
- Livförsäkring, steg F4c, PR #196: livet i back office: tecknandet, policyns sida, produkt- och tariffformulären, och registrering av en livskada med vattenfall. I demodatan tecknar en del unga hundar liv, och någon får en livskada.
- Livförsäkring, steg F4d, PR #197: livet tas bort, sänks, läggs till eller höjs under termen. En höjning har egen karens, och under den betalas det tidigare beloppet vid sjukdom. Policyns bild, förnyelsen och back office följer ändringarna. Migration 0074. Livförsäkringen (F4) är klar.
- Sökknappen på sidan Policyer, PR #198: i linje med fältet i stället för med hjälptexten.
- Demotjänstens kontroll S4, PR #199: `claim.decided` har livets underlag, och S4 räknar om livskadans ersättning och jämför beloppet med policyns livbelopp på dödsdagen.
- Autogiro, steg 7d (API), PR #200: ADR 0042 beslutad. Svenska bankdagar i `common`. Medgivanden med betalarnummer registreras, visas och makuleras med `/v1/mandates` (migration 0075, rättigheten `payments:mandates`).
- Typfel i medgivandenas API-test, PR #201: main var röd efter #200, som slogs ihop innan CI hade startat.
- Autogiro, steg 7d (back office), PR #202: partens sida visar medgivandena, och de registreras och makuleras där. Steg 7d är klart.
- Autogiro, steg 7e (filen), PR #203: Bankgirots Autogiro-format, dragningar per faktura och filen till Bankgirot med medgivanden, dragningar och makuleringar (`/v1/autogiro-files`, `/v1/collections`, migration 0076).
- Autogiro, steg 7e (betalsätt), PR #204: ett betalarkonto byter till autogiro med aktivt medgivande. Fakturan blir ett besked om dragningen, och `payments` drar den och makulerar vid betalning eller kreditering (migration 0077). Steg 7e är klart.
- Autogiro, steg 7f (rapporter), PR #205: medgivandeavisering, betalningsspecifikation och avvisade betalningar läses in (`/v1/autogiro-reports`). Medgivanden blir aktiva eller upphör, och dragningar blir inbetalningar eller misslyckas (`mandate.activated`, `mandate.ended`, `collection.failed`, migration 0078).
- Autogiro, steg 7f (återbetalning), PR #206: TK77 vänder inbetalningen (`payment.reversed`). `billing` öppnar fakturorna igen med negativa fördelningar, och `accounting` bokför tillbaka (migration 0079). Steg 7f är klart.
- Autogiro i demon, PR #207: kunder med Skatteverkets testpersoner skriver under medgivanden. Låtsasbanken läser Petvolds fil och svarar som Bankgirot, och demotjänstens kontroll A1 följer dragningarna.
- Betalsätt i back office, PR #208: betalarkontots sida byter mellan faktura och autogiro (med aktivt medgivande), och en faktura med autogiro visar sin dragning.
- En hel kull i ett anrop, PR #209: `POST /v1/litters/{id}/policies` ger en policy per valp hos uppfödaren, i en kullgrupp med grupprabatt. Allt kontrolleras först.
- Ändring i fel ordning, PR #210: en ändring före en senare ändring gäller fram till den, och den senare läggs om ovanpå och prissätts igen (`change.rebased`, tillägg i ADR 0006). Utan tariff ger det 409.
- ADR 0044 föreslagen, PR #211: självriskperioden bara med oavbrutet skydd, höjd självrisk inom en öppen period som inställning, och behandling över förnyelsen till året den började. Väntar på beslut.
- ADR 0044 beslutad, T1 och T2, PR #212: självriskperioden följer det obrutna skyddet (`coverKey`, migration 0080), och en behandling över förnyelsen regleras automatiskt när skyddet fortsätter (`policy.continues_during_treatment`).
- ADR 0044, T3, PR #213: `deductible.raiseInOpenPeriod` gör att en höjd fast självrisk vid förnyelsen ger mellanskillnaden en gång i en öppen period (migration 0081). ADR 0044 är byggd.
- ADR 0045 föreslagen, PR #214: generell prissättning med en katalog över uppgifter, egna fält, faktorer som tabeller och rabatter som regler med villkor. Väntar på beslut.

**Nästa steg**
1. Pröva demon på servern med `./reset.sh`, och scenarierna i [End-to-end-scenarier](end-to-end-scenario.md) för hand mot demotjänsten.
2. Pröva demon på servern efter `./reset.sh`, med scenario 6b för Autogiro. Sedan ADR 0045 när den är beslutad, P1 till P6, och därefter simuleringen av tariffer och prisvillkor.

**Öppet**
- Kanalerna måste skicka `acceptance` på `POST /v1/policies`. Det bryter mot äldre anrop, men inga kanaler finns i drift än.
- Gallringen känner till djur, policyer, ansökningar och skador. Innan den körs skarpt hos ett försäkringsbolag behöver bolaget bekräfta lagringstiderna och att inga andra system har relationer som Petvold inte känner till, till exempel betalningar (M5).
- Det sparas inte vem som slagit upp ett djur.
