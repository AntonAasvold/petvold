import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyIssue, issueBody, type ProductLike } from '../src/policy-form.ts';
import { animalStepStart, badFacts, emptyOfferForm, factsToAsk, factValueOf, fieldsOf, givenFacts, type PriceFactLike, emptyProspect, firstOpen, stepAfter, stepBefore, fromOffer, offerBody, offerDifferences, offerFormProblems, priceChanged, prospectProblems, salesQuoteBody, stepProblems, stepsFor, type OfferToTake, type SalesState } from '../src/sales-logic.ts';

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

test('from an animal\'s page the customer and the animal are given: continue and back pass over them while they are settled', () => {
  const steps = stepsFor(product());
  const given = new Set(['customer', 'animal'] as const);
  const settled = state({ form: { ...state().form, policyholderPartyId: 'pty_lena', animalId: 'ani_kajsa' }, animalSpecies: 'dog' });
  assert.equal(stepAfter(steps, 'price', given, settled, TODAY, NOW), 'acceptance');
  assert.equal(stepBefore(steps, 'acceptance', given, settled, TODAY, NOW), 'price');
  // Nothing given: every step in turn.
  assert.equal(stepAfter(steps, 'price', new Set(), settled, TODAY, NOW), 'customer');
  // A given animal that is insured already is not passed over.
  assert.equal(stepAfter(steps, 'price', given, { ...settled, insured: true }, TODAY, NOW), 'animal');
  assert.equal(stepAfter(steps, 'summary', given, settled, TODAY, NOW), 'result');
});

test('the animal step chooses the customer\'s one animal that fits the price step, or opens the register form', () => {
  const x = { ...emptyProspect(), species: 'dog', birthDate: '2024-03-01' };
  const kajsa = { id: 'ani_kajsa', species: 'dog', birthDate: '2024-03-01' };
  const rex = { id: 'ani_rex', species: 'dog', birthDate: '2021-05-05' };
  const mio = { id: 'ani_mio', species: 'cat', birthDate: '2024-03-01' };
  assert.deepEqual(animalStepStart([kajsa, rex, mio], x), { choose: 'ani_kajsa' });
  assert.equal(animalStepStart([rex], x), 'choice');
  assert.equal(animalStepStart([kajsa, { ...kajsa, id: 'ani_twin' }], x), 'choice', 'two of the same litter: the seller chooses');
  assert.equal(animalStepStart([mio], x), 'register');
  assert.equal(animalStepStart([], x), 'register');
});

test('the summary warns only when the final price differs from the indication', () => {
  assert.equal(priceChanged(468000, 468000), false);
  assert.equal(priceChanged(468000, 444600), true);
  assert.equal(priceChanged(null, 444600), false);
});

test('send as offer: to a name and email address with the postal code for the zone, or to the chosen customer (ADR 0047)', () => {
  const s = state();
  assert.deepEqual(offerFormProblems(emptyOfferForm(), false), ['offer.needName', 'offer.needEmail', 'offer.needRequestedVia']);
  assert.deepEqual(offerFormProblems({ ...emptyOfferForm(), requestedVia: 'phone' }, true), [], 'a customer has a name and an address');
  const o = { name: ' Eva Ek ', email: 'eva@example.test', language: '', requestedVia: 'phone' as const, animalName: ' Rex ' };
  assert.deepEqual(offerBody(s.form, s.product!, s.prospect, o, null), {
    market: 'SE',
    productVersion: 'SE-DOG@1',
    startDate: TODAY,
    animal: { species: 'dog', birthDate: '2026-03-01', name: 'Rex' },
    postalCode: '41105',
    vetCare: { annualLimit: 6000000, deductible: 'D1' },
    paymentInterval: 'month',
    recipient: { name: 'Eva Ek', email: 'eva@example.test' },
    requestedVia: 'phone',
  });
  const toAnna = offerBody({ ...s.form, policyholderPartyId: 'pty_anna' }, s.product!, s.prospect, { ...o, language: 'en' }, { species: 'dog', breed: 'dog-lab', birthDate: '2020-01-01', name: 'Bella' });
  assert.deepEqual([toAnna.recipient, toAnna.animal, 'postalCode' in toAnna], [{ partyId: 'pty_anna' }, { species: 'dog', breed: 'dog-lab', birthDate: '2020-01-01', name: 'Bella' }, false]);
});

test("taking out an offer fills in its choices, and the price holds unless the API would find a difference", () => {
  const offer: OfferToTake = {
    id: 'ofr_1',
    market: 'SE',
    productVersion: 'SE-DOG@1',
    startDate: '2026-12-20',
    vetCare: { annualLimit: 6000000 },
    deductibleOption: 'D1',
    campaignCode: 'SPRING',
    paymentInterval: 'month',
    animal: { species: 'dog', breed: 'dog-lab', birthDate: '2024-03-01', name: 'Rex' },
    price: { facts: { zone: 'city' } },
    premium: { amount: 300000, currency: 'SEK' },
    validUntil: '2027-01-09',
  };
  const { form, prospect } = fromOffer(offer, emptyIssue(TODAY, NOW));
  assert.deepEqual([form.offerId, form.productVersion, form.startDate, form.annualLimit, form.deductible, form.lifeSum, form.campaignCode, form.paymentInterval], ['ofr_1', 'SE-DOG@1', '2026-12-20', 6000000, 'D1', null, 'SPRING', 'month']);
  assert.deepEqual(prospect, { species: 'dog', breed: 'dog-lab', birthDate: '2024-03-01', postalCode: '' });
  const rex = { species: 'dog', breed: 'dog-lab', birthDate: '2024-03-01' };
  assert.deepEqual(offerDifferences(offer, form, rex, 'city'), []);
  assert.deepEqual(offerDifferences(offer, { ...form, campaignCode: 'spring' }, rex, 'city'), [], 'the code in any case');
  assert.deepEqual(offerDifferences(offer, { ...form, annualLimit: 3000000 }, { ...rex, birthDate: '2024-03-02' }, 'rural'), ['choices', 'animal', 'zone']);
  assert.deepEqual(offerDifferences(offer, { ...form, productVersion: 'SE-DOG@2' }, null, undefined), ['product-version']);
});

// ---- Facts for the price (ADR 0045) ----

const READ: PriceFactLike[] = [
  { key: 'animal.ageYears', type: 'integer', givenByChannel: false },
  { key: 'animal.neutered', type: 'boolean', givenByChannel: true },
  { key: 'animal.field.weight', type: 'integer', givenByChannel: true, label: 'Weight', min: 1, max: 120 },
  { key: 'policy.field.service-dog', type: 'boolean', givenByChannel: true, label: 'Service dog' },
  { key: 'holder.paymentMethod', type: 'code', givenByChannel: true },
  { key: 'term.paymentInterval', type: 'code', givenByChannel: true },
  { key: 'sale.campaignCode', type: 'code', givenByChannel: true },
];

test('the seller is asked for the facts the product reads that Petvold does not know', () => {
  const keys = (r: { animal: boolean; holder: boolean }) => factsToAsk(READ, r).map((f) => f.key);
  assert.deepEqual(keys({ animal: false, holder: false }), ['animal.neutered', 'animal.field.weight', 'policy.field.service-dog', 'holder.paymentMethod']);
  // A registered animal's facts come from the register, a chosen customer's payment method from the payer account.
  assert.deepEqual(keys({ animal: true, holder: true }), ['policy.field.service-dog']);
});

test('a fact as typed: not told, a value, or not a value of its type', () => {
  const [, neutered, weight] = READ;
  assert.equal(factValueOf(neutered!, ''), undefined);
  assert.equal(factValueOf(neutered!, 'true'), true);
  assert.equal(factValueOf(neutered!, 'false'), false);
  assert.equal(factValueOf(weight!, ' 32 '), 32);
  assert.equal(factValueOf(weight!, '0'), null);
  assert.equal(factValueOf(weight!, '3,5'), null);
  assert.deepEqual(badFacts(READ, { 'animal.field.weight': 'heavy', 'animal.neutered': 'true' }), ['animal.field.weight']);
  assert.ok(stepProblems('price', state({ badFacts: ['animal.field.weight'] }), TODAY, NOW).includes('sales.badFact'));
});

test('the facts go with the price, the offer and the policy', () => {
  const s = state();
  const f = { ...s.form, channel: 'phone', facts: { 'animal.neutered': 'true', 'policy.field.service-dog': 'false', 'holder.paymentMethod': 'autogiro', 'animal.field.weight': '' } };
  const asked = factsToAsk(READ, { animal: false, holder: false });
  const facts = givenFacts(f, asked, READ.map((x) => x.key));
  assert.deepEqual(facts, { 'animal.neutered': true, 'policy.field.service-dog': false, 'holder.paymentMethod': 'autogiro', 'term.paymentInterval': 'month' });
  assert.deepEqual(salesQuoteBody(f, s.product!, s.prospect, [], facts).facts, facts);
  // An offer takes its payment interval as paymentInterval.
  assert.equal(givenFacts(f, asked, READ.map((x) => x.key), { interval: false })['term.paymentInterval'], undefined);
  // The policy's fields are stored on the policy, by the field's code.
  assert.deepEqual(issueBody({ ...f, acceptedAt: NOW }, s.product!, fieldsOf(facts, 'policy.field.')).fields, { 'service-dog': false });
  assert.equal('fields' in issueBody({ ...f, acceptedAt: NOW }, s.product!), false);
});
