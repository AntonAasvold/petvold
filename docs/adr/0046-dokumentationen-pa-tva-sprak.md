# 0046. Dokumentationen i back office på svenska och engelska

- Status: Föreslagen
- Datum: 2026-12-10

## Sammanhang

Back office visar systemdokumentationen: affärsprocesserna och affärsreglerna i `docs/processer/`, och funktionerna i `docs/funktion/`. Sidorna läses in när back office byggs (`apps/backoffice/src/docs-content.ts`).

Gränssnittet finns på svenska och engelska (ADR 0035, punkt 7), men dokumentationen bara på svenska. En användare som valt engelska får alltså knappar på engelska och hjälp på svenska.

Sidorna är 33 och har ungefär 4 300 rader. De ändras ofta, eftersom varje PR som ändrar beteende, konfiguration eller API uppdaterar `docs/funktion/` i samma PR.

## Beslut

### 1. Dokumentationen i back office är en del av gränssnittet

Det som back office visar, `docs/processer/` och `docs/funktion/`, följer samma regel som gränssnittets texter: **båda språken finns alltid**, och CI stoppar en ändring som bara finns på ett av dem.

Resten av `docs/` är för utvecklare och förblir på svenska: ADR, `teknik/`, byggloggen, status och färdplanen.

### 2. Svenskan är källan, och den engelska sidan ligger bredvid

- **Var:** den engelska sidan har samma filnamn i en mapp `en/`, till exempel `docs/funktion/en/premier.md` för `docs/funktion/premier.md`.
- **Källan:** den svenska sidan skrivs först. Den engelska är en översättning av den och börjar med en kommentar som anger vilken version av den svenska sidan den översätter:
  ```markdown
  <!-- translation-of: ../premier.md sha256:3f9a… -->
  ```
- **Samma i båda:** reglernas id (`OBET-02`), kod, API-vägar, inställningar, belopp och exempeldata. Bara texten översätts.
- **Länkar:** en engelsk sida länkar till engelska sidor och deras rubriker.

### 3. CI kontrollerar att språken följs åt

En kontroll, `npm run lint:docs`, stoppar en ändring när
- en svensk sida saknar en engelsk,
- den engelska sidans kontrollsumma inte stämmer med den svenska sidan, alltså när den svenska har ändrats efter översättningen,
- sidorna har olika antal rubriker per nivå, eller olika regel-id.

`npm run docs:stamp -- <sida>` skriver in den svenska sidans kontrollsumma i den engelska efter att den översatts. Stämpeln är ett medvetet steg: den säger att översättningen är gjord, inte bara att filen finns.

Kontrollen av länkar som redan finns gäller också de engelska sidorna.

### 4. Back office visar sidan på det valda språket

- **Sidan** väljs efter gränssnittets språk (`getLocale()`), med samma adress på båda språken: `/docs/funktion/premier`.
- **Rubrikerna** har olika ankare på olika språk. Eftersom sidorna har samma rubriker i samma ordning (punkt 3) går ett byte av språk till motsvarande rubrik.
- **Sökningen** söker på det valda språket. Ett regel-id hittas på båda.

### 5. Dokumentationssajten

`npm run site` bygger de engelska sidorna under `/en/` med en länk mellan språken. Sajten börjar fortfarande på svenska.

### 6. Hur det byggs

- **D1:** mekanismen: back office väljer språk, `lint:docs` och `docs:stamp`. Kontrollen gäller bara sidor som har en engelsk version och listar de som saknas.
- **D2:** `docs/processer/` på engelska.
- **D3:** `docs/funktion/` på engelska, i några PR:er.
- **D4:** kontrollen kräver en engelsk version av varje sida. CLAUDE.md och `arbetssatt.md` säger att en PR som ändrar en sida i back office ändrar båda språken.

Översättningarna görs i PR:er och granskas som annan dokumentation.

## Konsekvenser

- **Bättre:** en användare får hjälpen på samma språk som gränssnittet. Det behövs när Petvold används i en EUR-marknad (färdplanen).
- **Dyrare:** varje PR som ändrar `docs/funktion/` eller `docs/processer/` ändrar två sidor. Det blir ungefär lika mycket text till.
- **Att hålla koll på:** att en översättning stämplas först när den är gjord. Kontrollen ser bara att den svenska inte har ändrats sedan stämpeln, inte att den engelska texten säger samma sak.
- **Regel-id och rubriker** binder ihop språken, så en ny rubrik eller regel läggs till på båda samtidigt.

## Alternativ

- **Översättning med en språkmodell när back office byggs.** Valdes bort: texten blir olika vid varje bygge, bygget behöver en API-nyckel, och ingen har granskat det som visas.
- **Engelska som källa och svenska som översättning,** som gränssnittets texter. Valdes bort: all dokumentation i Petvold skrivs på svenska, och processerna bygger på svensk lag. Ett byte skulle ändra arbetssättet för alla dokument.
- **Översättningar som får bli inaktuella, med en notis på sidan.** Billigare, men då kan en användare läsa engelsk hjälp som inte stämmer med beteendet. Det strider mot att dokumentationen är en del av gränssnittet.
- **Bara rubriker och regler översatta.** Valdes bort: halva sidor på två språk är svårare att läsa än en sida på ett.

## Källor

- ADR 0035, punkt 7: svenska och engelska i gränssnittet.
- Lit: Localization, <https://lit.dev/docs/localization/overview/>, för hur gränssnittets texter översätts i dag.
