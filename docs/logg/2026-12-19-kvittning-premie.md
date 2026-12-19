# Kvittning av obetald premie mot ersättning (PR #240)

**Datum:** 2026-12-19 **ADR:** 0040 punkt 8 **Moduler:** `billing`, `payments`, `accounting`, `catalog`, `webhooks`, `api`, back office

## Vad
Före en utbetalning till försäkringstagaren dras dennes obetalda, förfallna premie av från ersättningen (UTB-10). Det görs bara om marknaden tillåter det och produkten har `billing.offsetUnpaidPremium` påslaget. Fakturorna blir betalda, utbetalningen blir resten, och förklaringen till kunden visar kvittningen.

## Hur det fungerar
- **`payments.handleClaimEvent`** tar emot `claim.payout_ordered`. När mottagaren är försäkringstagaren frågar den porten `offsets.offsetPayout` (i `composition.ts` kopplad till `BillingService.offsetPayout`). Svaret drar den av från beloppet, och den sparar `offset` på utbetalningen. Tar kvittningen allt blir det ingen utbetalning.
- **`BillingService.offsetPayout`** kontrollerar marknadens regel (`BILLING_MARKET_RULES.SE.offsetUnpaidPremium`) och produktens inställning genom policyns senaste premieplan. Sedan anropar den `store.addPayoutOffset`. Den låser kontot med samma lås som inbetalningarna, läser reskontran och tar fakturorna i valutan med förfallodag före dagen och något öppet. Den fördelar med `allocatePayment`, den äldsta först, och sparar kvittningen med `premium.offset` och `invoice.paid` (`paidWith: payout-offset`) i samma transaktion. Därefter hävs uppsägningar för obetald premie med `voidPaidNotices`, som vid en betalning.
- **Reskontran** (`ledger` i minne och Postgres) räknar en kvittning som mottagna pengar och dess rader som fördelningar. Därför fungerar `invoiceBalances`, `accountBalance` och tillgodohavandet utan ändringar. En kvittning ger aldrig ett tillgodohavande, eftersom den bara tar det som är öppet.
- **Bokföringen:** `claim.payout_ordered` bokför hela ersättningen som skuld. `premium.offset` flyttar det kvittade beloppet från ersättningar att betala till premiefordran, och `payout.paid` betalar resten från banken.
- **Förklaringen:** `GET /v1/claims/{id}/decisions/{seq}/explanation` hämtar beslutets kvittningar från `billing` och lägger dem i `offsets`, med texten `payout.offset` ur `messages.ts`.

## Val och avvägningar
- **Kvittningen görs när utbetalningen skapas, inte när skadan beslutas.** Skademodulen förblir fri från premier, och kvittningen görs mot det som är förfallet när pengarna faktiskt ska ut. Den äldre tanken att lägga en rad i skadans utbetalningsorder skulle kräva en port från `claims` till `billing` och en ny kolumn på beslutet. Förklaringen visar ändå kvittningen, eftersom API:t hämtar den från `billing`.
- **Alla förfallna fakturor på försäkringstagarens konto, inte bara den här policyns.** En faktura kan omfatta flera policyer, och fordringarna finns mellan samma två parter. Inställningen läses från produkten för policyn som ersättningen gäller.
- **Bara när försäkringstagaren får pengarna.** En klinik med avtal om direktreglering är inte skyldig någon premie.
- **Ingen kvittning utan en adapter som betalar ut.** Då betalar bolagets eget system, och det får kvitta själv. Annars skulle Petvold markera fakturor som betalda medan hela ersättningen betalas ut någon annanstans.
- **Sverige tillåter det.** Källan är allmän svensk obligationsrätt: två fordringar mellan samma parter, av samma slag, får kvittas när motfordran har förfallit. Den står i `sources` i marknadens regler. Förvalet för produkter är ändå av, så att bolaget väljer det och skriver det i sina villkor.

## Att känna till
- Kvittningen görs en gång per utbetalningsorder. En ny order frågar igen.
- En faktura som skickats till inkasso hanteras inte särskilt (FL-04 i funktionslistan). Den kvittas som andra förfallna fakturor.
- Back office visar kvittningen på utbetalningen. Det finns ingen egen lista över kvittningar än, men `premium.offset` går till bolagets system.

## Filer
- `modules/billing/src/index.ts` (`offsetPayout`, `PayoutOffset`, marknadsregeln), `modules/billing/src/postgres.ts`, `db/migrations/0090_billing_payout_offset.sql`
- `modules/payments/src/index.ts`, `modules/payments/src/payouts.ts`, `modules/payments/src/postgres.ts`, `db/migrations/0091_payments_payout_offset.sql`
- `modules/accounting/src/index.ts`, `modules/webhooks/src/index.ts`, `modules/api/asyncapi.yaml`, `modules/api/openapi.yaml`
- `modules/api/src/app.ts` (förklaringen), `modules/api/src/messages.ts`, `modules/api/src/composition.ts`
- Tester: `modules/billing/test/payout-offsets.test.ts`, `modules/payments/test/payouts.test.ts`, `modules/accounting/test/rules.test.ts`, `modules/api/test/payout-offsets.test.ts`, sviterna för butikerna
