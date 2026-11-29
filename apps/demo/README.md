# Petvold Demo

Tjänsten som spelar försäkringsbolagets andra system i demon: den tar emot Petvolds händelser som webhooks, kontrollerar signaturen, visar dem och kontrollerar att de stämmer. Den körs aldrig i drift. Specen och läget finns i [Demotjänsten](../../docs/teknik/demotjanst.md).

```
npm run dev:up                    # Postgres
npm run dev                       # Petvold på :8787
npm run dev -w @petvold/demo      # demotjänsten på :8790
```

Tjänsten använder bara Petvolds publika kontrakt: API:t och webhooks. Den har en egen databas, `petvold_demo`, och importerar ingen kod från Petvolds moduler. Typerna genereras från `modules/api/openapi.yaml` med `npm run types -w @petvold/demo`.

| Fil | Gör |
| --- | --- |
| `src/subscription.ts` | Hittar, skapar eller byter hemlighet på prenumerationen |
| `src/signature.ts` | Kontrollerar signaturen enligt Standard Webhooks |
| `src/app.ts` | Mottagaren på `/webhooks/petvold` och sidorna: översikten `/`, händelserna `/events`, kontrollerna `/checks` och avvisade `/rejected` |
| `src/checks.ts` | Kontrollerna H1–M1, rena funktioner över de mottagna händelserna |
| `src/objects.ts`, `src/object-views.ts` | En policy, en skada och en kund ur händelserna, och deras sidor `/policies/{id}`, `/claims/{id}` och `/parties/{id}` |
| `src/bank.ts`, `src/bank-views.ts`, `src/bank-checks.ts` | Låtsasbanken på `/bank`: kundens handlingar, kontona, automatiskt läge och kontrollerna B3, B4 och B8 |
| `src/money-checks.ts` | Kontrollerna B1, B2 och B5–B7: premieplaner, fakturor, obetald premie, återbetalningar och dagsavslut |
| `src/petvold.ts` | Anropen till Petvolds API: prenumerationen och det sidorna läser |
| `src/store.ts`, `src/postgres.ts` | Lagringen i minnet och i Postgres |
| `src/views.ts`, `src/texts-sv.ts` | Sidorna och deras svenska texter |

## Guide: ta emot Petvolds händelser

För den som bygger ett försäkringsbolags integration mot Petvold. Demotjänsten är ett fungerande exempel, och varje steg nedan pekar på koden. Det som gäller för alla mottagare står i [Webhooks](../../docs/funktion/webhooks.md), och varför Petvold skickar händelser som det gör står i ADR 0033.

### 1. Prenumerera, och spara hemligheten

`POST /v1/webhook-subscriptions` med en token som har `webhooks:manage` anger adressen och vilka händelser och marknader integrationen vill ha. Svaret innehåller hemligheten (`whsec_…`) en enda gång. Spara den som en hemlighet, aldrig i en logg.

```json
{ "url": "https://integration.example.com/webhooks/petvold", "eventTypes": ["policy.*", "claim.decided"], "markets": ["SE"] }
```

- **Gör det idempotent vid start.** `src/subscription.ts` letar först upp prenumerationen på sin egen adress.
  - Finns den inte, skapas den.
  - Saknar tjänsten hemligheten, byts den med `POST /v1/webhook-subscriptions/{id}/secret-rotations`. Den gamla gäller i 24 timmar till.
  - Är prenumerationen avstängd, aktiveras den med `PUT` och `status: active`.
- **Begränsa vad som tas emot.** Demon tar emot allt (`*`), men en integration bör bara ta emot det den använder.

### 2. Kontrollera signaturen före allt annat

Varje anrop har rubrikerna `webhook-id`, `webhook-timestamp` och `webhook-signature` enligt [Standard Webhooks](https://www.standardwebhooks.com). Signaturen är HMAC-SHA256 av `id.tidsstämpel.innehåll`, med hemlighetens byte efter `whsec_`. `src/signature.ts` gör det på under 50 rader. Ett färdigt bibliotek för Standard Webhooks fungerar lika bra.

```ts
const problem = verify(secret, { id, timestamp, signature }, rawBody, nowSeconds);
if (problem) return c.json({ title: 'The signature does not hold', detail: problem }, 401);
```

- **Rått innehåll.** Signaturen gäller innehållet som det kom, byte för byte. Kontrollera den innan JSON läses.
- **Två signaturer.** Medan hemligheten byts kan rubriken ha två signaturer med mellanslag mellan. En som stämmer räcker.
- **Konstant tid.** Jämför med `timingSafeEqual`, inte `===`.
- **Tidsstämpeln.** Avvisa en tidsstämpel som är mer än fem minuter fel. Annars kan ett gammalt anrop spelas upp igen.

### 3. Spara först, svara direkt, tolka sedan

Mottagaren i `src/app.ts` gör så lite som möjligt innan den svarar:
1. Signaturen kontrolleras.
2. Innehållet läses som CloudEvent.
3. Händelsen sparas som den kom, och mottagaren svarar `204`.

Allt annat sker efteråt, till exempel kontrollerna och sidorna. Petvold väntar högst 15 sekunder på svaret, och ett fel i tolkningen ska inte få Petvold att skicka igen.

| Läge | Svar | Varför |
| --- | --- | --- |
| Sparad | `2xx` | Petvold är klar med händelsen |
| Fel signatur eller gammal tidsstämpel | `401` | Avvisas, och sparas för sig med skälet (sidan Avvisade) |
| Tjänsten har inte hemligheten än | `503` | Petvold försöker igen efter fem sekunder |
| Fel hos mottagaren | `5xx` | Petvold försöker igen i upp till tre dygn |
| Integrationen ska aldrig mer ha något | `410` | Petvold stänger av prenumerationen |

### 4. Räkna med dubbletter

Petvold lovar att leverera minst en gång, inte exakt en gång. Om svaret inte kommer fram skickas samma händelse igen, med samma `id` (och `webhook-id`). Spara därför på `id`, och låt en upprepning bli ett anrop till i stället för en ny händelse. `src/postgres.ts` gör det i en transaktion:

```sql
insert into event (id, type, …) values ($1, $2, …) on conflict (id) do nothing;
insert into delivery (webhook_id, event_id, …) values ($1, $2, …);
```

Knappen **Tappa nästa svar** på sidan Händelser visar hur det går till: händelsen sparas, men Petvold får `500` och skickar den igen.

### 5. Räkna inte med ordningen

Petvold lovar ingen ordning mellan händelser. `time` är när det hände, och `sequence` är platsen i modulens utkorg, som bara går att jämföra inom samma `source`. `compareEvents` i `src/checks.ts` ordnar på samma sätt som Petvold gjorde händelserna:
1. efter `time`
2. inom samma källa efter `sequence`
3. sist efter mottagningen

En händelse som kommer före sin orsak, till exempel ett beslut före anmälan, ska därför vänta, inte ge fel.

### 6. Hämta detaljerna när de behövs

Händelserna är tunna: id:n, belopp, datum och koder, men inga namn eller kontonummer. Behöver integrationen mer, läser den resten från API:t med en egen token. Det gör sidorna för policy, skada och kund i `src/petvold.ts`. Spara inte svaren om de inte behövs, så samlar integrationen inga personuppgifter i onödan.

### 7. Stäm av

En integration som räknar med att något följer på något annat bör kontrollera det, eftersom ett fel annars syns först hos kunden. Kontrollerna i `src/checks.ts`, `src/bank-checks.ts` och `src/money-checks.ts` är exempel på avstämningar:
- en utbetalningsorder ska betalas ut en gång
- ett meddelande ska skickas senast sista dagen
- en faktura ska summera till sina rader

Kontrollerna är rena funktioner över de sparade händelserna och testas med händelser skrivna för hand.

### 8. När något har gått fel

- **Händelser som inte kom fram:** `GET /v1/webhook-deliveries?status=dead` listar de händelser Petvold gett upp efter tre dygn. `POST /v1/webhook-subscriptions/{id}/delivery-retries` skickar alla igen när integrationen fungerar.
- **En avstängd prenumeration:** efter fem dygn utan lyckat svar stänger Petvold av prenumerationen och anger skälet i `disabledReason`. Den aktiveras med `PUT` och `status: active`, som i steg 1.
- **Gallring:** innehållet i en levererad eller död händelse tas bort efter 30 dagar. En integration som har varit nere längre än så får läsa resten från API:t.

### Checklista

- [ ] Hemligheten sparas som en hemlighet och kan bytas utan att händelser tappas.
- [ ] Signaturen kontrolleras på det råa innehållet, i konstant tid, och tidsstämpeln är högst fem minuter fel.
- [ ] Händelsen sparas på `id` innan mottagaren svarar `2xx`. En upprepning blir ingen ny händelse.
- [ ] Ingen logik räknar med att händelserna kommer i ordning.
- [ ] Personuppgifter hämtas från API:t när de behövs och sparas inte i onödan.
- [ ] Döda händelser och en avstängd prenumeration syns för någon som kan göra något åt dem.

