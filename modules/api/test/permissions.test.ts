/** Bringing stored roles up to date with the defaults (npm run roles:sync). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROLES, assertRoleDefinitions, maySeeAndWrite, scopeOf, syncWithDefaults, withCustomerPolicies, type RoleDefinitions } from '../src/permissions.ts';

test('missing default roles and permissions are added; nothing is removed and limits stay', () => {
  const stored: RoleDefinitions = {
    handler: { permissions: ['claims:read', 'claims:decide'], decisionLimits: { SEK: 1_000_000 } },
    clinic: { permissions: ['claims:register'], bindsTo: 'clinic' },
    'own-role': { permissions: ['claims:read'] },
  };
  const sync = syncWithDefaults(stored);
  assertRoleDefinitions(sync.roles);
  assert.deepEqual(sync.roles['own-role'], stored['own-role']);
  assert.deepEqual(sync.roles.handler!.decisionLimits, { SEK: 1_000_000 });
  assert.equal(sync.roles.clinic!.bindsTo, 'clinic');
  assert.deepEqual(sync.roles.handler!.permissions.slice(0, 2), ['claims:read', 'claims:decide']);
  assert.ok(DEFAULT_ROLES.handler!.permissions.every((p) => sync.roles.handler!.permissions.includes(p)));
  assert.deepEqual(sync.addedPermissions.find((a) => a.role === 'clinic')?.permissions, ['claims:read', 'claims:preview', 'catalog:read', 'animals:lookup', 'documents:read']);
  assert.ok(sync.addedRoles.includes('privacy-officer'));
  assert.ok(!sync.addedRoles.includes('handler'));
  assert.deepEqual(stored.handler!.permissions, ['claims:read', 'claims:decide']); // input untouched
});

test('roles already up to date give no change', () => {
  const sync = syncWithDefaults(structuredClone(DEFAULT_ROLES));
  assert.deepEqual([sync.addedRoles, sync.addedPermissions], [[], []]);
  assert.deepEqual(sync.roles, DEFAULT_ROLES);
});

test('a role bound to a customer gets no new default permissions while the installation binds it otherwise (ADR 0048)', () => {
  const stored: RoleDefinitions = { 'customer-channel': { permissions: ['claims:read'], bindsTo: 'policies' } };
  const sync = syncWithDefaults(stored);
  assert.deepEqual(sync.roles['customer-channel'], stored['customer-channel']);
  assert.equal(sync.addedPermissions.find((a) => a.role === 'customer-channel'), undefined);
  const skipped = sync.skippedForBinding.find((k) => k.role === 'customer-channel');
  assert.deepEqual([skipped?.binding, skipped?.defaultBinding], ['policies', 'customer']);
  assert.ok(skipped?.permissions.includes('policies:read'));
});

test('the customer binding needs a party id, and keeps only policies in both bindings (ADR 0048)', () => {
  const roles: RoleDefinitions = { ...DEFAULT_ROLES, 'policy-channel': { permissions: ['claims:read'], bindsTo: 'policies' } };
  assertRoleDefinitions(roles);
  assert.deepEqual(scopeOf(['customer-channel'], { markets: ['SE'] }, roles), { error: 'The token lacks the party id the role requires' });
  const scope = scopeOf(['customer-channel', 'policy-channel'], { markets: ['SE'], partyId: 'pty_1', policyIds: ['pol_a', 'pol_old'] }, roles);
  assert.ok(!('error' in scope));
  const bound = withCustomerPolicies(scope, { all: ['pol_a', 'pol_b', 'pol_old'], current: ['pol_a', 'pol_b'] });
  assert.deepEqual([[...bound.policyIds!], [...bound.writablePolicyIds!]], [['pol_a', 'pol_old'], ['pol_a']]);
  assert.equal(maySeeAndWrite(bound, 'SE', 'pol_a'), true);
  assert.equal(maySeeAndWrite(bound, 'SE', 'pol_old'), false, 'a policy the customer no longer holds is read only');
  assert.equal(maySeeAndWrite(bound, 'DK', 'pol_a'), false);
});
