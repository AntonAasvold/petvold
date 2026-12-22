/** The ImportsStore contract, run against every implementation. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ImportConflictError, type ImportRun, type ImportsStore } from '../src/index.ts';

export function runOf(n: number, o: Partial<ImportRun> = {}): ImportRun {
  return {
    id: `imp_${n}`,
    market: 'SE',
    status: 'validated',
    parts: [{ part: 'parties', rows: 2, new: 2, unchanged: 0 }],
    problems: [],
    problemCount: 0,
    reconciliation: [],
    createdBy: 'a@example.test',
    createdAt: `2026-12-20T10:00:0${n}.000Z`,
    ...o,
  };
}

const hash = (c: string) => c.repeat(64);

export function importsStoreSuite(name: string, make: () => Promise<{ store: ImportsStore }>) {
  describe(name, () => {
    test('a run is stored with its files, newest first, and finished once', async () => {
      const { store } = await make();
      await store.addRun(runOf(1), [{ part: 'parties', text: '{"part":"parties","rows":0}' }]);
      await store.addRun(runOf(2, { market: 'DK', status: 'invalid', problems: [{ part: 'parties', line: 2, message: 'Not valid JSON' }], problemCount: 1 }), []);
      assert.deepEqual((await store.runs()).map((r) => r.id), ['imp_2', 'imp_1']);
      assert.deepEqual((await store.runs({ market: 'SE' })).map((r) => r.id), ['imp_1']);
      assert.deepEqual(await store.files('imp_1'), [{ part: 'parties', text: '{"part":"parties","rows":0}' }]);
      assert.deepEqual((await store.run('imp_2'))?.problems, [{ part: 'parties', line: 2, message: 'Not valid JSON' }]);

      const parts = [{ part: 'parties' as const, rows: 2, new: 2, unchanged: 0, loaded: 2 }];
      const reconciliation = [{ part: 'policies' as const, measure: 'premium', currency: 'SEK', declared: 420_000, inFile: 420_000, stored: 420_000 }];
      await store.finishRun('imp_1', 'validated', { status: 'loaded', parts, reconciliation, loadedBy: 'b@example.test', loadedAt: '2026-12-20T11:00:00.000Z' });
      const loaded = await store.run('imp_1');
      assert.deepEqual([loaded?.status, loaded?.loadedBy, loaded?.loadedAt, loaded?.parts, loaded?.reconciliation], ['loaded', 'b@example.test', '2026-12-20T11:00:00.000Z', parts, reconciliation]);
      assert.deepEqual((await store.run('imp_2'))?.reconciliation, []);
      await assert.rejects(store.finishRun('imp_1', 'validated', { status: 'loaded', parts, reconciliation }), ImportConflictError);
      assert.equal(await store.run('imp_9'), null);
    });

    test('an old system id is mapped once', async () => {
      const { store } = await make();
      await store.addRun(runOf(1), []);
      await store.addMapping({ part: 'parties', externalId: 'K-1', id: 'pty_1', importId: 'imp_1', hash: hash('a'), at: '2026-12-20T11:00:00.000Z' });
      await store.addMapping({ part: 'animals', externalId: 'K-1', id: 'ani_1', importId: 'imp_1', hash: hash('b'), at: '2026-12-20T11:00:01.000Z' });
      await assert.rejects(store.addMapping({ part: 'parties', externalId: 'K-1', id: 'pty_2', importId: 'imp_1', hash: hash('c'), at: '2026-12-20T11:00:02.000Z' }), ImportConflictError);
      assert.equal((await store.mapping('parties', 'K-1'))?.id, 'pty_1');
      assert.equal(await store.mapping('parties', 'K-2'), null);
      assert.deepEqual((await store.mappings('imp_1')).map((m) => m.id), ['pty_1', 'ani_1']);
    });
  });
}
