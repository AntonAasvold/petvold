import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccessError, AccessService, InMemoryRoleConfigStore, type RoleSet } from '../src/index.ts';

type Roles = Record<string, { permissions: string[]; decisionLimits?: Record<string, number> }>;

const DEFAULTS: Roles = {
  admin: { permissions: ['access:manage'] },
  handler: { permissions: ['claims:decide'], decisionLimits: { SEK: 2_500_000 } },
};

function setup() {
  const store = new InMemoryRoleConfigStore<Roles>();
  const service = new AccessService<Roles>({
    store,
    clock: { now: () => '2026-11-14T12:00:00.000Z' },
    validate: (roles: RoleSet) => {
      for (const [name, def] of Object.entries(roles)) {
        if (def.permissions.some((p) => !p.includes(':'))) throw new Error(`Role '${name}' has an unknown permission`);
      }
    },
    defaults: DEFAULTS,
  });
  return { store, service };
}

const raise = (roles: Roles, sek: number): Roles => ({ ...roles, handler: { ...roles.handler!, decisionLimits: { SEK: sek } } });
const code = (c: AccessError['code']) => (e: unknown) => e instanceof AccessError && e.code === c;

test('the first read creates version 1 from the defaults', async () => {
  const { service, store } = setup();
  const v1 = await service.current();
  assert.equal(v1.version, 1);
  assert.deepEqual(v1.roles, DEFAULTS);
  assert.equal((await store.versions()).length, 1);
  assert.equal((await service.current()).version, 1, 'not created twice');
});

test('an admin raises the handler limit: a new version with who, when and why', async () => {
  const { service } = setup();
  const v1 = await service.current();
  const v2 = await service.change({ roles: raise(v1.roles, 5_000_000), basedOnVersion: 1, changedBy: 'admin@example.test', callerRoles: ['admin'], reason: ' New team lead ' });
  assert.deepEqual(
    { version: v2.version, limit: v2.roles.handler!.decisionLimits, by: v2.changedBy, reason: v2.reason },
    { version: 2, limit: { SEK: 5_000_000 }, by: 'admin@example.test', reason: 'New team lead' },
  );
  assert.deepEqual((await service.versions()).map((v) => v.version), [1, 2]);
  assert.equal((await service.versions())[0]!.roles.handler!.decisionLimits!.SEK, 2_500_000, 'history is kept');
});

test('nobody changes a role they hold: no raised own limit, no removed own admin role', async () => {
  const { service } = setup();
  const v1 = await service.current();
  await assert.rejects(
    service.change({ roles: raise(v1.roles, 99_000_000), basedOnVersion: 1, changedBy: 'h', callerRoles: ['handler', 'admin'], reason: 'x' }),
    code('forbidden'),
  );
  const { admin: _a, ...withoutAdmin } = v1.roles;
  await assert.rejects(
    service.change({ roles: withoutAdmin, basedOnVersion: 1, changedBy: 'a', callerRoles: ['admin'], reason: 'x' }),
    code('forbidden'),
  );
  assert.equal((await service.current()).version, 1);
});

test('key order is not a change', async () => {
  const { service } = setup();
  const v1 = await service.current();
  const reordered: Roles = { handler: { decisionLimits: { SEK: 2_500_000 }, permissions: ['claims:decide'] }, admin: { permissions: ['access:manage'] } };
  const v2 = await service.change({ roles: { ...reordered, viewer: { permissions: ['claims:read'] } }, basedOnVersion: 1, changedBy: 'a', callerRoles: ['admin', 'handler'], reason: 'Add viewer' });
  assert.equal(v2.version, 2);
});

test('a change based on an old version is refused', async () => {
  const { service } = setup();
  const v1 = await service.current();
  await service.change({ roles: raise(v1.roles, 3_000_000), basedOnVersion: 1, changedBy: 'a', callerRoles: ['admin'], reason: 'first' });
  await assert.rejects(
    service.change({ roles: raise(v1.roles, 4_000_000), basedOnVersion: 1, changedBy: 'b', callerRoles: ['admin'], reason: 'second' }),
    code('conflict'),
  );
});

test('an invalid role set or a missing reason is refused', async () => {
  const { service } = setup();
  const v1 = await service.current();
  await assert.rejects(
    service.change({ roles: { ...v1.roles, bad: { permissions: ['everything'] } }, basedOnVersion: 1, changedBy: 'a', callerRoles: ['admin'], reason: 'x' }),
    code('validation'),
  );
  await assert.rejects(service.change({ roles: v1.roles, basedOnVersion: 1, changedBy: 'a', callerRoles: ['admin'], reason: '  ' }), code('validation'));
});

// Four eyes (ADR 0020, amended 2026-11-30) ---------------------------------------------

test('a change is proposed by one and in force when another approves it, with both names', async () => {
  const { service } = setup();
  const v1 = await service.current();
  const proposed = await service.propose({ roles: raise(v1.roles, 3_000_000), basedOnVersion: 1, proposedBy: 'admin-a', callerRoles: ['admin'], reason: 'New limits' });
  assert.equal(proposed.status, 'pending');
  assert.equal((await service.current()).version, 1, 'nothing changes yet');
  await assert.rejects(service.propose({ roles: raise(v1.roles, 1), basedOnVersion: 1, proposedBy: 'admin-b', callerRoles: ['admin'], reason: 'Another' }), code('conflict'));
  await assert.rejects(service.approve({ id: proposed.id, approvedBy: 'admin-a', callerRoles: ['admin'] }), code('forbidden'));
  const approved = await service.approve({ id: proposed.id, approvedBy: 'admin-b', callerRoles: ['admin'] });
  assert.deepEqual([approved.status, approved.version, approved.decidedBy], ['approved', 2, 'admin-b']);
  const v2 = await service.current();
  assert.deepEqual([v2.version, v2.changedBy, v2.approvedBy, v2.reason], [2, 'admin-a', 'admin-b', 'New limits']);
  assert.equal(v2.roles.handler!.decisionLimits!.SEK, 3_000_000);
  await assert.rejects(service.approve({ id: proposed.id, approvedBy: 'admin-c', callerRoles: ['admin'] }), code('conflict'));
});

test('nobody approves a change of a role they hold, nor one based on an old version', async () => {
  const { service } = setup();
  const v1 = await service.current();
  const proposed = await service.propose({ roles: raise(v1.roles, 3_000_000), basedOnVersion: 1, proposedBy: 'admin-a', callerRoles: ['admin'], reason: 'New limits' });
  await assert.rejects(service.approve({ id: proposed.id, approvedBy: 'lead', callerRoles: ['admin', 'handler'] }), code('forbidden'));
  // Someone stored a version in between (roles:sync): the change can only be rejected.
  await service.change({ roles: { ...v1.roles, viewer: { permissions: ['claims:read'] } }, basedOnVersion: 1, changedBy: 'roles-sync', callerRoles: [], reason: 'Defaults' });
  await assert.rejects(service.approve({ id: proposed.id, approvedBy: 'admin-b', callerRoles: ['admin'] }), code('conflict'));
  await assert.rejects(service.reject({ id: proposed.id, rejectedBy: 'admin-a', reason: ' ' }), code('validation'));
  const withdrawn = await service.reject({ id: proposed.id, rejectedBy: 'admin-a', reason: 'Based on an old version' });
  assert.deepEqual([withdrawn.status, withdrawn.decisionReason], ['rejected', 'Based on an old version']);
  await assert.rejects(service.approve({ id: 'rch_none', approvedBy: 'admin-b', callerRoles: ['admin'] }), code('not_found'));
  assert.deepEqual((await service.changes()).map((c) => c.status), ['rejected']);
});
