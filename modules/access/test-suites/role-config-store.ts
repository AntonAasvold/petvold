/**
 * Shared test suite for RoleConfigStore (ADR 0012 layer 4, ADR 0020).
 * Every implementation runs it with its own factory.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ChangeConflictError, VersionConflictError, type RoleChange, type RoleConfig, type RoleConfigStore } from '../src/index.ts';

export type RoleConfigStoreFactory = () => Promise<{ store: RoleConfigStore; cleanup?: () => Promise<void> }>;

const config = (version: number, limit = 100): RoleConfig => ({
  version,
  roles: { handler: { permissions: ['claims:decide'], decisionLimits: { SEK: limit } } as never },
  changedBy: 'admin@example.test',
  changedAt: `2026-11-1${version}T10:00:00.000Z`,
  reason: `Change ${version}`,
});

const change = (id: string, basedOnVersion = 1): RoleChange => ({
  id,
  basedOnVersion,
  roles: { handler: { permissions: ['claims:decide'], decisionLimits: { SEK: 500 } } as never },
  reason: `Proposal ${id}`,
  proposedBy: 'admin-a@example.test',
  proposedAt: '2026-11-30T10:00:00.000Z',
  status: 'pending',
});

export function roleConfigStoreSuite(name: string, factory: RoleConfigStoreFactory): void {
  describe(`RoleConfigStore: ${name}`, () => {
    const it = (title: string, fn: (store: RoleConfigStore) => Promise<void>) =>
      test(title, async () => {
        const h = await factory();
        try {
          await fn(h.store);
        } finally {
          await h.cleanup?.();
        }
      });

    it('an empty store has no current version', async (store) => {
      assert.equal(await store.current(), null);
      assert.deepEqual(await store.versions(), []);
    });

    it('versions are read back unchanged, the latest is current', async (store) => {
      await store.append(config(1));
      await store.append(config(2, 200));
      assert.deepEqual(await store.current(), config(2, 200));
      assert.deepEqual(await store.versions(), [config(1), config(2, 200)]);
    });

    it('only the next version can be appended', async (store) => {
      await assert.rejects(store.append(config(2)), VersionConflictError);
      await store.append(config(1));
      await assert.rejects(store.append(config(1, 999)), VersionConflictError);
      await assert.rejects(store.append(config(3)), VersionConflictError);
      assert.deepEqual(await store.versions(), [config(1)]);
    });

    it('one change waits at a time; approving it appends the version and marks it, in one step', async (store) => {
      await store.append(config(1));
      await store.proposeChange(change('rch_1'));
      await assert.rejects(store.proposeChange(change('rch_2')), ChangeConflictError);
      const v2: RoleConfig = { ...config(2, 500), changedBy: 'admin-a@example.test', approvedBy: 'admin-b@example.test', roles: change('x').roles };
      const approved = await store.approveChange('rch_1', v2);
      assert.equal(approved.status, 'approved');
      assert.equal(approved.decidedBy, 'admin-b@example.test');
      assert.equal(approved.version, 2);
      assert.deepEqual(await store.current(), v2);
      await assert.rejects(store.approveChange('rch_1', { ...v2, version: 3 }), ChangeConflictError);
      // The next one may wait now.
      await store.proposeChange(change('rch_3', 2));
      assert.deepEqual((await store.changes(10)).map((c) => [c.id, c.status]), [
        ['rch_3', 'pending'],
        ['rch_1', 'approved'],
      ]);
    });

    it('a change whose version is taken stays pending; a rejection keeps the reason', async (store) => {
      await store.append(config(1));
      await store.proposeChange(change('rch_1'));
      await store.append(config(2));
      await assert.rejects(store.approveChange('rch_1', { ...config(2, 500), approvedBy: 'admin-b@example.test' }), VersionConflictError);
      assert.equal((await store.getChange('rch_1'))?.status, 'pending');
      assert.equal((await store.versions()).length, 2);
      const rejected = await store.rejectChange('rch_1', 'admin-b@example.test', '2026-11-30T11:00:00.000Z', 'Based on an old version');
      assert.deepEqual([rejected.status, rejected.decisionReason], ['rejected', 'Based on an old version']);
      await assert.rejects(store.rejectChange('rch_1', 'x', '2026-11-30T11:00:00.000Z', 'Again'), ChangeConflictError);
      assert.equal(await store.getChange('rch_9'), null);
    });

    it('two concurrent appends of the same version: exactly one wins', async (store) => {
      await store.append(config(1));
      const results = await Promise.allSettled([store.append(config(2, 200)), store.append(config(2, 300))]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(results.filter((r) => r.status === 'rejected' && r.reason instanceof VersionConflictError).length, 1);
      assert.equal((await store.versions()).length, 2);
    });
  });
}
