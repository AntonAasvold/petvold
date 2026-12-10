# Back office: hur den är byggd

Appen ligger i `apps/backoffice` (ADR 0035). Den är byggd med Lit 3, Web Awesome 3 (bara kärnan, MIT), Vite och TypeScript. Den byggs till statiska filer och pratar bara med API:t.

## Delar

| Fil | Gör |
| --- | --- |
| `src/main.ts` | Laddar Web Awesomes stilar och ikoner, väljer språk och session, och startar `<pv-app>` |
| `src/components/app-shell.ts` | `<pv-app>`: inloggning, `GET /v1/me`, toppraden och menyn enligt designsystemet med grupprubriker och Ny försäkring, routing och menyns räknare |
| `src/styles/pv-components.ts` | `design/components.css` som en Lit-stilmall (`?inline` och `unsafeCSS`), så att en komponent kan använda `pv-`-klasserna i sin shadow DOM. Filen i `design/` är den enda källan. |
| `src/components/data-grid.ts` | `<pv-data-grid>`: tabellen under varje lista |
| `src/views/` | En vy per sida: `login-view`, `claims-queue` och `claim-detail`. `labels.ts` översätter koder. |
| `src/api/schema.d.ts` | Typerna, genererade från `modules/api/openapi.yaml` med `npm run ui:types`. Den är incheckad, och CI stoppar om den avviker. |
| `src/api/client.ts` | openapi-fetch med token och `Accept-Language`. `unwrap` ger data eller ett problem (RFC 9457). |
| `src/auth.ts` | `devSession` med dev-serverns tokens, och `oidcSession` med oidc-client-ts (PKCE, token bara i minnet) |
| `src/components/pv-date.ts`, `src/components/pv-date-styles.ts`, `src/date-logic.ts` | `<pv-date>`: datumfält med kalender, Vaadins datumväljare (Apache-2.0) med Petvolds utseende. Se [Designsystemet](designsystem.md#datum). Vaadins användningsstatistik byts ut i `vite.config.ts` (`NO_USAGE_STATISTICS`). |
| `src/i18n.ts`, `src/locales/sv.ts` | `@lit/localize` i körläge. Engelskan står i koden med ett id per text, och svenskan i `sv.ts`. Web Awesomes egen svenska laddas också. |
| `src/permissions.ts` | Menyns avsnitt med rättigheter och den kö varje räknare läser (`count`). `countLabel` gör en sida till "3" eller "100+". |
| `src/components/waterfall.ts` | `<pv-waterfall .calculation currency>`: beräkningen som rader med `.pv-wf__*` från `design/components.css`, inlästa med `pvComponents`. En container query (`container: waterfall / inline-size`) lägger stapeln på en egen rad när komponenten är smalare än 520 px, oavsett skärmens bredd. Stegen kommer från `waterfallSteps` i `src/waterfall.ts`. |
| `src/waterfall.ts` | `waterfallSteps(calc)`: fakturerat, avdragen som inte är noll, taket mot försäkringsbeloppet och ersättningen. Varje steg har `from` och `to` i procent av det fakturerade beloppet, så att avdraget ritas där det faller. Ren och testad. |
| `src/components/event-log.ts` | `<pv-event-log heading .entries>`: allmän logg på `--panel-inverse` med `.pv-log__*`, nyast först. En post har märke (`solid`, `pending` eller `sim`), tid i ISO-ordning (`formatLogTime`), en rad, status och en valfri knapp. |
| `src/history.ts` | `claimHistory`: ärendets händelser från ärendet, besluten, förslagen och begärandena om prövning, med samma namn som API:t och webhooks använder. Ren och testad. |
| `src/decide.ts`, avslut | `mayClose` (återkallelse med `claims:register`, avvisning med `claims:decide`, bara före ett beslut) och `closureProblems`. `claimStatus` sätter ett stängt ärende först. |
| `src/decide.ts` | `needsReason` (avslag och avvikelse kräver motivering) och `routingLines`, som sätter ihop skälen från `routing` med texten från regeln som skickade ärendet. |
| `src/format.ts`, `grid-keys.ts`, `pager.ts`, `permissions.ts`, `decide.ts` | Ren logik utan webbläsare: formatering, tangentbord, sidindelning med markör, menyer, och vad ett beslut kräver och vem som får göra vad. Testas med `node:test`. |
| `src/views/erasures-view.ts`, `erasure-detail.ts` | Kön för radering (ADR 0028) med fyra ögon. Logiken finns i `src/erasure-logic.ts` (`mayApprove`, `mayReject`, `rejectionProblems`, `rejectionBody`). |
| `src/views/group-detail.ts` | Kull- och hushållsgrupper (ADR 0007): medlemmar, lägga till och avsluta. Partens sida listar och skapar grupper. |
| `src/views/policy-issue.ts`, `src/components/policy-actions.ts` | Ny försäkring (ADR 0029, 0031), steg för steg: prisjämförelse för produktversionerna som säljs (`GET /v1/product-versions?onSale=`, ett `POST /v1/quotes` per produkt, med ett djur som inte är registrerat och postnumret), kunden och djuret som hittas eller registreras (`POST /v1/parties/searches`, `POST /v1/parties`, `POST /v1/animals`) och kundens godkännande. Stegen, vad varje steg saknar och prisanropet finns i `src/sales-logic.ts` (`stepsFor`, `stepProblems`, `firstOpen`, `salesQuoteBody`). Bara det senaste prisanropet räknas, så ett äldre svar skriver inte över ett nyare. `policy-actions.ts` har åtgärderna på policyns sida: ändra, säga upp, ångra uppsägningen och förnya. Hälsofrågorna hämtas med `GET /v1/application-questions` och skickas som en ansökan. Logiken finns i `src/policy-form.ts` (`answersFor`, `answerProblems`, `applicationBody`, `issueProblems`, `issueBody`, `cancelProblems`, `cancelBody`, `changeProblems`, `changeBody`, `reversibleCancellation`). |
| `src/views/animals-view.ts`, `animal-register.ts`, `animal-detail.ts`, `litter-register.ts`, `litter-detail.ts` | Djur och kullar (ADR 0024, 0027): sök, registrera, djurets sida med rättelse, nummer, ägarbyte, policyer och historik, och kullar. Fälten finns i `src/components/animal-fields.ts`. Logiken finns i `src/animal-logic.ts` (`animalProblems`, `registerAnimalBody`, `correctionBody`, `transferProblems`, `ownerOn`, `litterProblems`, `litterBody`). Art, ras och kön läses en gång per språk med `loadReferences` i `src/reference.ts`. |
| `src/views/parties-view.ts`, `party-register.ts`, `party-detail.ts` | Parter (ADR 0026): sök med nummer i sökningens innehåll (`POST /v1/parties/searches`), registrera, och partens sida med uppgifter, nummer, policyer, ändring, begäran om radering och historiken i `<pv-event-log>`. Fälten finns i `src/components/party-fields.ts`, en funktion som ritar i vyns egen shadow DOM. Logiken finns i `src/party-logic.ts` (`partyProblems`, `registerBody`, `changeBody`, `partyToForm`, `displayName`). |
| `src/views/jobs-view.ts`, `src/views/job-detail.ts` | `<pv-jobs>` och `<pv-job-detail>` (ADR 0037): körningarna per marknad med senaste och nästa körning, reläets döda poster med "Skicka igen", och per körning historiken, "Kör nu", paus och spåret i `<pv-event-log>`. Logiken finns i `src/jobs-logic.ts` (`jobRows`, `resultLine`, `isLate`, `controlProblems`). |
| `src/views/claim-register.ts` | `<pv-claim-register>` på `/claims/new` (`?policy=` fyller i policyn). Hämtar policyn och djuret, förhandsbedömer med `POST /v1/claim-previews` och registrerar med `POST /v1/claims` och `Idempotency-Key`. Nyckeln släpps när formuläret ändras, så att ett nytt försök med samma nyckel alltid skickar samma innehåll. Ärendets id väljs i appen (`newClaimId`), som kontraktet säger. |
| `src/claim-form.ts` | Formulärets rena logik: `claimFormProblems`, `toClaimInput` (marknad, valuta och djur från policyn, belopp till minsta enhet med `toMinorUnits`), `linesTotal`, `newClaimId` och `suggestClaimNo`. |
| `src/views/claim-detail.ts` | Skadeärendet: huvud med brödsmula, id som kopieras och status, raden med djur, kund (via policyns version på behandlingsdagen och `GET /v1/parties/{id}`), policy och mottagning. Två spalter med `flex-wrap`: underlaget (`flex: 999 1 520px`) och beslutet med historiken (`flex: 1 1 340px`, högst 420 px, `position: sticky`). Djur och kund hämtas efter ärendet, och ett fel där lämnar dem bara tomma. |
| `src/components/claim-actions.ts` | `<pv-claim-actions>`: besluta, attestera, skicka tillbaka, begära prövning och ompröva. Varje åtgärd skickar `Idempotency-Key` (`IdempotencyKeys`, samma nyckel tills åtgärden gått igenom) och beslutet `expectedInputHash`. `409` blir ett besked med "Ladda om". |
| `src/components/explanation-dialog.ts` | `<pv-explanation-dialog>`: förklaringen till ett beslut i en `wa-dialog` |
| `src/views/policies-search.ts`, `policy-detail.ts` | Sökning och policy. `parseSearch` i `policy-logic.ts` avgör vad som söks. `versionOn` väljer versionen som gäller i dag, som den är känd nu. |
| `src/views/applications-queue.ts`, `application-detail.ts` | Ansökningar och prövning. `applicationDecisionProblems` stoppar ett beslut utan motivering eller skälkod. |
| `src/views/proposals-queue.ts` | Förslag som väntar. Förslaget besvaras i `policy-detail.ts`. |
| `src/views/notices-queue.ts`, `notice-detail.ts` | Kön med flikar som motsvarar filtren `attention`, `status` och `late`, och meddelandet med formuläret för utskick |
| `src/views/webhooks-view.ts`, `webhook-detail.ts`, `components/secret-callout.ts` | Prenumerationer, döda händelser och prenumerationen. Hemligheten från `POST` visas i `<pv-secret-callout>` och sparas inte. |
| `src/integration-logic.ts` | `subscriptionProblems` och `subscriptionBody` för formuläret, och `noticeFlags` som säger varför ett meddelande behöver en person |
| `src/views/settings-view.ts`, `src/settings-logic.ts` | Inställningarna med en flik per sort, som visas efter rättigheterna. `toMinorUnits` gör kronor till minsta enhet, `withLimit` ändrar en gräns utan att röra resten, och `retentionProblems` och `noticeSettingsProblems` kontrollerar formulären. |
| `src/product-form.ts`, `src/components/content-forms.ts` | Formulären för en produkt och för skaderegler. `productFormFrom` och `rulesFormFrom` gör om innehållet till fält som text, och `productContentFrom` och `rulesContentFrom` gör om fälten till innehåll igen. Det som formuläret inte visar, till exempel produktens dokument, behålls. `productFormProblems` och `rulesFormProblems` säger vad som saknas. `<pv-product-content>` och `<pv-rules-content>` ger innehållet med `result()`. Om innehållet är skaderegler avgör `isClaimsRules`. |
| `src/components/versions-panel.ts`, `src/views/catalog-views.ts`, `src/catalog-logic.ts` | Produkter och regler. `<pv-versions-panel>` visar versionerna och livscykeln, och en `VersionsAdapter` per sort gör anropen. `lifecycleActions` avgör vad som får göras, med fyra ögon. `parseJson` kontrollerar innehållet före anropet. |
| `src/views/claim-register.ts` med `claim-id` | Rättelse (`/claims/{id}/correct`): formuläret fylls i med `formFromClaim`, policyn är låst, och `correctionBody` skickar alla fält som går att rätta med skäl och `expectedRevision`. Servern räknar fram vad som ändrades. Radernas id och egna diagnoskoder följer med, och en ny rad får `newLineId`. |
| `src/components/claim-attachments.ts`, `src/attachment-logic.ts` | `<pv-claim-attachments>`: bilagorna som referenser med länk till arkivet, ersatta överstrukna, och formuläret för en ny. `attachmentProblems` och `attachmentBody` kontrollerar och bygger anropet. |
| `src/components/party-documents.ts`, `src/document-logic.ts` | `<pv-party-documents>`: kundens dokument från `GET /v1/parties/{id}/documents`. `openWith` avgör om ett dokument öppnas med en länk, på bolagets adress eller bara visar sitt id. `uploadProblems` och `archiveUrl` används av kortet för bilagor, som laddar upp med `FormData` och `bodySerializer` och sedan skapar bilagan. |
| `src/components/claim-information.ts` | `<pv-claim-information>`: öppna och utgångna begäranden om komplettering med svar och återkallelse, och formuläret för en ny begäran, som fälls ut med en knapp. Ligger i högerspalten och flyttas först med `order` när ärendet väntar på komplettering, så att elementet och dess besked finns kvar. |
| `src/information-logic.ts` | Vem som får begära, svara och återkalla, vad en begäran kräver (`informationProblems`), kroppen, och fristen i FAL 7 kap. 1 § (`daysLeftToPay`, `decidedLate`). |
| `src/actions.ts` | `act` skickar en åtgärd och gör svaret till ett besked. `409` blir "Ladda om", och ett `422` med `errors` visar varje fält som är fel. Används av vyerna i steg 3, och `claim-actions` gör samma sak. |
| `src/views/docs-view.ts`, `src/docs-content.ts`, `src/docs-logic.ts`, `src/diagrams.ts` | `<pv-docs>`: sidorna i `docs/processer` och `docs/funktion`, inlästa när appen byggs, med `marked` och sökning i webbläsaren. Ett ` ```mermaid `-block blir `pre.pv-diagram` (`diagramBlock`), och `drawDiagrams` ritar det som SVG med [Mermaid](https://mermaid.js.org) (MIT) när sidan visas. Mermaid laddas med `import()` bara när en sida har ett diagram, och ligger i egna filer utanför appens huvudfil. `securityLevel: 'strict'`, etiketter som SVG-text (`htmlLabels: false`), och färgerna från tokens på sidan med temat `base` (`themeVariables`). Ett diagram som inte går att rita blir kvar som kod. Bland Mermaids beroenden har `elkjs` licensen EPL-2.0 och `dompurify` MPL-2.0 eller Apache-2.0, och båda används oförändrade. |
| `src/icons.ts`, `icons.json`, `scripts/copy-icons.mjs` | Ikoner från Font Awesome Free (npm), kopierade till `public/icons` före dev och bygge. `wa-icon` läser dem därifrån och aldrig från ett CDN. |

## `<pv-data-grid>`

- **En vanlig `<table>`** med `role="grid"` och Web Awesomes färger och avstånd. Rubriken står kvar vid rullning.
- **Kolumner som data:** `{ key, header, value, align, sortable }`. `value` får ge text eller en Lit-mall, till exempel ett märke.
- **Tangentbordet** följer ARIA-mönstret för grid. `move` i `grid-keys.ts` räknar fram nästa cell, och en flyttbar `tabindex` håller ett tabbstopp i tabellen.
- **Händelser:** `pv-row-activate` (Enter eller klick), `pv-load-more` och `pv-sort`.
- **Lägen:** laddar, tomt, fel med "Försök igen", och "Visa fler" när API:t har en `nextCursor`.

## Konfiguration vid bygget

| Variabel | Betyder | Förval |
| --- | --- | --- |
| `VITE_API_URL` | API:ts adress | `http://localhost:8787` |
| `VITE_OIDC_ISSUER` | Bolagets identitetstjänst. Saknas den används dev-tokens. | – |
| `VITE_OIDC_CLIENT_ID` | Appens klient-id hos identitetstjänsten | `petvold-backoffice` |
| `VITE_OIDC_SCOPE` | Scope | `openid` |

API:t måste tillåta appens adress i `PETVOLD_CORS_ORIGINS` (drift.md).

## Test

- **`npm run ui:test`** testar den rena logiken. Den kontrollerar också att varje ikon som koden använder finns i `icons.json`, och att varje text-id i koden har en svensk översättning i `sv.ts` och inget mer.
- **`npm run ui:e2e`** kör flödena i Chromium med Playwright: köerna, tangentbordet, språket, besluta mot förslaget, besluta, attestera med fyra ögon, pröva och förklaringen. Testerna delar en API-server och körs i ordning med en enda arbetare (`workers: 1`). Filerna körs i namnordning, och `settings.spec.ts` sist, eftersom en ändrad gräns skulle påverka skadorna. Attesten körs före andra beslut på Bellas skador, eftersom de delar försäkringsbelopp. Testet för överlåtelse byter ägare på Doris med API:t, och väntar tills reläet har gjort ett förslag av det. Det startar API:ts dev-server i minnet på port 8797 och Vite på 5181. Egna portar, och aldrig en server som redan kör, så att en annan app på de vanliga portarna inte testas av misstag.
- **CI-jobbet `ui`** genererar typerna och jämför dem, typkontrollerar, kör båda testerna och bygger.
