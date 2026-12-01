# Sökknappen i linje med fältet (PR #198)

**Datum:** 2026-12-01 **Moduler:** `apps/backoffice`

## Vad
På sidan Policyer låg knappen Sök i linje med hjälptexten under fältet, alltså för lågt. Nu ligger den i linje med fältet.

## Hur det fungerar
Raden i formuläret riktades mot nederkanten, och fältets nederkant är hjälptexten. Nu riktas raden mot överkanten. Knappen flyttas ner lika långt som etiketten ovanför fältet är hög: Web Awesomes radhöjd för etiketter (`--wa-form-control-label-line-height`) plus etikettens marginal, 0,5 em.

## Att känna till
- Uppmätt i webbläsaren: fältet och knappen har båda överkanten 180 px och nederkanten 221 px.
- Sökformulären för parter och djur har ingen hjälptext, så där var knappen redan rätt.

## Filer
- `apps/backoffice/src/views/policies-search.ts`
