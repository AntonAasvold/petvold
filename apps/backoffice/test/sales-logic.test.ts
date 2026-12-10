import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyIssue, type ProductLike } from '../src/policy-form.ts';
import { emptyProspect, firstOpen, priceChanged, prospectProblems, salesQuoteBody, stepProblems, stepsFor, type SalesState } from '../src/sales-logic.ts';

const TODAY = '2026-12-10';
const NOW = '2026-12-10T10:00';

const product = (o: Partial<ProductLike['content']> = {}): ProductLike => ({
  id: 'SE-DOG@1',
  content: {
    market: 'SE',
    currency: 'SEK',
    species: ['dog'],
    tariffSeries: 'SE-DOG-TARIFF',
    vetCare: { annualLimits: [6000000], deductibles: [{ code: 'D1' }] },
    documents: [
      { type: 'terms', language: 'sv', sha256: 'a' },
      { type: 'pre-contract', language: 'sv', sha256: 'b' },
    ],
    ...o,
  },
});

const state = (o: Partial<SalesState> = {}): SalesState => ({
  form: { ...emptyIssue(TODAY, NOW), productVersion: 'SE-DOG@1', annualLimit: 6000000, deductible: 'D1', paymentInterval: 'month' },
  prospect: { species: 'dog', breed: '', birthDate: '2026-03-01', postalCode: '411 05' },
  product: product(),
  answers: [],
  ...o,
});

test('the health questions are a step only when the product has underwriting rules', () => {
  assert.deepEqual(stepsFor(product()), ['price', 'customer', 'animal', 'acceptance', 'payment', 'summary', 'result']);
  assert.ok(stepsFor(product({ underwritingSeries: 'SE-UW' })).includes('health'));
});

test('a price needs the species, a birth date not in the future and a start date from today', () => {
  assert.deepEqual(prospectProblems(emptyProspect(), TODAY, TODAY), ['animal.needSpecies', 'animal.needBirthDate']);
  assert.deepEqual(prospectProblems({ ...emptyProspect(), species: 'dog', birthDate: '2027-01-01' }, '2026-12-01', TODAY), ['animal.futureBirth', 'application.startInPast']);
});

test('before the animal and customer are chosen the quote sends the prospect, and the postal code without spaces', () => {
  const s = state();
  const body = salesQuoteBody(s.form, s.product!, s.prospect);
  assert.deepEqual((body as { animal?: unknown }).animal, { species: 'dog', birthDate: '2026-03-01' });
  assert.equal((body as { postalCode?: string }).postalCode, '41105');
  assert.equal((body as { animalId?: string }).animalId, undefined);
});

test('with the animal and customer chosen the quote sends their ids and no postal code', () => {
  const s = state();
  const body = salesQuoteBody({ ...s.form, animalId: 'ani_kajsa', policyholderPartyId: 'pty_lena' }, s.product!, s.prospect, [{ question: 'q1', value: false }]);
  assert.equal((body as { animalId?: string }).animalId, 'ani_kajsa');
  assert.equal((body as { policyholderPartyId?: string }).policyholderPartyId, 'pty_lena');
  assert.equal((body as { postalCode?: string }).postalCode, undefined);
  assert.equal((body as { animal?: unknown }).animal, undefined);
  assert.deepEqual(body.answers, [{ question: 'q1', value: false }]);
});

test('each step says what it is missing', () => {
  assert.deepEqual(stepProblems('price', state({ product: null }), TODAY, NOW), ['policy.needProduct']);
  const manual = product({ tariffSeries: undefined });
  assert.deepEqual(stepProblems('price', state({ product: manual }), TODAY, NOW), ['policy.needPremium']);
  assert.deepEqual(stepProblems('price', state({ product: manual, form: { ...state().form, premium: '3 600' } }), TODAY, NOW), []);
  assert.deepEqual(stepProblems('customer', state(), TODAY, NOW), ['sales.needCustomer']);
  const withCustomer = state({ form: { ...state().form, policyholderPartyId: 'pty_lena' } });
  assert.deepEqual(stepProblems('customer', withCustomer, TODAY, NOW), []);
  assert.deepEqual(stepProblems('customer', { ...withCustomer, holderBlocked: true }, TODAY, NOW), ['sales.holderBlocked']);
  const withAnimal = state({ form: { ...state().form, animalId: 'ani_kajsa' }, animalSpecies: 'dog' });
  assert.deepEqual(stepProblems('animal', withAnimal, TODAY, NOW), []);
  assert.deepEqual(stepProblems('animal', { ...withAnimal, insured: true }, TODAY, NOW), ['sales.insured']);
  assert.deepEqual(stepProblems('animal', { ...withAnimal, animalSpecies: 'cat' }, TODAY, NOW), ['sales.speciesNotSold']);
  assert.deepEqual(stepProblems('acceptance', state(), TODAY, NOW), ['policy.needDocuments']);
  assert.deepEqual(stepProblems('health', state({ answers: [{ question: 'q1', type: 'boolean', value: null, diagnoses: '' }] }), TODAY, NOW), ['policy.needAnswers']);
});

test('continue stops at the first earlier step with something missing', () => {
  const steps = stepsFor(product());
  assert.equal(firstOpen(steps, 'summary', state(), TODAY, NOW), 'customer');
  const ready = state({ form: { ...state().form, policyholderPartyId: 'pty_lena', animalId: 'ani_kajsa', documents: ['terms:sv', 'pre-contract:sv'] }, animalSpecies: 'dog' });
  assert.equal(firstOpen(steps, 'summary', ready, TODAY, NOW), null);
  assert.deepEqual(stepProblems('summary', ready, TODAY, NOW), []);
});

test('the summary warns only when the final price differs from the indication', () => {
  assert.equal(priceChanged(468000, 468000), false);
  assert.equal(priceChanged(468000, 444600), true);
  assert.equal(priceChanged(null, 444600), false);
});
