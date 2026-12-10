# Flödesdiagrammen ritas i back office och på sajten (PR #218)

**Datum:** 2026-12-10 **ADR:** 0035 **Moduler:** back office, dokumentationssajten

## Vad
Mermaid-diagrammen i dokumentationen ritas som bilder i back office och på dokumentationssajten, som på GitHub. Tidigare visades de som kod i back office. Sajten visade dem också som kod, fast dokumentationen sa att de ritades där.

## Hur det fungerar
- **Back office:** `marked` i `views/docs-view.ts` gör ett ` ```mermaid `-block till `<pre class="pv-diagram">` med `diagramBlock` i `src/diagrams.ts`. I `updated()` letar `drawDiagrams` efter block som inte ritats, laddar `mermaid` med `import()` och ersätter varje block med en `<figure>` med SVG:n. Färgerna läses från tokens på elementet (`getComputedStyle`) och blir Mermaids `themeVariables` med temat `base`. När en länk leder till en rubrik scrollar sidan dit igen efter ritningen, eftersom diagrammen ändrar sidans höjd.
- **Sajten:** `scripts/build-site.ts` gör samma block till `<pre class="mermaid">` och lägger ett modulskript på sidor med diagram. Mermaids färdiga ESM-filer kopieras från `node_modules` till `_site/assets/mermaid/`, utan källkartor (6,7 MB, men webbläsaren hämtar bara de delar som diagrammet behöver). Temat är `neutral` eller `dark` efter sajtens läge.

## Val och avvägningar
- **I webbläsaren, inte vid bygget.** `@mermaid-js/mermaid-cli` skulle ge SVG-filer, men kräver en Chromium i bygget och i CI, för åtta diagram.
- **Inte Mermaid Live Editor.** Det är en extern tjänst. Back office ska inte skicka dokumentationen ut eller vara beroende av något utanför installationen.
- **Laddas bara vid behov.** Mermaid är stort. Med `import()` hamnar det i egna filer, och appens huvudfil är lika stor som förut (858 kB mot 860 kB).
- **`securityLevel: 'strict'` och `htmlLabels: false`.** Ett diagram kan inte köra skript eller lägga in HTML, och etiketterna blir SVG-text.
- **Tokens läses när diagrammet ritas** i stället för att färgerna skrivs i koden. Appen har inget mörkt tema i dag, men ett diagram får rätt färger om det kommer. Ett byte av tema medan sidan är öppen ritar inte om diagrammet.

## Att känna till
- Ett brett flöde skalas ner till spaltens bredd, så texten blir liten i de bredaste diagrammen. Ett diagram som `flowchart TD` i stället för `LR` blir mer läsbart.
- Med ADR 0046 ligger diagrammet i den engelska sidan och översätts med den.
- Licenser: `mermaid` MIT. Bland beroendena har `elkjs` EPL-2.0 och `dompurify` MPL-2.0 eller Apache-2.0, och båda används oförändrade.

## Filer
- `apps/backoffice/src/diagrams.ts`, `apps/backoffice/test/diagrams.test.ts`
- `apps/backoffice/src/views/docs-view.ts`
- `scripts/build-site.ts`
- `docs/teknik/backoffice.md`, `docs/funktion/backoffice.md`
