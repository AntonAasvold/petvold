/** Trying and loading import files (ADR 0049), with parts that only remember what they were given. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImportError, ImportsService, InMemoryImportsStore, parseFiles, type PartHandlers } from '../src/index.ts';

const file = (part: string, rows: object[], count = rows.length) => ({ part, text: [JSON.stringify({ part, rows: count }), ...rows.map((r) => JSON.stringify(r))].join('\n') + '\n' });

function setup() {
  const store = new InMemoryImportsStore();
  let n = 0;
  const service = new ImportsService({ store, clock: { now: () => '2026-12-20T10:00:00.000Z' }, ids: { next: (p) => `${p}_${++n}` } });
  const stored: string[] = [];
  let failOn: string | null = null;
  const handlers: PartHandlers = {
    parties: {
      check: async (row) => (row.data.name ? [] : ['name is missing']),
      load: async (row) => {
        if (row.externalId === failOn) throw new Error('the module said no');
        stored.push(`party ${row.externalId}`);
        return `pty_${row.externalId}`;
      },
    },
    animals: {
      check: async (row, refs) => ((await refs.exists('parties', String(row.data.owner))) ? [] : [`no owner ${row.data.owner}`]),
      load: async (row, refs) => {
        stored.push(`animal ${row.externalId} of ${await refs.idOf('parties', String(row.data.owner))}`);
        return `ani_${row.externalId}`;
      },
    },
  };
  return { service, store, handlers, stored, failOn: (id: string | null) => (failOn = id) };
}

test('the header, JSON on every line and a unique externalId are checked before any part sees a row', () => {
  const { problems, rows } = parseFiles([{ part: 'parties', text: '{"part":"parties","rows":3}\n{"externalId":"K1"}\nnot json\n{"externalId":"K1"}\n' }]);
  assert.deepEqual(rows.get('parties')!.map((r) => [r.line, r.externalId]), [[2, 'K1']]);
  assert.deepEqual(problems.map((p) => [p.line, p.message]), [
    [3, 'Not valid JSON'],
    [4, 'externalId K1 is given twice in parties'],
  ]);
  assert.match(parseFiles([{ part: 'parties', text: '{"part":"parties","rows":2}\n{"externalId":"K1"}' }]).problems[0]!.message, /says 2 rows, the file has 1/);
  assert.equal(parseFiles([{ part: 'parties', text: 'x' }]).problems[0]!.line, 1);
  assert.throws(() => parseFiles([{ part: 'documents', text: '' }]), ImportError);
});

test('a run is tried, loaded by someone else in the order of the parts, and a rerun skips what is loaded', async () => {
  const { service, handlers, stored } = setup();
  const files = [file('animals', [{ externalId: 'D1', owner: 'K1' }]), file('parties', [{ externalId: 'K1', name: 'Anna' }])];
  const tried = await service.validate('SE', files, handlers, 'a@example.test');
  assert.equal(tried.status, 'validated');
  assert.deepEqual(stored, [], 'trying stores nothing');
  await assert.rejects(service.load(tried.id, handlers, 'a@example.test'), (e: ImportError) => e.code === 'forbidden');

  const loaded = await service.load(tried.id, handlers, 'b@example.test');
  assert.equal(loaded.status, 'loaded');
  assert.deepEqual(stored, ['party K1', 'animal D1 of pty_K1'], 'parties before animals, whatever the order of the files');
  assert.deepEqual(loaded.parts.map((p) => [p.part, p.rows, p.new, p.loaded]), [['parties', 1, 1, 1], ['animals', 1, 1, 1]]);
  assert.deepEqual((await service.mappings(tried.id)).map((m) => [m.externalId, m.id]), [['K1', 'pty_K1'], ['D1', 'ani_D1']]);
  await assert.rejects(service.load(tried.id, handlers, 'b@example.test'), (e: ImportError) => e.code === 'conflict');

  const again = await service.validate('SE', files, handlers, 'a@example.test');
  assert.deepEqual(again.parts.map((p) => [p.new, p.unchanged]), [[0, 1], [0, 1]]);
  assert.equal((await service.load(again.id, handlers, 'b@example.test')).status, 'loaded');
  assert.equal(stored.length, 2, 'nothing loaded twice');

  // An animal in a later run finds its owner from the first.
  const later = await service.validate('SE', [file('animals', [{ externalId: 'D2', owner: 'K1' }])], handlers, 'a@example.test');
  assert.equal(later.status, 'validated', JSON.stringify(later.problems));
  await service.load(later.id, handlers, 'b@example.test');
  assert.equal(stored.at(-1), 'animal D2 of pty_K1');
});

test('problems per row make the run invalid, and a changed row loaded before is a problem', async () => {
  const { service, handlers } = setup();
  const first = await service.validate('SE', [file('parties', [{ externalId: 'K1', name: 'Anna' }])], handlers, 'a@example.test');
  await service.load(first.id, handlers, 'b@example.test');
  const bad = await service.validate('SE', [file('parties', [{ externalId: 'K1', name: 'Anne' }, { externalId: 'K2' }]), file('animals', [{ externalId: 'D1', owner: 'K9' }])], handlers, 'a@example.test');
  assert.equal(bad.status, 'invalid');
  assert.deepEqual(bad.problems.map((p) => [p.part, p.line, p.message]), [
    ['parties', 2, `K1 was imported before with other content (import ${first.id}). Change it in Petvold instead.`],
    ['parties', 3, 'name is missing'],
    ['animals', 2, 'no owner K9'],
  ]);
  await assert.rejects(service.load(bad.id, handlers, 'b@example.test'), (e: ImportError) => e.code === 'conflict');
});

test('a row the module refuses while loading stops the run, and a new run of the same files goes on from there', async () => {
  const { service, handlers, stored, failOn } = setup();
  const files = [file('parties', [{ externalId: 'K1', name: 'Anna' }, { externalId: 'K2', name: 'Bo' }, { externalId: 'K3', name: 'Cia' }])];
  const tried = await service.validate('SE', files, handlers, 'a@example.test');
  failOn('K2');
  const failed = await service.load(tried.id, handlers, 'b@example.test');
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.failure, { part: 'parties', line: 3, externalId: 'K2', message: 'the module said no' });
  assert.equal(failed.parts[0]!.loaded, 1);
  failOn(null);
  const rerun = await service.validate('SE', files, handlers, 'a@example.test');
  assert.deepEqual([rerun.parts[0]!.new, rerun.parts[0]!.unchanged], [2, 1]);
  await service.load(rerun.id, handlers, 'b@example.test');
  assert.deepEqual(stored, ['party K1', 'party K2', 'party K3']);
});
