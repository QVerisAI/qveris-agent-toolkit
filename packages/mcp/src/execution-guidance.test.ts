import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { executeQverisMcpTool } from './index.js';
import type { QverisClient } from './api/client.js';
import { probeGuidance, withCatalogGuidance } from './execution-guidance.js';
import type { ProbeResponse } from './types.js';

it.each([
  ['confirm_budget', 'confirm_budget'],
  ['recharge', 'add_credits'],
  ['inspect', 'inspect'],
] as const)('preserves the explicit %s recovery in a blocked execution envelope', (next, expected) => {
  const probe = {
    executable: true,
    schema: { valid: true },
    quote: { currency: 'credits', estimate_credits: 1, exact: false },
    execution_restrictions: {
      callable: false,
      next_action: next,
      blocked_actions: ['execute'],
      allowed_actions: ['discover', 'inspect', 'probe', next],
    },
    recovery: { next_action: next },
  } as ProbeResponse;
  expect(probeGuidance(probe, true)).toMatchObject({ action: expected, automatic: false });
  expect(
    probeGuidance(
      { ...probe, execution_restrictions: { ...probe.execution_restrictions!, authentication: 'required' } },
      true,
    ).action,
  ).toBe('stop_and_review_preflight');
});

it('distinguishes a legacy missing restriction envelope from an incomplete one', () => {
  const base = {
    executable: true,
    status: 1,
    schema: { valid: true },
    quote: { currency: 'credits', estimate_credits: 0, exact: true },
  };
  expect(probeGuidance(base as ProbeResponse, true).action).toBe('review_and_call');
  const partial = { ...base, execution_restrictions: { next_action: 'execute' } } as unknown as ProbeResponse;
  expect(probeGuidance(partial, true)).toMatchObject({
    action: 'stop_and_review_preflight',
    reason: 'conflicting_or_malformed_probe',
  });
});

it.each([
  { authentication: 'required' },
  { callable: false },
  { blocked_actions: ['execute'] },
  { allowed_actions: ['inspect'] },
  { eligibility: 'required' },
  { license: 'required' },
  { authentication: 'required', next_action: 'confirm_budget' },
])('prioritizes explicit restrictions over an estimated quote: %j', (execution_restrictions) => {
  const probe = {
    executable: true,
    schema: { valid: true },
    execution_restrictions,
    quote: { currency: 'credits', estimate_credits: 1, exact: false },
  } as ProbeResponse;
  expect(probeGuidance(probe, true).action).toBe('stop_and_review_preflight');
});

it.each([undefined, 'routing', 'full'])(
  'preserves explicit catalog restrictions in discovery view %s',
  async (view) => {
    const restrictions = { authentication: 'required' };
    const client = {
      searchTools: vi.fn().mockResolvedValue({
        search_id: 'fixture',
        results: [
          {
            tool_id: 'fixture.tool',
            execution_restrictions: restrictions,
            execution_guidance: { action: 'review_and_call' },
          },
        ],
      }),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'discover', {
      query: 'fixture',
      ...(view && { view }),
    });
    const body = JSON.parse((result.content[0] as { text: string }).text);
    expect(body.results[0].execution_restrictions).toEqual(restrictions);
    expect(body.results[0].execution_guidance.action).toBe('stop_and_review_preflight');
  },
);

it('keeps an explicit direct call independent of optional preflight', async () => {
  const client = {
    executeTool: vi.fn().mockResolvedValue({ success: true, execution_id: 'fixture' }),
    probeTool: vi.fn(),
  } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'fixture', 'call', {
    tool_id: 'fixture.tool',
    search_id: 'fixture',
    params_to_tool: {},
  });
  expect(result.isError).not.toBe(true);
  expect(client.executeTool).toHaveBeenCalledOnce();
  expect(client.probeTool).not.toHaveBeenCalled();
});

it('returns the restriction first through the Probe endpoint', async () => {
  const client = {
    probeTool: vi.fn().mockResolvedValue({
      executable: true,
      schema: { valid: true },
      execution_restrictions: { authentication: 'required', next_action: 'confirm_budget' },
      quote: { currency: 'credits', estimate_credits: 1, exact: false },
    }),
  } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'fixture', 'probe', { tool_id: 'fixture.tool' });
  const body = JSON.parse((result.content[0] as { text: string }).text);
  expect(body.execution_guidance.action).toBe('stop_and_review_preflight');
});

it('blocks a guarded Call when Probe restrictions are incomplete', async () => {
  const client = {
    probeTool: vi.fn().mockResolvedValue({
      executable: true,
      schema: { valid: true },
      execution_constraints_supported: ['require_zero_quote_v1'],
      execution_restrictions: { next_action: 'execute' },
      quote: { currency: 'credits', estimate_credits: 0, exact: true },
    }),
    executeTool: vi.fn(),
  } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'fixture', 'call', {
    tool_id: 'fixture.tool',
    search_id: 'fixture',
    params_to_tool: {},
    require_zero_quote: true,
  });
  expect(result.isError).toBe(true);
  expect(client.executeTool).not.toHaveBeenCalled();
});

it.each([
  { label: 'ready', extra: {}, expected: 'review_and_call' },
  {
    label: 'budget',
    extra: { execution_restrictions: { callable: false, next_action: 'confirm_budget' } },
    expected: 'confirm_budget',
  },
  { label: 'permission', extra: { reason: 'insufficient_scope' }, expected: 'request_qveris_execute_scope' },
  { label: 'forbidden', extra: { reason: 'region_restricted' }, expected: 'select_allowed_provider' },
  {
    label: 'conflict',
    extra: { execution_restrictions: { callable: false, blocked_actions: ['execute'], next_action: 'execute' } },
    expected: 'stop_and_review_preflight',
  },
])('adds resolution context without changing $label protections', ({ extra, expected }) => {
  const base = { exists: true, executable: true, status: 1, schema: { valid: true }, ...extra } as ProbeResponse;
  const before = probeGuidance(base, false);
  const after = probeGuidance({ ...base, schema: { valid: true, unverified_parameters: ['fixture'] } }, false);
  expect(before.action).toBe(expected);
  expect(after.action).toBe(before.action);
  expect(after.reason).toBe(before.reason);
  expect(after.automatic).toBe(false);
  expect(after.message).toMatch(/structure.*unverified/i);
  expect(after.message).toMatch(/declared.*resolution.*execution/i);
});

it.each([undefined, null, [], [''], [4]])('does not infer resolution from absent or malformed evidence %j', (names) => {
  const base = { executable: true, schema: { valid: true } } as ProbeResponse;
  const variant = { ...base, schema: { valid: true, unverified_parameters: names } } as ProbeResponse;
  expect(probeGuidance(variant, false)).toEqual(probeGuidance(base, false));
});

it('does not describe contradictory schema evidence as validated', () => {
  const schema = { valid: true, violations: [{ type: 'invalid', message: 'invalid' }] };
  const base = { executable: true, schema } as ProbeResponse;
  const withNames = { ...base, schema: { ...schema, unverified_parameters: ['fixture'] } };
  expect(probeGuidance(withNames, false)).toEqual(probeGuidance(base, false));
  expect(probeGuidance(withNames, false).action).toBe('stop_and_review_preflight');
});

it('explains that a dynamic quote cannot enforce a hard budget without suggesting another Probe', () => {
  const probe = {
    executable: true,
    schema: { valid: true },
    quote: { exact: false, currency: 'credits', estimate_credits: 1 },
    execution_restrictions: { callable: false, next_action: 'confirm_budget' },
    recovery: { next_action: 'confirm_budget' },
  } as unknown as ProbeResponse;
  const advice = probeGuidance(probe, true);
  expect(advice.action).toBe('confirm_budget');
  expect(advice.message).toMatch(/quote is not a spending cap/i);
  expect(advice.message).toMatch(/server-enforced credit budget/i);
  expect(advice.message).not.toMatch(/probe|retry/i);
});

it('reports an explicit insufficient-balance recovery before generic budget confirmation', () => {
  const probe = {
    exists: true,
    executable: true,
    status: 1,
    schema: { valid: true },
    execution_restrictions: { callable: false, next_action: 'recharge' },
    recovery: { next_action: 'recharge' },
  } as unknown as Parameters<typeof probeGuidance>[0];
  expect(probeGuidance(probe, false).action).toBe('add_credits');
});
it.each([
  { authentication: 'required' },
  { eligibility: 'required' },
  { license: 'required' },
  { blocked_actions: ['execute'] },
])('does not advise execute when current preflight carries an unresolved restriction: %j', (restriction) => {
  const wire = {
    executable: true,
    schema: { valid: true },
    recovery: { next_action: 'execute' },
    execution_restrictions: { callable: true, next_action: 'execute', ...restriction },
  } as unknown as ProbeResponse;
  expect(probeGuidance(wire, false).action).toBe('stop_and_review_preflight');
});

it('does not override budget confirmation with an execute action', () => {
  const wire = {
    executable: true,
    schema: { valid: true },
    recovery: { next_action: 'execute' },
    execution_restrictions: { callable: true, next_action: 'confirm_budget' },
  } as unknown as ProbeResponse;
  expect(probeGuidance(wire, false).action).toBe('confirm_budget');
});

it.each([
  { callable: false, blocked_actions: ['execute'] },
  { callable: true, next_action: 'confirm_budget' },
  { callable: true, next_action: 'authorize' },
  { callable: true, license: 'required' },
  { callable: true, allowed_actions: ['discover', 'inspect'] },
  { callable: true, authentication: 'required' },
])('does not forward execution advice that conflicts with restrictions: %j', (restrictions) => {
  const wire = {
    results: [
      { tool_id: 't', execution_restrictions: restrictions, execution_guidance: { action: 'review_and_call' } },
    ],
  };
  expect(withCatalogGuidance(wire as never)).toMatchObject({
    results: [
      {
        execution_restrictions: restrictions,
        execution_guidance: { action: 'stop_and_review_preflight', reason: 'conflicting_catalog_guidance' },
      },
    ],
  });
  const noAdvice = { results: [{ tool_id: 't', execution_restrictions: restrictions }] };
  expect(withCatalogGuidance(noAdvice as never)).toEqual(noAdvice);
});

it('never retains executable advice in a public read-only context', () => {
  const wire = {
    search_id: 'pub_fixture',
    results: [{ tool_id: 't', execution_restrictions: {}, execution_guidance: { action: 'review_and_call' } }],
  };
  expect(withCatalogGuidance(wire as never)).toMatchObject({
    execution_guidance: { action: 'connect_qveris_execution' },
    results: [{ execution_guidance: { action: 'connect_qveris_execution' } }],
  });
});

interface ProbeCase {
  name: string;
  catalog: Record<string, unknown>;
  probe: string | null;
  next_action: string;
  safe_fix?: string;
  callable: boolean;
}
const fixture = JSON.parse(
  readFileSync(new URL('../../../contracts/tool-access-guidance.v1.json', import.meta.url), 'utf8'),
) as {
  probe_cases: ProbeCase[];
  tool_id: string;
  parameters: Record<string, string>;
};
const expected: Record<string, string> = {
  execute: 'review_and_call',
  switch_provider: 'select_allowed_provider',
  insufficient_scope: 'request_qveris_execute_scope',
  oauth2_signin_required: 'sign_in_to_provider',
  delegation_budget_not_supported: 'change_delegation_or_select_provider',
  invalid_schema: 'correct_parameters',
  unknown_quote: 'confirm_budget',
};

it('keeps quote-only results separate from input validation and respects explicit restrictions', async () => {
  for (const next_action of ['execute', 'probe']) {
    const wire = {
      executable: true,
      status: 1,
      exists: true,
      execution_restrictions: { next_action, callable: next_action === 'execute' },
      recovery: { next_action },
      quote: { currency: 'credits', exact: true, estimate_credits: 0 },
    };
    const executeTool = vi.fn();
    const client = { probeTool: vi.fn().mockResolvedValue(wire), executeTool } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'session', 'probe', {
      tool_id: fixture.tool_id,
      checks: ['quote'],
      parameters: fixture.parameters,
    });
    expect(result.structuredContent).toMatchObject({
      ...wire,
      execution_guidance:
        next_action === 'execute'
          ? { action: 'review_and_call', reason: 'schema_not_checked', automatic: false }
          : { action: 'stop_and_review_preflight', automatic: false },
    });
    expect(executeTool).not.toHaveBeenCalled();
  }
});

it.each(['discover', 'cache'])('uses a matching %s route without Inspect or Probe', async (source) => {
  const route = { tool_id: fixture.tool_id, search_id: 'auth-route' };
  const searchTools = vi.fn().mockResolvedValue({ search_id: route.search_id, results: [{ tool_id: route.tool_id }] });
  const getToolsByIds = vi.fn();
  const probeTool = vi.fn();
  const executeTool = vi.fn().mockResolvedValue({ execution_id: 'new-execution', success: true });
  const client = { searchTools, getToolsByIds, probeTool, executeTool } as unknown as QverisClient;
  if (source === 'discover') {
    const discovered = await executeQverisMcpTool(client, 'session', 'discover', { query: 'lookup' });
    expect(discovered.structuredContent?.search_id).toBe(route.search_id);
  }
  const current = { target: 'current-object' };
  const call = await executeQverisMcpTool(client, 'session', 'call', { ...route, params_to_tool: current });
  expect(call.isError).not.toBe(true);
  expect(searchTools).toHaveBeenCalledTimes(source === 'discover' ? 1 : 0);
  expect(getToolsByIds).not.toHaveBeenCalled();
  expect(probeTool).not.toHaveBeenCalled();
  expect(executeTool).toHaveBeenCalledTimes(1);
  expect(executeTool).toHaveBeenCalledWith(
    route.tool_id,
    expect.objectContaining({ parameters: current, search_id: route.search_id }),
  );
});

it.each(['probe', 'confirm_budget', 'inspect'])(
  'preserves catalog evidence without adding a mandatory chain: %s',
  (action) => {
    const wire = {
      search_id: 's',
      results: [{ tool_id: 't', execution_restrictions: { callable: false, next_action: action } }],
    };
    expect(withCatalogGuidance(wire as never)).toEqual(wire);
  },
);

it('keeps explicit prohibition guidance', () => {
  const wire = { search_id: 's', results: [{ tool_id: 't', execution_restrictions: { license: 'restricted' } }] };
  expect(withCatalogGuidance(wire as never)).toMatchObject({
    results: [{ execution_guidance: { action: 'select_allowed_provider' } }],
  });
});

it('retains upstream authorization and budget guidance without changing its content', () => {
  for (const action of ['authorize', 'confirm_budget']) {
    const wire = {
      results: [
        {
          tool_id: 't',
          execution_restrictions: { callable: false, next_action: action },
          execution_guidance: { action, reason: 'fixture' },
        },
      ],
    };
    expect(withCatalogGuidance(wire as never)).toEqual(wire);
  }
});

for (const row of fixture.probe_cases) {
  if (row.probe === null) continue;
  it(`presents producer fixture: ${row.name}`, async () => {
    const denied = [
      'insufficient_scope',
      'oauth2_signin_required',
      'delegation_budget_not_supported',
      'tool_unavailable',
    ].includes(row.probe ?? '');
    const wire = {
      executable: !denied,
      ...(denied && { reason: row.probe }),
      execution_restrictions: { ...row.catalog, callable: row.callable, next_action: row.next_action },
      recovery: { next_action: row.next_action, safe_fixes: row.safe_fix ? [row.safe_fix] : [] },
      schema: { valid: row.probe !== 'invalid_schema' },
      quote: { currency: 'credits', exact: row.probe !== 'unknown_quote', estimate_credits: 0 },
    };
    const executeTool = vi.fn();
    const client = { probeTool: vi.fn().mockResolvedValue(wire), executeTool } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'session', 'probe', {
      tool_id: fixture.tool_id,
      parameters: fixture.parameters,
      checks: ['schema', 'quote'],
    });
    expect(result.structuredContent).toMatchObject({
      ...wire,
      execution_guidance: { action: expected[row.probe ?? ''] ?? expected[row.next_action], automatic: false },
    });
    expect(executeTool).not.toHaveBeenCalled();
  });
}

it.each([
  'dictionary_contract_conflict',
  'dictionary_contract_invalid',
  'dictionary_contract_unsupported',
  'parameter_contract_conflict',
])('recommends inspecting the contract for a %s schema violation', async (code) => {
  const wire = {
    executable: false,
    schema: { valid: false, violations: [{ type: code, message: 'Source contract cannot validate this request.' }] },
    recovery: {
      next_action: 'probe',
      retryable: false,
      missing_fields: [],
      safe_fixes: [],
      provider_fallback: false,
    },
  };
  const executeTool = vi.fn();
  const client = { probeTool: vi.fn().mockResolvedValue(wire), executeTool } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'session', 'probe', { tool_id: 'fixture', parameters: {} });
  expect(result.structuredContent).toMatchObject({
    ...wire,
    execution_guidance: { action: 'inspect', reason: code, automatic: false },
  });
  expect(executeTool).not.toHaveBeenCalled();
});

it('still recommends correcting user inputs for ordinary schema violations', async () => {
  const wire = {
    executable: false,
    schema: { valid: false, violations: [{ type: 'missing', param: 'field', message: 'Required' }] },
    recovery: {
      next_action: 'probe',
      retryable: true,
      missing_fields: ['field'],
      safe_fixes: [],
      provider_fallback: false,
    },
  };
  const executeTool = vi.fn();
  const client = { probeTool: vi.fn().mockResolvedValue(wire), executeTool } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'session', 'probe', { tool_id: 'fixture', parameters: {} });
  expect(result.structuredContent).toMatchObject({
    ...wire,
    execution_guidance: { action: 'correct_parameters', automatic: false },
  });
  expect(executeTool).not.toHaveBeenCalled();
});

it('honors an explicit contract refresh action without executing it', () => {
  const probe = {
    schema: { valid: false, violations: [] },
    recovery: { next_action: 'refresh_contract' },
  } as unknown as ProbeResponse;
  expect(probeGuidance(probe, false)).toMatchObject({
    action: 'inspect',
    reason: 'contract_refresh_required',
    automatic: false,
  });
});

it.each([
  'dictionary_contract_conflict',
  'dictionary_contract_invalid',
  'dictionary_contract_unsupported',
  'parameter_contract_conflict',
])('does not override a prohibition for %s', (code) => {
  const probe = {
    schema: { valid: false, violations: [{ type: code }] },
    execution_restrictions: { license: 'restricted' },
    recovery: { next_action: 'inspect' },
  } as unknown as ProbeResponse;
  expect(probeGuidance(probe, false)).toMatchObject({ action: 'select_allowed_provider', automatic: false });
});

it('does not confirm billing, preflight or execute a Call with a public context', async () => {
  const probeTool = vi.fn();
  const executeTool = vi.fn();
  const confirm = vi.fn();
  const client = { probeTool, executeTool } as unknown as QverisClient;
  const result = await executeQverisMcpTool(
    client,
    'session',
    'call',
    {
      tool_id: fixture.tool_id,
      search_id: 'pub_example',
      params_to_tool: fixture.parameters,
      require_zero_quote: true,
    },
    undefined,
    confirm,
  );
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    code: 'AUTH_PUBLIC_CONTEXT',
    next_action: { action: 'connect_qveris_execution' },
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(probeTool).not.toHaveBeenCalled();
  expect(executeTool).not.toHaveBeenCalled();
});

it('reports restricted zero-quote preflight without dispatch or settlement recovery', async () => {
  const executeTool = vi.fn();
  const client = {
    probeTool: vi.fn().mockResolvedValue({ executable: false, reason: 'delegation_budget_not_supported' }),
    executeTool,
  } as unknown as QverisClient;
  const result = await executeQverisMcpTool(client, 'session', 'call', {
    tool_id: fixture.tool_id,
    search_id: 'authenticated-context',
    params_to_tool: fixture.parameters,
    require_zero_quote: true,
  });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    next_action: { action: 'change_delegation_or_select_provider', reason: 'delegation_budget_not_supported' },
  });
  expect(executeTool).not.toHaveBeenCalled();
});
