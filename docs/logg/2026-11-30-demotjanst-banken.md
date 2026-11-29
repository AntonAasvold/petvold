# Demotjänsten, fas 3: låtsasbanken (PR #186)

**Datum:** 2026-11-30 **ADR:** 0017, 0040, 0041 **Moduler:** `apps/demo`, `deploy/demo`

## Vad
Demotjänsten spelar nu kundernas bank på `/bank`:
- **Fakturorna:** banken listar de obetalda fakturorna i Petvold.
- **Kundens handlingar:** för varje faktura kan kunden betala, betala för lite, för mycket, utan referens eller två gånger. Inbetalningen går till Petvold som `fake`-adapterns signerade avisering.
- **Kontona:** utbetalningar från Petvold kommer till kundens eller klinikens konto.
- **Kontrollerna:** B3, B4 och B8 kontrollerar att pengarna kommer fram och att banken och Petvold är överens.

## Hur det fungerar
- **En knapp** postar till `/bank/pay` med fakturans id och handlingen.
  1. Tjänsten läser fakturan med `GET /v1/invoices/{id}`.
  2. Den gör inbetalningarna (`makePayments`), sparar dem i `bank_payment` och skickar dem i en avisering till `POST /provider-notifications/fake`, signerad som Standard Webhooks (`send`).
  3. Petvolds svar sparas på inbetalningarna.
- **Kontona** (`accounts`) räknas fram: startsaldot, minus de inbetalningar Petvold tog emot, plus `payout.paid` till kunden eller kliniken. Bolagets konto får det omvända.
- **Kontrollerna** (`src/bank-checks.ts`) körs tillsammans med de andra. De läser Petvolds inbetalningar, inbetalningarna i billing och utbetalningarna med `DEMO_READ_TOKEN`.
  - **B3** följer varje inbetalning genom Petvold: `providerRef`, `payment.succeeded` och billing. En hel inbetalning med referensen ska ge `invoice.paid`.
  - **B4** följer varje `claim.payout_ordered` till exakt en `payout.paid` med samma belopp.
  - **B8** jämför varje inbetalning och utbetalning mellan banken och Petvold.

## Val och avvägningar
- **Saldot räknas fram i stället för att sparas.** Bankens egna inbetalningar och händelserna räcker, och ett sparat saldo skulle kunna komma i otakt med dem.
- **Testdatans inbetalningar räknas inte in.** De gjordes av testdatans egen bank. Inget i händelserna säger vilken bank en inbetalning kom från, så banken skulle få gissa. Sidan säger det, och bolagets saldo kan bli negativt.
- **En inbetalning som Petvold nekar** (till exempel `401`) har aldrig lämnat kontot. B3 stämmer inte för den.
- **B8 per post, inte per summa.** En skillnad pekar då ut rätt inbetalning eller utbetalning.
- **En order som inte betalats ut väntar utan gräns** (B4). Den kan vänta på kundens betaluppgifter eller på någon som släpper den, och det är en person som gör det, inte Petvold.

## Att känna till
- **Prövat mot testdatan för sex månader** med Petvold i samma process. Fem obetalda fakturor fick var sin handling:

  | Handling | Fakturan efteråt |
  | --- | --- |
  | Betala | betald |
  | För lite | delvis betald |
  | För mycket | betald |
  | Utan referens | obetald, och inbetalningen hamnade bland de okopplade |
  | Två gånger | betald |

  B3 stämde för alla sex inbetalningar, och B8 för 35 inbetalningar och utbetalningar. B4 väntade på två ordrar från exempeldatan sista dagen.
- **Lokalt** behöver `dev-all` ekonomirollerna. En dev-databas från före dem behöver `npm run roles:sync -- --apply`. Den behöver också fakturor, och dev-data från före faktureringen har inga premieplaner, så banken har inget att betala där förrän efter `npm run dev:reset`.
- **Compose** ger tjänsten `DEMO_BANK_SECRET` från `PETVOLD_FAKE_BANK_SECRET`.

## Filer
- `apps/demo/src/bank.ts`, `bank-checks.ts` och `bank-views.ts` (nya), `app.ts`, `checks.ts`, `config.ts`, `object-views.ts`, `petvold.ts`, `postgres.ts`, `server.ts`, `store.ts`, `texts-sv.ts`, `views.ts`, `demo.css`, `README.md`
- `apps/demo/db/migrations/20261130000000_bank.sql` (ny)
- `apps/demo/test/bank.test.ts` (ny), `test/objects.test.ts`, `test-db/postgres.test.ts`
- `deploy/demo/compose.yaml`
- `docs/teknik/demotjanst.md`, `docs/teknik/demo.md`, `docs/roadmap.md`
