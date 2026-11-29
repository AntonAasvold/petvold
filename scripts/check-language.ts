/**
 * Fails if code contains Swedish characters (å, ä, ö).
 *
 * Code is written in English: identifiers, comments, error messages, log
 * output, test names, SQL, configuration and contracts. Documentation in
 * docs/ and Markdown files is written in Swedish and is not checked.
 *
 * This is a heuristic: Swedish text without å, ä or ö slips through, but
 * nearly every Swedish sentence contains at least one of them.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CODE = /(\.(ts|js|mjs|sql|ya?ml|http|json|sh)|^\.env\.example)$/;

/** Files allowed to contain Swedish, and why. */
const ALLOWED: Record<string, string> = {
  'scripts/check-language.ts': 'names the characters it looks for',
  'modules/api/src/messages.ts': 'Swedish message catalogue for users (sv)',
  'modules/catalog/seed/reference-data.json': 'sample reference data with Swedish labels (sv)',
  'modules/catalog/seed/products.json': 'sample product with Swedish names (sv)',
  'modules/api/seed/underwriting-rules.json': 'sample underwriting rules with Swedish questions (sv)',
  'modules/api/seed/rule-sets.json': 'the test products\' rule series, with Swedish health questions (sv)',
  'modules/api/seed/demo-notice-texts.json': "the demo insurer's texts in notices (sv)",
  'modules/api/seed/demo-chart-of-accounts.json': "the demo insurer's chart of accounts, with Swedish account names (sv)",
  'apps/backoffice/src/locales/sv.ts': 'Swedish texts of the back office (sv)',
  'apps/demo/src/texts-sv.ts': 'Swedish texts of the demo service (sv)',
  'modules/documents/src/templates/texts-sv.ts': 'Swedish texts of the document templates (sv)',
  'db/migrations/0001_claims.sql': 'migration already applied; never edited',
  'db/migrations/0002_claims_grants.sql': 'migration already applied; never edited',
  'db/migrations/0003_claims_line_order_and_journal_currency.sql': 'migration already applied; never edited',
};

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => CODE.test(f) && f !== 'package-lock.json' && !f.startsWith('docs/') && !(f in ALLOWED));

const hits: string[] = [];
for (const file of files) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (/[åäöÅÄÖ]/.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
}

if (hits.length) {
  console.error(`Swedish found in code (${hits.length} lines). Code is written in English, see CLAUDE.md.`);
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`OK – ${files.length} code files, no Swedish`);
