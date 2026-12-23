import { expect, it } from 'vitest';
import { probeGuidance } from './execution-guidance.js';
import type { ProbeResponse } from './types.js';

const base = {
  executable: true,
  status: 1,
  schema: { valid: true },
  execution_restrictions: { callable: true, next_action: 'execute', price_certainty: 'unknown' },
};

it('requires cost review when the price is explicitly unknown', () => {
  expect(probeGuidance(base as ProbeResponse, false)).toMatchObject({
    action: 'confirm_budget',
    reason: 'price_unknown',
    automatic: false,
  });
});

it.each([undefined, 'exact', 'estimated'])('retains no-quote guidance for %s price evidence', (price_certainty) => {
  const wire = { ...base, execution_restrictions: { ...base.execution_restrictions, price_certainty } };
  expect(probeGuidance(wire as ProbeResponse, false).action).toBe('review_and_call');
});

it.each([0, 1])('accepts a valid exact quote despite an unknown flag: %s', (amount) => {
  const wire = { ...base, quote: { currency: 'credits', estimate_credits: amount, exact: true } };
  expect(probeGuidance(wire as ProbeResponse, false).action).toBe('review_and_call');
});

it.each([
  [{ authentication: 'required' }, 'stop_and_review_preflight'],
  [{ license: 'required' }, 'stop_and_review_preflight'],
  [{ blocked_actions: ['execute'] }, 'stop_and_review_preflight'],
  [{ next_action: 'authorize' }, 'stop_and_review_preflight'],
  [{ next_action: 'confirm_budget', callable: false }, 'confirm_budget'],
  [{ next_action: 'recharge', callable: false }, 'add_credits'],
  [{ license: 'restricted' }, 'select_allowed_provider'],
])('preserves restriction priority over unknown price: %j', (restriction, expected) => {
  const wire = { ...base, execution_restrictions: { ...base.execution_restrictions, ...restriction } };
  expect(probeGuidance(wire as ProbeResponse, false).action).toBe(expected);
});
