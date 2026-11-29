/** The contract's naming conventions (ADR 0034). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conventionCheck, conventionProblems, type ContractLike } from '../src/conventions.ts';
import { openapi } from '../src/contract.ts';

const op = (o: Record<string, unknown> = {}) => ({ operationId: 'doIt', tags: ['x'], ...o });
const rules = (doc: ContractLike) => conventionProblems(doc).map((p) => `${p.rule} ${p.where}`);

test('a contract that follows the conventions has no problems', () => {
  const id = { name: 'policyId', in: 'path', schema: { pattern: '^pol_[A-Za-z0-9]+$' } };
  const doc: ContractLike = {
    paths: {
      '/v1/policies': { get: op({ operationId: 'listPolicies', parameters: [{ name: 'policyholderPartyId', in: 'query' }, { name: 'status', in: 'query' }] }) },
      '/v1/policies/{policyId}/cancellations': { parameters: [id], post: op({ operationId: 'cancelPolicy' }) },
      '/v1/parties/searches': { post: op({ operationId: 'searchParties' }) },
      '/v1/settings/retention/versions': { get: op({ operationId: 'listRetention' }) },
      '/v1/products/{product}/versions/{version}/sales-endings': { post: op({ operationId: 'endSales' }) },
    },
  };
  assert.deepEqual(conventionProblems(doc), []);
});

test('each rule finds its break', () => {
  const doc: ContractLike = {
    paths: {
      '/v1/Policies': { get: op({ operationId: 'a' }) },
      '/v1/policies/{policyId}/animals/{animalId}/limits': { get: op({ operationId: 'b', parameters: [{ name: 'policyId', in: 'path' }] }) },
      '/v1/animals/{animalId}': { get: op({ operationId: 'c', parameters: [{ name: 'animalId', in: 'path', schema: { pattern: '^ani_[a-z]+$' } }] }) },
      '/v1/animal-lookup': { get: op({ operationId: 'd' }) },
      '/v1/party-searches': { post: op({ operationId: 'e' }) },
      '/v1/notice-settings': { get: op({ operationId: 'f' }) },
      '/v1/products/on-sale': { get: op({ operationId: 'g', parameters: [{ name: 'state', in: 'query' }, { name: 'holderPartyId', in: 'query' }] }) },
      '/v1/policies/{policyId}/cancel': { post: op({ operationId: 'h' }) },
      '/v1/groups/{groupId}/members/{policyId}/ends': { post: op({ operationId: 'h', tags: [] }) },
    },
  };
  assert.deepEqual(rules(doc), [
    'segment /v1/Policies',
    'nesting /v1/policies/{policyId}/animals/{animalId}/limits',
    'id-pattern GET /v1/policies/{policyId}/animals/{animalId}/limits',
    'segment /v1/animal-lookup',
    'search /v1/party-searches',
    'settings /v1/notice-settings',
    'filter /v1/products/on-sale',
    'query GET /v1/products/on-sale',
    'query GET /v1/products/on-sale',
    'action POST /v1/policies/{policyId}/cancel',
    'segment /v1/groups/{groupId}/members/{policyId}/ends',
    'operation-id POST /v1/groups/{groupId}/members/{policyId}/ends',
    'tags POST /v1/groups/{groupId}/members/{policyId}/ends',
  ]);
});

test('known breaks only shrink: a new break and a fixed entry both fail', () => {
  const doc: ContractLike = { paths: { '/v1/animal-lookup': { get: op() } } };
  assert.deepEqual(conventionCheck(doc, ['segment /v1/animal-lookup']), { problems: [], fixed: [] });
  assert.deepEqual(conventionCheck(doc, ['segment /v1/animal-lookup', 'segment /v1/gone']).fixed, ['segment /v1/gone']);
  assert.equal(conventionCheck(doc, []).problems.length, 1);
  // The real contract.
  assert.deepEqual(conventionCheck(openapi as never), { problems: [], fixed: [] });
});

test('the shared parts: lists with limit, cursor and nextCursor, shared error responses, and shared value types', () => {
  const page = (o: Record<string, unknown> = {}) => ({
    '200': { content: { 'application/json': { schema: { type: 'object', required: ['items'], properties: { items: { type: 'array' }, nextCursor: { type: 'string' } }, ...o } } } },
  });
  const paging = [{ $ref: '#/components/parameters/Limit' }, { $ref: '#/components/parameters/Cursor' }];
  const doc: ContractLike = {
    paths: {
      '/v1/policies': { get: op({ operationId: 'a', parameters: paging, responses: { ...page(), '404': { $ref: '#/components/responses/NotFound' } } }) },
      '/v1/animals': { get: op({ operationId: 'b', parameters: [paging[0]!], responses: page() }) },
      '/v1/claims': { get: op({ operationId: 'c', parameters: paging, responses: page({ required: [] }) }) },
      '/v1/parties': { get: op({ operationId: 'd', responses: { '409': { description: 'Own error', content: {} } } }) },
    },
    components: {
      responses: {
        NotFound: { description: 'Not found', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } },
        Odd: { description: 'Odd', content: { 'application/json': { schema: { type: 'object' } } } },
      },
      schemas: {
        Date: { type: 'string', format: 'date' },
        Market: { type: 'string', pattern: '^[A-Z]{2}$' },
        Policy: { type: 'object', properties: { startDate: { type: 'string', format: 'date' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' }, startsOn: { $ref: '#/components/schemas/Date' } } },
      },
    },
  };
  assert.deepEqual(rules(doc), [
    'list GET /v1/animals',
    'list GET /v1/claims',
    'problem GET /v1/parties',
    'problem #/components/responses/Odd',
    'value-type #/components/schemas/Policy/properties/startDate',
    'value-type #/components/schemas/Policy/properties/currency',
  ]);
});

test('the events contract has the same value types as the API', async () => {
  const { sharedSchemaProblems } = await import('../src/conventions.ts');
  const api = { components: { schemas: { Date: { type: 'string', pattern: 'x', format: 'date', description: 'API' }, Currency: { type: 'string', pattern: '^[A-Z]{3}$' } } } };
  assert.deepEqual(sharedSchemaProblems(api, { components: { schemas: { Date: { format: 'date', type: 'string', pattern: 'x' } } } }), []);
  assert.deepEqual(
    sharedSchemaProblems(api, { components: { schemas: { Currency: { type: 'string', pattern: '^[A-Z]{3,4}$' } } } }).map((p) => p.where),
    ['asyncapi.yaml #/components/schemas/Currency'],
  );
});
