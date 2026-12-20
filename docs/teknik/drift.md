# Drift

Så körs Petvold i en installation (ADR 0010). En installation per försäkringsbolag, med en Postgres och en tjänsteroll per modul.

## Starta

```
npm start            # node --import tsx modules/api/src/server.ts
```

`server.ts` kopplar ihop alla moduler med kompositionsroten (`composition.ts`). Den lägger inte in exempeldata, och den läser aldrig `.env`. All konfiguration kommer från miljön.

## Avbildningar

`Dockerfile` har två mål (ADR 0041). CI bygger båda i varje PR och lägger dem i GitHubs register från `main`, märkta med commit och `main`:

| Mål | Avbildning | Vad |
| --- | --- | --- |
| `api` | `ghcr.io/antonaasvold/petvold-api` | Servern på port 8080, med en hälsokontroll mot `/health`. Har också migreringarna och dbmate. |
| `web` | `ghcr.io/antonaasvold/petvold-web` | Back office som statiska filer, serverade av Caddy på port 8080. Byggd utan OIDC och mot API:t på samma adress. |

```
docker build --target api -t petvold-api .
docker build --target web -t petvold-web .
# Migreringarna, som ägarrollen, före servern:
docker run --rm -e DATABASE_URL=postgres://… petvold-api node_modules/.bin/dbmate --wait --no-dump-schema up
```

- Avbildningen `api` kör som användaren `node` och har bara det som behövs vid körning. `tsx` och `dbmate` är därför vanliga beroenden i `package.json`.
- Back office i avbildningen `web` loggar in med dev-serverns token, eftersom den byggs utan `VITE_OIDC_ISSUER`. Den passar en demo bakom ett lösenord (ADR 0041). En installation hos ett bolag bygger sin egen med OIDC.

## Konfiguration

| Variabel | Krävs | Betyder |
| --- | --- | --- |
| `CLAIMS_DATABASE_URL`, `ACCESS_DATABASE_URL`, `DECISIONING_DATABASE_URL`, `CATALOG_DATABASE_URL`, `ANIMALS_DATABASE_URL`, `PARTIES_DATABASE_URL`, `POLICIES_DATABASE_URL`, `COMMUNICATIONS_DATABASE_URL`, `WEBHOOKS_DATABASE_URL`, `SCHEDULING_DATABASE_URL`, `BILLING_DATABASE_URL`, `PAYMENTS_DATABASE_URL`, `ACCOUNTING_DATABASE_URL`, `IMPORTS_DATABASE_URL` | Ja, alla | En databasadress per modul, med modulens egen tjänsteroll (ADR 0001) |
| `DOCUMENTS_DATABASE_URL` | Ja | Dokumentens uppgifter och länkar, med rollen `documents_service` (ADR 0038) |
| `PETVOLD_DOCUMENT_KEY` | Ja | Minst 32 slumpade byte i base64, till exempel från `openssl rand -base64 32`. Signerar dokumentens länkar. Byts den slutar alla länkar att fungera, men dokumenten finns kvar. |
| `PETVOLD_PUBLIC_URL` | Ja | Var länkarna öppnas, till exempel `https://petvold.bolaget.se`. Länken blir `{adress}/d/{token}`. |
| `PETVOLD_DOCUMENTS_BUCKET` | Ja | Arkivets hink i bolagets S3-lagring. Kryptering i vila och versionshantering ställs in i lagringen. |
| `PETVOLD_DOCUMENTS_S3_ENDPOINT`, `PETVOLD_DOCUMENTS_S3_REGION`, `PETVOLD_DOCUMENTS_S3_ACCESS_KEY`, `PETVOLD_DOCUMENTS_S3_SECRET_KEY` | Nej | Adressen till en S3-kompatibel lagring som inte är AWS, regionen (förval `eu-north-1`) och nycklarna. Utan nycklar används AWS SDK:s vanliga sätt, till exempel en roll. |
| `PETVOLD_GOTENBERG_URL` | Nej | Gotenberg på det interna nätet, till exempel `http://gotenberg:3000`. Behövs för att göra PDF av meddelanden och för inställningen `documentMaker: petvold` (ADR 0038). Kör Gotenberg utan nätåtkomst för Chromium, med samma flaggor som i `compose.yaml`. |
| `PETVOLD_VERSION` | Ja | Versionen som sparas med varje beslut (ADR 0018) |
| `PETVOLD_CLAIM_NUMBER_PREFIX` | Nej | Skadenumrets prefix per marknad, till exempel `SE=S,NO=N` (ADR 0036). Förval `S`. Ett prefix är versaler och siffror, högst åtta tecken. Ett felaktigt värde stoppar starten. |
| `PETVOLD_AUTH` | Nej | `jwt` (förval) eller `demo`. Med `demo` loggar man in med dev-serverns fasta token i stället för bolagets identitetstjänst, och `PETVOLD_AUTH_*` behövs inte (ADR 0041). Servern skriver en varning vid start, `/healthz` visar `"auth": "demo"` och API-sidan finns på `/docs`. Tokenen står i repot, så demoläget får bara användas bakom ett lösenord och aldrig med riktiga uppgifter. |
| `PETVOLD_AUTH_ISSUER` | Ja, utom med `PETVOLD_AUTH=demo` | Utfärdaren av tokens, till exempel bolagets identitetstjänst |
| `PETVOLD_AUTH_AUDIENCE` | Ja, utom med `PETVOLD_AUTH=demo` | Petvolds `aud` i tokens |
| `PETVOLD_AUTH_JWKS_URL` | Om utfärdaren saknar OpenID-konfiguration | Var de publika nycklarna finns. Annars läses de från `{issuer}/.well-known/openid-configuration`. |
| `PETVOLD_AUTH_ALGORITHMS` | Nej | Tillåtna algoritmer, förval `RS256,ES256`. Bara asymmetriska algoritmer godtas. |
| `PETVOLD_AUTH_ROLES_CLAIM`, `PETVOLD_AUTH_MARKETS_CLAIM`, `PETVOLD_AUTH_CLINIC_CLAIM`, `PETVOLD_AUTH_POLICIES_CLAIM`, `PETVOLD_AUTH_PARTY_CLAIM` | Nej | Var i token roller, marknader, klinik, försäkringar och kundens part finns. Förval `roles`, `petvold_markets`, `petvold_clinic_id`, `petvold_policy_ids` och `petvold_party_id`. Inloggningsnivån läses alltid från `acr`. |
| `PETVOLD_CUSTOMER_WRITE_ACR` | Nej | De `acr`-värden en kund måste ha loggat in med för att ändra något (ADR 0048), kommaseparerat, till exempel nivån för BankID. Förval ingen kontroll. |
| `PETVOLD_WEBHOOK_KEY` | Ja | 32 slumpade byte i base64, till exempel från `openssl rand -base64 32`. Krypterar hemligheterna för webhooks (ADR 0033). Förvara den som en hemlighet. Om den byts kan sparade hemligheter inte läsas, och varje prenumeration behöver en ny hemlighet. |
| `PETVOLD_WEBHOOK_ALLOW_HOSTS` | Nej | Värdar som en webhook får peka på fast de är lokala eller använder `http`, kommaseparerat. Förval inga. |
| `PETVOLD_AUTOGIRO_CUSTOMER_NUMBER`, `PETVOLD_AUTOGIRO_BANKGIRO` | Nej | Bolagets kundnummer (högst 6 siffror) och bankgironummer hos Bankgirot, för Autogiro (ADR 0042). Båda eller inget. Utan dem görs ingen fil till Bankgirot. Dev-servern har påhittade värden. |
| `PETVOLD_NEW_PAYEE_HOLD_DAYS` | Nej | Dagar som nya betaluppgifter spärrar en utbetalning tills en annan person släpper den (ADR 0040). Förval 0, ingen spärr. |
| `PETVOLD_BANK_FILE_ACCOUNTS` | Nej | Bolagets konton som bankens `camt.054` läses in för (ADR 0040, punkt 12): marknad, valuta och kontot som banken skriver det, till exempel `SE:SEK:5050-1055,FI:EUR:FI2112345600000785`. Utan den tar `POST /v1/payment-files` inga filer. |
| `PETVOLD_STRIPE_SECRET_KEY`, `PETVOLD_STRIPE_WEBHOOK_SECRET`, `PETVOLD_STRIPE_MARKETS` | Nej | Stripe Checkout för kort och Swish (ADR 0040, punkt 12): den hemliga nyckeln (`sk_test_…` eller `sk_live_…`), hemligheten för webhooks (`whsec_…`) och marknaderna (förval `SE:SEK`). Båda nycklarna krävs. Stripes webhook pekar på `POST /provider-notifications/stripe` med händelserna `checkout.session.completed` och `checkout.session.async_payment_succeeded`. |
| `PETVOLD_BANK_FILE_DEBTOR_NAME` | Nej | Bolagets namn som avsändare i utbetalningsfilen `pain.001`. Utan det tar bankfilerna bara emot inbetalningar, och utbetalningarna går till en annan adapter. |
| `PETVOLD_FAKE_BANK_SECRET`, `PETVOLD_FAKE_BANK_MARKETS` | Nej | Låtsasbanken för en demo (ADR 0017): hemligheten (`whsec_` och base64) som banken signerar med, och marknaderna, till exempel `SE:SEK,FI:EUR` (förval `SE:SEK`). Utan hemligheten finns ingen låtsasbank. Aldrig i en installation med riktiga pengar. |
| `PORT` | Nej | Förval 8080 |
| `PETVOLD_CORS_ORIGINS` | Om ett gränssnitt i webbläsaren anropar API:t från en annan adress | Tillåtna ursprung, kommaseparerat, till exempel `https://portal.bolaget.se`. Varje värde måste vara ett exakt ursprung. `*` godtas inte. Förval inga. |

Om något som krävs saknas stoppar servern direkt med en lista.

## Inloggning

Petvold lagrar inga användare (ADR 0016). Varje anrop har en access token (JWT, RFC 9068) från bolagets identitetstjänst. Den kontrolleras mot:
- utfärdarens publika nycklar (JWKS), som hämtas och cachas
- `iss`, `aud` och `exp`, med 30 sekunders marginal för klockskillnad
- en tillåten algoritm. Symmetriska algoritmer och `none` godtas aldrig (RFC 8725).

Ur token läses `sub` (vem), roller, marknader (en lista eller `*`), och för roller som är bundna, kliniken eller försäkringarna. Rollerna översätts till rättigheter med installationens rollinställning (ADR 0020). En ogiltig token ger `401`.

**Exempel på token från en handläggare:**

```json
{ "iss": "https://login.bolaget.se/", "aud": "petvold", "sub": "anna.handlaggare",
  "roles": ["handler"], "petvold_markets": ["SE"], "exp": 1794700000 }
```

## Databasen

- **Migreringar** körs före start med dbmate, som ägarrollen (`npm run db:migrate`, eller avbildningen `api` som ovan). Tjänsterollerna kan inte ändra schemat.
- **Tjänsteroller** skapas av installationen, till exempel med CloudNativePG `spec.managed.roles`. Lokalt skapas de av `db/init/`. Rollen måste finnas innan migreringen som ger den rättigheter körs. Migration 0031 kräver till exempel `communications_service`, migration 0050 kräver `billing_service`, migration 0054 kräver `payments_service` och migration 0064 kräver `accounting_service`.
- **Efter en återställning** från säkerhetskopia körs `npm run erasures:reapply` innan servern startar (ADR 0028). Med `PAYMENTS_DATABASE_URL` raderas betaluppgifterna igen för de anonymiserade parterna. Med `POLICIES_DATABASE_URL` raderas de parternas offerter igen (ADR 0047). Med `DOCUMENTS_DATABASE_URL` och `PETVOLD_DOCUMENTS_BUCKET` tas dokumentens filer bort igen, också filerna till alla raderade offerter.
- **Efter en uppgradering** visar `npm run roles:sync` nya standardroller, och `-- --apply` sparar dem (ADR 0020).

## Händelser

Varje modul skriver sina händelser i en egen outbox i samma transaktion som ändringen (ADR 0008). Reläet (`relay.ts`) körs i servern varje sekund:
- **Ordning och leverans.** Händelser levereras i ordning per outbox. En händelse markeras som publicerad först när den har levererats, så leveransen sker minst en gång. Mottagarna tål upprepning.
- **Omförsök.** En händelse som inte går att leverera försöker igen med växande paus: 1, 2, 4 sekunder och så vidare, upp till 5 minuter. Under tiden väntar resten av samma outbox.
- **Död kö.** Efter 10 försök blir händelsen en **död bokstav**. Den loggas och ligger kvar opublicerad i outboxen, men hoppas över så att resten kan flöda. Den sparas i `scheduling.relay_dead_letter` och finns kvar efter en omstart, tills någon skickar den igen (ADR 0037). `/healthz` visar antalet.
- **Mottagare i dag:** djurregistrets händelser blir förslag i policymodulen, policymodulens ersatta versioner ger omprövning i skademotorn, och skademotorns händelser loggas.

**Flera servrar.** En server i taget är reläet (ADR 0037). Den håller lånet `relay` i `scheduling.lease` och förnyar det varje runda. De andra väntar och tar över när lånet går ut, efter 30 sekunder, eller direkt när servern stängs i ordning. Ordningen per outbox hålls därför också med flera servrar. Webhook-arbetaren klarar redan flera servrar med `for update skip locked`.

## Hälsa och avstängning

- **`GET /healthz`** finns utanför kontraktet och kräver ingen inloggning:
  - `200` med `{"status":"ok"}` när alla databaser svarar
  - `{"status":"degraded"}` när det finns döda bokstäver
  - `relay` är `leading` på den server som är reläet och `standby` på de andra
  - `jobs` listar körningar som misslyckats, är mer än en timme sena eller är pausade, och de gör också `status` till `degraded` (ADR 0037)
  - `503` när en databas, dokumentarkivet eller Gotenberg inte svarar
- **SIGTERM och SIGINT:** servern slutar ta emot anrop, stoppar reläet efter pågående runda och stänger databasanslutningarna.

## Schemalagda körningar

Servern kör dem själv varje dag per marknad, en server i taget, och sparar historiken (ADR 0037, se [Körningar](../funktion/korningar.md)). Ingen schemaläggare utanför Petvold behövs.

| Körning | Förval (marknadens tid) | Samma körning som anropet |
| --- | --- | --- |
| Utgång av ansökningar | 01:00 | `POST /v1/application-expiry-runs` |
| Överlåtelser som löpt ut | 01:15 | `POST /v1/policy-proposal-expiry-runs` |
| Utgång av offerter | 01:20 | `POST /v1/offer-expiry-runs` |
| Förnyelse | 02:00 | `POST /v1/renewal-runs` |
| Gallring | 03:00 | `POST /v1/retention-runs` |
| Påminnelse och utgång av kompletteringar | 06:00 | – (bara "Kör nu" under `/v1/jobs`) |

Anropen finns kvar för den som vill starta en körning utifrån, med en token för rollen `renewal-job` eller `retention-job`.
