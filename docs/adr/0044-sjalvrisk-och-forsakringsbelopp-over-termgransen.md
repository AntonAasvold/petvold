# 0044. Självriskperiod och försäkringsbelopp över termgränsen

- Status: Beslutad
- Datum: 2026-12-01, beslutad 2026-12-02

## Sammanhang

Tre saker är inte bestämda när en skada ligger nära en förnyelse eller ett avslut.

1. **Självriskperioden följer djuret.** Den hittas på djuret och diagnosgruppen. En period som öppnades på en policy fortsätter därför efter ett avslut och på en ny policy, och efter att djuret bytt ägare. Produktkonfigurationen har redan en planerad regel: perioden ska fortsätta bara så länge skyddet är oavbrutet.
2. **En höjd fast självrisk vid förnyelsen.** I dag behåller en öppen period sina villkor till sitt slut, så en höjning påverkar bara nya perioder. Ett publikt villkor gör tvärtom. Svedeas hundförsäkring (2026-01-01) säger: "I de fall din självrisk har höjts i samband med förnyelse av försäkringen så gäller den nya självrisken från förnyelsedatumet även om du redan är inne i en självriskperiod."
3. **En behandling över förnyelsen.** En skada med första behandlingsdag före förnyelsen och sista efter går i dag alltid till en handläggare (`policy.ends_during_treatment`), också när policyn fortsätter utan uppehåll. Motorn vet inte vilket års försäkringsbelopp den ska använda. Villkoren säger att försäkringsbeloppet är "det högsta beloppet du kan få ersättning med under försäkringsåret" (Svedea, 2.1). De publika villkor som har lästs säger inte vilket år en behandling över förnyelsen hör till. Fakturaraderna har inga egna datum.

## Beslut

### 1. Perioden fortsätter bara med oavbrutet skydd

En öppen självriskperiod används för en ny skada bara när alla dessa gäller:
- skadan gäller **samma policy** som skadan som öppnade perioden
- policyn har varit **aktiv varje dag** från periodens första dag till den nya skadans första behandlingsdag
- **samma försäkringstagare** under hela tiden, så att ett ägarbyte med överlåtelse bryter perioden

Annars öppnar skadan en ny period. Den gamla perioden ändras aldrig. Den räknas bara inte längre för djuret, och de två perioderna får överlappa i tid för samma djur.

*Byggt så (T1):* policymodulen ger första dagen för det obrutna skyddet (`coverStart`). Perioden får nyckeln `policy@första dagen` (`coverKey`), och bara perioder med samma nyckel hittas eller hindras från att överlappa. En period från före beslutet saknar nyckel och följer djuret som förut.

**Förnyelser** bryter inte skyddet, eftersom policyn är densamma och aktiv utan uppehåll. `periodEndsAtRenewal` styr som förut om perioden slutar vid förnyelsen.

### 2. Höjd fast självrisk inom en öppen period: en inställning per produkt

Produktens självrisk får inställningen `deductible.raiseInOpenPeriod`:

| Värde | Betyder |
| --- | --- |
| `false` (förval) | Som i dag: perioden behåller villkoren den öppnades med |
| `true` | En skada i perioden med första behandlingsdag efter förnyelsen betalar skillnaden mellan den nya och den gamla fasta självrisken, en gång per period. Det är så Petvold läser Svedeas villkor. En sänkning ger ingenting tillbaka. |

*Byggt så (T3):* perioden sparar den fasta självrisk den öppnades med (`fixed`). Den skada som betalar mellanskillnaden sparas i `claims.deductible_raise` med perioden den gäller, så att mellanskillnaden tas ut en gång. Ett nytt beslut om skadan ersätter den, som perioden. Beräkningen har `deductibleRaise`, och förklaringen har steget `deductible_raise`.

### 3. En behandling över förnyelsen hör till året den började

- **En skada vars behandling börjar före förnyelsen** och slutar efter belastar försäkringsåret då behandlingen **började**. Den bedöms med det årets villkor och försäkringsbelopp.
- **Fortsätter policyn utan uppehåll** efter förnyelsen, eller efter en ändring, ger regeln `POLICY_ACTIVE` godkänt (`policy.continues_during_treatment`), och skadan kan regleras automatiskt.
- **Upphör policyn under behandlingen** ger regeln som i dag granskning (`policy.ends_during_treatment`).
- **Fakturan delas inte** på två år. Behövs det kan handläggaren registrera två skador.

Det här är Petvolds förval. Ett bolag med en annan regel får en inställning per produkt när det behövs.

## Steg

| Steg | Innehåll |
| --- | --- |
| **T1** | Perioden bara med oavbrutet skydd: `PolicyPort` får en kontroll av obrutet skydd med samma försäkringstagare, och tjänsten bortser från en period som inte uppfyller den. Överlappande perioder tillåts i lagret. |
| **T2** | En behandling över förnyelsen hör till året den började, med `policy.continues_during_treatment` |
| **T3** | `deductible.raiseInOpenPeriod` i katalogen och i beräkningen, med steget i förklaringen |

## Konsekvenser

- **Färre skador går till en handläggare:** de med behandling över förnyelsen, när policyn fortsätter.
- **Perioden följer policyn och försäkringstagaren, inte djuret.** En ny ägare betalar sin egen fasta självrisk.
- **Sparade beslut räknas om lika** (ADR 0018). De nya reglerna gäller bara beslut med en ny motorversion, och underlaget för en period visar varför den användes eller inte.

## Alternativ

- **Dela en behandling på två år** efter dagar. Det kräver datum per fakturarad, som Petvold inte har, och en regel för hur en rad fördelas.
- **Låta det senaste året bära hela behandlingen.** Då kan en skada som började under ett år med lågt försäkringsbelopp få det nya årets belopp. Det är generösare, men det motsvarar inte att beloppet gäller "under försäkringsåret".
- **Ingen inställning för höjd självrisk,** utan Svedeas regel som enda modell. Andra bolag läser villkoren olika, och förvalet ska inte ändra beslut som redan fattats.

## Källor

- Svedea, *Villkor Hundförsäkring* 2026-01-01, avsnitt 2.1 och självrisk, samt ordlistan "Självriskperiod". svedea.se/media/cn1dvf3e/villkor_hundforsakring_2026-01-01.pdf
- Moderna Försäkringar, *Villkor hund* 2018 och 2021: ersättning per försäkringsår och självriskperiod från första veterinärbesöket. modernaforsakringar.se
- Lassie, *Villkor hund- och kattförsäkring*: självriskperiod som räknas per försäkringsår. docs.lassie.co
- ADR 0006, 0018, 0021, 0029 och `docs/funktion/produktkonfiguration.md` i det här repot.
