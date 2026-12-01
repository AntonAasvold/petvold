import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchBody, switchTo } from '../src/payment-method-logic.ts';

test('autogiro needs an active mandate in SE; invoice can always be chosen (ADR 0042)', () => {
  const se = { paymentMethod: 'invoice' as const, market: 'SE', currency: 'SEK' };
  assert.deepEqual(switchTo(se, [{ status: 'pending' }]), { blocked: 'no-mandate' });
  assert.deepEqual(switchTo(se, [{ status: 'cancelled' }, { status: 'active' }]), { to: 'autogiro' });
  assert.deepEqual(switchTo({ ...se, market: 'FI', currency: 'EUR' }, [{ status: 'active' }]), { blocked: 'market' });
  assert.deepEqual(switchTo({ ...se, paymentMethod: 'autogiro' }, []), { to: 'invoice' });
  assert.equal(switchBody('autogiro', '  '), null);
  assert.deepEqual(switchBody('autogiro', ' Paper mandate '), { paymentMethod: 'autogiro', reason: 'Paper mandate' });
});
