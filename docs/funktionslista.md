# Funktionslista – inte beslutat

Funktioner som har diskuterats men inte är beslutade. En punkt här är varken lovad eller planerad. Den blir en ADR eller en punkt i [roadmap](roadmap.md) när den beslutas, och tas då bort härifrån med en hänvisning i PR:en.

Det som redan är beslutat men inte byggt står i [roadmap](roadmap.md). Öppna frågor om sådant som redan finns står under Öppna frågor där.

| Id | Funktion | Varför | Att avgöra | Hör till |
| --- | --- | --- | --- | --- |
| FL-01 | **Underlag för aktuarien:** exponering per term och skadetrianglar (skadedag, anmälan, beslut, utbetalning) som export eller läsmodell | Avsättningar för IBNR och ej intjänad premie görs i bolagets system (ADR 0040), men underlaget finns i Petvold | Export eller läsmodell för portföljen (roadmap, Insikt). Format och period. Om triangeln byggs i Petvold eller bara rådatan lämnas | `claims`, `policies`, `accounting` |
| FL-02 | **Ändra reserven i ärendet:** handläggaren sätter en ny reserv med skäl | Reserven bokas i dag bara automatiskt från bedömningen när ärendet går till handläggare | Egen rättighet, skälkoder, händelse, om ett automatiskt beslut också kan få en reserv | `claims` |
| FL-03 | **Kvitta mot kommande premie:** dra premie som inte förfallit från en ersättning, med kundens samtycke | ADR 0040 tillåter bara kvittning av förfallen premie | Om det får göras per marknad, hur samtycket ges och sparas, hur det syns i förklaringen | `billing`, `payments` |
| FL-04 | **Överlämning till inkasso i detalj** | ADR 0040 säger bara att en handläggare beslutar och att `invoice.sent_to_collection` skickas | Endpoint och rättighet, att fakturan inte påminns eller betalas med tillgodohavande efter överlämningen, återrapport av betalning från inkassobolaget, återkallelse, vad händelsen innehåller | `billing` |
| FL-05 | **Tak för prishöjning vid förnyelse:** till exempel högst +15 % mot förra årets premie | Dämpar åldershöjningar, vanligt i djurförsäkring | Tak per produkt eller marknad, om taket gäller tariffens höjning eller hela priset, om det ackumuleras över åren, hur det förklaras i `breakdown` | förnyelsen i `policies`, `pricing-core` |
| FL-06 | **Högsta premie per år** | Golvet finns (`minimumAnnual`), men inget tak för själva premien | I tariffen eller prisvillkoren, och ordningen mot lägsta premie | `pricing-core` |
| FL-07 | **Rabatt för skadefria år** | Efterfrågas, men ADR 0045 valde bort skadehistorik som uppgift i priset nu | Vad som räknas som skada (anmäld, ersatt, ersatt över självrisken), om åren följer med vid ägarbyte (`continuityOf`), hur det syns i förköpsinformationen. Kräver egen ADR. | `pricing-core`, `claims`, `policies` |
