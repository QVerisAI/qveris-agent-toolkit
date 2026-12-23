import { afterEach, describe, expect, it, vi } from 'vitest';
import { QverisClient } from './api/client.js';
import { executeQverisMcpTool } from './index.js';

const base = {
  execution_id: 'fixture',
  result: { data: {} },
  success: false,
  error_code: 'billing_debt',
  reason_code: 'legacy_billing_debt',
  dispatch: false,
  outcome_certainty: 'not_executed',
  error_message: 'private-upstream-text',
  remaining_credits: 123,
};
const modal = {
  status: 'failure',
  status_code: -1,
  message: 'private-upstream-text',
  error_code: 'insufficient_credits',
  reason_code: undefined,
  data: {
    reason: 'insufficient_credits',
    outcome_certainty: 'not_executed',
    guidance: 'private-upstream-text',
    remaining_credits: 123,
  },
};
const cases = [
  ['modal confirmed', modal, 'review_billing'],
  ['modal balance conflict', { ...modal, data: { ...modal.data, remaining_credits: 42 } }, 'lookup_execution'],
  [
    'modal distinct amount meanings',
    { ...modal, data: { ...modal.data, requested_credits: 1, shortfall_credits: 1 } },
    'review_billing',
  ],
  ['modal fixture code', { ...modal, status_code: 500 }, 'review_billing'],
  [
    'legacy missing top evidence',
    { ...modal, error_code: undefined, dispatch: undefined, outcome_certainty: undefined },
    'lookup_execution',
  ],
  [
    'modal contradictory outcome',
    { ...modal, data: { ...modal.data, outcome_certainty: 'unknown' } },
    'lookup_execution',
  ],
  ['modal contradictory reason', { ...modal, data: { ...modal.data, reason: 'other' } }, 'lookup_execution'],
  ['modal hidden dispatch', { ...modal, data: { ...modal.data, dispatch: true } }, 'lookup_execution'],
  ['modal settlement', { ...modal, settlement_review: {} }, 'lookup_execution'],
  ['debt', {}, 'review_billing'],
  ['balance', { error_code: 'insufficient_credits', reason_code: undefined }, 'review_billing'],
  ['missing', { dispatch: undefined }, 'lookup_execution'],
  ['contradiction', { dispatch: true }, 'lookup_execution'],
  ['provider', { error_code: 'provider_payment' }, 'lookup_execution'],
  ['manual', { settlement_review: {} }, 'lookup_execution'],
  ['recovery', { recovery: {} }, 'lookup_execution'],
  ['data', { result: { data: { secret: 1 } } }, 'lookup_execution'],
  ['missing id', { execution_id: '' }, 'lookup_execution'],
  ['unknown outcome', { outcome_certainty: 'unknown' }, 'lookup_execution'],
  ['conflicting reason', { reason_code: 'insufficient_credits' }, 'lookup_execution'],
] as const;
afterEach(() => vi.unstubAllGlobals());

describe('execute payment rejection', () => {
  it('exposes a safe non-automatic action from the API-key client itself', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(base), { status: 402 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QverisClient({ apiKey: crypto.randomUUID(), baseUrl: 'https://unit.test/api/v1' });
    try {
      await client.executeTool('fixture.tool', { search_id: 'fixture', session_id: 'fixture', parameters: {} });
      throw new Error('expected rejection');
    } catch (error) {
      const value = error as {
        next_action?: { action: string; automatic: boolean };
        details?: unknown;
        message: string;
      };
      expect(value.next_action).toMatchObject({ action: 'review_billing', automatic: false });
      expect(JSON.stringify(value)).not.toContain('private-upstream');
      expect(JSON.stringify(value.details)).not.toContain('remaining_credits');
    }
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it.each(cases)(
    '%s: handles direct API client and MCP without leaking or retrying',
    async (_label, changes, action) => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ...base, ...changes }), { status: 402 }));
      vi.stubGlobal('fetch', fetchMock);
      const client = new QverisClient({ apiKey: crypto.randomUUID(), baseUrl: 'https://unit.test/api/v1' });
      const result = await executeQverisMcpTool(client, 'fixture', 'call', {
        tool_id: 'fixture.tool',
        search_id: 'fixture',
        params_to_tool: {},
      });
      const body = JSON.parse((result.content[0] as { text: string }).text);
      expect(body.next_action.action).toBe(action);
      expect(body.next_action.automatic).toBe(false);
      expect(body.next_action.requires_user).toBe(true);
      expect(JSON.stringify(body)).not.toContain('private-upstream');
      expect(body.remaining_credits).toBeUndefined();
      expect(body.details).toBeUndefined();
      if (action === 'review_billing') expect(body.dispatch).toBe(false);
      else expect(body.idempotency_key).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it.each(cases)('%s: handles the embedded client Execute error', async (_label, changes, action) => {
    const client = {
      executeTool: vi.fn().mockRejectedValue({
        status: 402,
        message: 'private upstream',
        details: { ...base, ...changes },
        idempotency_key: 'fixture-key',
      }),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture',
      params_to_tool: {},
    });
    const body = JSON.parse((result.content[0] as { text: string }).text);
    expect(body.next_action.action).toBe(action);
    expect(JSON.stringify(body)).not.toContain('private');
    expect(body.details).toBeUndefined();
    expect(client.executeTool).toHaveBeenCalledOnce();
  });

  it('does not treat a preflight error as an Execute rejection', async () => {
    const client = {
      probeTool: vi.fn().mockRejectedValue({ status: 402, message: 'failure', details: base }),
      executeTool: vi.fn(),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture',
      params_to_tool: {},
      require_zero_quote: true,
    });
    const body = JSON.parse((result.content[0] as { text: string }).text);
    expect(body.next_action.action).not.toBe('review_billing');
    expect(client.executeTool).not.toHaveBeenCalled();
  });
});
