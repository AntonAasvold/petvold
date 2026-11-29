# Demotjänsten, fas 2: kontrollerna och översikten (PR #184)

**Datum:** 2026-11-29 **ADR:** 0019, 0032, 0033, 0040, 0041 **Moduler:** `apps/demo`, testdatan i `modules/api`

## Vad
Demotjänsten kontrollerar nu händelserna, inte bara visar dem. Startsidan säger "Allt stämmer" eller listar det som inte stämmer, med länk till objektet i demon och i back office. Sidan Kontroller visar de tolv kontrollerna H1–M1 med status och objekten som väntar eller inte stämmer. Listan över händelser har flyttat till `/events`.

## Hur det fungerar
- **`src/checks.ts`** är en ren funktion, `runChecks`, från alla mottagna händelser, de avvisade anrop som inte kvitterats och tiden till ett resultat per kontroll. Varje fynd har objektet, `waiting` eller `fail`, ett skäl som kod med värden, och händelsen som visar det.
- **Ordningen** sätts först (`compareEvents`): `time`, sedan `sequence` inom samma källa, sedan mottagningen. Kontrollerna går sedan igenom varje policy, skada och meddelande i den ordningen.
- **Policyerna** (P2–P5) bygger terminerna ur `policy.issued` och `policy.renewed`, lägger till höjningar från `policy.changed`, och följer försäkringstagaren genom `policy.transferred`.
- **Skadorna** (S1–S3) sorterar besluten på `seq` och jämför varje ändring av ersättningen med ordern eller sänkningen för samma `decisionId`.
- **`src/app.ts`** kör kontrollerna när en sida visas, och återanvänder resultatet i 30 sekunder om inget kommit in. Lagringen har fått `all()`, och översikten och kontrollerna uppdateras med samma server-sent events som listan, och var 30:e sekund så att en tidsgräns som gått ut syns.
- **Skälen** är koder i koden och text i `src/texts-sv.ts`, så att koden förblir på engelska.
- **Testdatan** (`modules/api/src/demo-data.ts`) har fått bolagets dokumentsystem: varje dag rapporteras meddelandena som väntar som skickade, dagen efter att de gjordes eller samma dag om det är sista dagen.

## Val och avvägningar
- **Inget sparat resultat.** Specen hade en tabell `check_result`. Kontrollerna över 8 400 händelser tar omkring 20 ms, så de räknas om i stället. Det blir inget som kan bli inaktuellt, och en ändrad kontroll gäller direkt för all historik.
- **Tidsgränsen räknas från mottagningen**, inte från händelsens `time`. Historiken efter `reset.sh` kommer flera månader efter att den hände, och då skulle varje fynd stämma inte direkt i stället för att vänta på nästa händelse.
- **Ett öppet förslag väntar utan gräns** (S2), och ett meddelande väntar till sin sista dag (M1). Båda väntar på en person, inte på Petvold, och är inget fel förrän tiden gått ut. Översikten säger då "Allt stämmer" och visar hur många som väntar.
- **S3 omfattar sänkningar.** Specen sa att en sänkning inte ger något, men sedan återkraven (PR #170) ger den `claim.payout_reduced`. Kontrollen kräver nu exakt en med skillnaden.
- **Dubbletter jämförs med en hash** av händelsen med sorterade nycklar, inte av den råa texten, så att samma händelse med andra mellanslag eller annan ordning inte blir ett fel.
- **Avvisade anrop kvitteras.** Ett prov med fel signatur skulle annars göra att översikten aldrig mer sa "Allt stämmer". Kvitteringen sparar det högsta id:t som är sett, och listan finns kvar.
- **Testdatan skickar meddelandena.** Utan det stod alla 670 meddelanden som inte skickade. Det var sant för Petvold, men inte för ett bolag, vars dokumentsystem skickar dem. Utskicket använder kanalen och ett påhittat dokument-id. Exempeldatan för Bella och de andra flyttade till 17:00, efter utskicken, så att klockan inte går bakåt.

## Att känna till
- **Prövat mot testdatan:** ett skript körde `runDemo` i minnet med demotjänsten som mottagare i samma process (`webhooks.transport`). Sex månader (3 200 händelser) och tretton månader (8 400, med förnyelser) gav inga fel. Det som väntade var förslag på attest och meddelanden från sista dagen.
- **Testdatan har inga ägarbyten,** så P5 prövas bara i testerna.
- **I demon på servern** gör ingen utskicken efter att testdatan körts. Meddelandena från sista dagen blir sena efter sin sista dag, om ingen skickar dem i back office med `dev-documents`. Det är rätt utfall.
- **Migration** `20261129000000_delivery_hash.sql` lägger till `body_sha256` på `delivery`. Äldre anrop saknar den och räknas som samma innehåll.

## Filer
- `apps/demo/src/checks.ts` (ny), `app.ts`, `views.ts`, `store.ts`, `postgres.ts`, `cloud-event.ts`, `config.ts`, `server.ts`, `texts-sv.ts`, `demo.css`
- `apps/demo/db/migrations/20261129000000_delivery_hash.sql` (ny)
- `apps/demo/test/checks.test.ts` (ny), `test/receiver.test.ts`, `test-db/postgres.test.ts`
- `modules/api/src/demo-data.ts`, `modules/api/test/demo-data.test.ts`
- `docs/teknik/demotjanst.md`, `docs/teknik/demo.md`, `docs/roadmap.md`
