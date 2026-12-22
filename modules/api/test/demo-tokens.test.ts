/** The demo's fixed tokens (ADR 0041). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_TOKENS, demoAuthenticator } from '../src/demo-tokens.ts';
import { DEFAULT_ROLES } from '../src/permissions.ts';

test('every demo token has roles that exist, and nothing else signs in', async () => {
  for (const [token, p] of Object.entries(DEMO_TOKENS)) {
    assert.ok(p.roles.length > 0, token);
    // migration is no default role: the sample data adds it (ADR 0049, punkt 8).
    for (const r of p.roles) assert.ok(DEFAULT_ROLES[r] || r === 'migration', `${token}: ${r}`);
  }
  assert.equal(DEFAULT_ROLES.migration, undefined, 'an installation has no role that imports until it adds one');
  const auth = demoAuthenticator();
  assert.equal((await auth.authenticate('dev-all'))?.subject, 'all-a@example.test');
  assert.equal(await auth.authenticate('dev-nobody'), null);
  assert.equal(await auth.authenticate(undefined), null);
  assert.equal(await auth.authenticate('constructor'), null);
});
