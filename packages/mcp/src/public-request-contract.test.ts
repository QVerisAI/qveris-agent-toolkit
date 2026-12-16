import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterEach, expect, test, vi } from 'vitest';
import { QverisClient } from './api/client.js';
import { executeQverisMcpTool } from './index.js';
import { executeExecuteTool, executeToolSchema, type ExecuteToolInput } from './tools/execute.js';
import { executeProbeTool, probeToolSchema, type ProbeToolInput } from './tools/probe.js';

interface RequestContract {
  body: Record<string, unknown>;
  mcp: Record<string, string>;
}
const contracts = JSON.parse(
  readFileSync(new URL('../../../contracts/public-client-requests.v1.json', import.meta.url), 'utf8'),
) as Record<'call' | 'probe', RequestContract>;
afterEach(() => vi.unstubAllGlobals());

const ajv = new Ajv2020.default({ strict: false, strictNumbers: true });

test.each([
  { label: 'valid', patch: {}, allowed: true },
  { label: 'legacy absent identity', patch: { tool_id: undefined, execution_restrictions: undefined }, allowed: true },
  { label: 'stale catalog evidence', patch: { verification_status: 'stale' }, allowed: true },
  { label: 'wrong tool', patch: { tool_id: 'other.fixture' }, allowed: false },
  { label: 'constraint string', patch: { execution_constraints_supported: 'require_zero_quote_v10' }, allowed: false },
  {
    label: 'malformed violations',
    patch: { schema: { valid: true, violations: { type: 'invalid' } } },
    allowed: false,
  },
  {
    label: 'malformed allowed actions',
    patch: { execution_restrictions: { callable: true, next_action: 'execute', allowed_actions: 'inspect' } },
    allowed: false,
  },
  {
    label: 'malformed blocked actions',
    patch: { execution_restrictions: { callable: true, next_action: 'execute', blocked_actions: 'execute' } },
    allowed: false,
  },
])('guarded actual client rejects or accepts $label without replay', async ({ patch, allowed }) => {
  const fetch = vi.fn().mockImplementation(async (url: string) => {
    const pathname = new URL(url).pathname;
    if (pathname.endsWith('/probe'))
      return Response.json({
        tool_id: 'fixture.tool',
        exists: true,
        status: 1,
        executable: true,
        execution_constraints_supported: ['require_zero_quote_v1'],
        schema: { valid: true },
        quote: { exact: true, estimate_credits: 0, currency: 'credits' },
        execution_restrictions: { callable: true, next_action: 'execute' },
        ...patch,
      });
    expect(pathname.endsWith('/execute')).toBe(true);
    return Response.json({ success: true, execution_id: 'fixture-execution' });
  });
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://fixture.invalid/api/v1' });
  const result = await executeQverisMcpTool(
    client,
    'fixture',
    'execute_tool',
    {
      tool_id: 'fixture.tool',
      search_id: 'fixture-search',
      params_to_tool: {},
      require_zero_quote: true,
    },
    () => {},
  );
  expect(Boolean(result.isError)).toBe(!allowed);
  expect(fetch).toHaveBeenCalledTimes(allowed ? 2 : 1);
});

test('inexact price with valid schema is not advised as ready to Call', async () => {
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      executable: true,
      schema: { valid: true },
      quote: { currency: 'credits', estimate_credits: 1, exact: false },
    }),
  );
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://fixture.invalid/api/v1' });
  const result = await executeQverisMcpTool(client, 'fixture', 'probe', {
    tool_id: 'fixture.tool',
    parameters: {},
    checks: ['schema', 'quote'],
  });
  expect((result.structuredContent?.execution_guidance as { action: string }).action).not.toBe('review_and_call');
  expect(fetch).toHaveBeenCalledOnce();
});

test('ordinary Call refuses an unsupported credit cap without sending a request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://fixture.invalid/api/v1' });
  const confirm = vi.fn().mockResolvedValue(true);
  const result = await executeQverisMcpTool(
    client,
    'fixture',
    'call',
    {
      tool_id: 'fixture.tool',
      search_id: 'fixture-search',
      params_to_tool: {},
      max_credits: 1,
    },
    () => {},
    confirm,
  );
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toMatch(/max_credits.*not enforced/i);
  expect(fetch).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

test.each([true, false])('ordinary Call with host confirmation %s does not force Probe', async (approved) => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ success: true, execution_id: 'fixture-execution' }), { status: 200 }),
    );
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://fixture.invalid/api/v1' });
  const confirm = vi.fn().mockResolvedValue(approved);
  const response = await executeQverisMcpTool(
    client,
    'fixture',
    'call',
    { tool_id: 'fixture.tool', search_id: 'fixture-search', params_to_tool: {} },
    () => {},
    confirm,
  );
  expect(confirm).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(approved ? 1 : 0);
  if (approved) expect(String(fetch.mock.calls[0][0])).toContain('/tools/execute');
  expect(Boolean(response.isError)).toBe(!approved);
});

test.each([
  { label: 'trusted response', extra: {}, hint: true, action: 'reconcile_settlement' },
  {
    label: 'untrusted nested code',
    extra: { error_code: null, result: { error_code: 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER' } },
    hint: false,
    action: 'reconcile_settlement',
  },
  {
    label: 'upstream action',
    extra: { next_action: { action: 'request_permission' } },
    hint: false,
    action: 'reconcile_settlement',
  },
  {
    label: 'upstream matching action',
    extra: {
      next_action: {
        action: 'reconcile_settlement',
        automatic: false,
        requires_user: false,
        missing_fields: [],
        reason: 'call_failed_after_submission',
      },
    },
    hint: false,
    action: 'reconcile_settlement',
  },
  {
    label: 'upstream recovery',
    extra: { recovery: { action: 'lookup_execution' } },
    hint: false,
    action: 'reconcile_settlement',
  },
  {
    label: 'manual review',
    extra: { settlement_review: { reason_code: 'review_required' } },
    hint: false,
    action: 'manual_settlement_review',
  },
])('real client preserves guidance boundaries: $label', async ({ extra, hint, action }) => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        success: false,
        execution_id: 'fixture-execution',
        error_code: 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER',
        ...extra,
      }),
      { status: 200 },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://fixture.invalid/api/v1' });
  const response = await executeQverisMcpTool(client, 'fixture', 'call', {
    tool_id: 'fixture.tool',
    search_id: 'fixture-search',
    params_to_tool: {},
  });
  const data = JSON.parse(response.content[0].text);
  expect(Boolean(data.parameter_guidance)).toBe(hint);
  expect(data.next_action.action).toBe(action);
  expect(data.next_action.automatic).toBe(false);
  expect(response.structuredContent).toEqual(data);
  expect(fetch).toHaveBeenCalledOnce();
});
const validateCall = ajv.compile(executeToolSchema);
const publicSchemas = JSON.parse(
  readFileSync(new URL('../../../docs/openapi/qveris-public-api.openapi.json', import.meta.url), 'utf8'),
).components.schemas;
const validateRestLimit = ajv.compile(publicSchemas.PublicExecuteToolRequest.properties.max_response_size);

test.each([undefined, -1, 1, 20480, 0, -2, -0.5, 1.5, NaN, Infinity, '1', null])(
  'MCP and REST enforce the same response limit: %s',
  async (value) => {
    const valid =
      value === undefined || value === -1 || (typeof value === 'number' && Number.isInteger(value) && value > 0);
    const input = {
      tool_id: 'tool-fixture',
      search_id: 'search-fixture',
      params_to_tool: {},
      ...(value !== undefined && { max_response_size: value }),
    };
    expect(validateCall(input)).toBe(valid);
    if (value !== undefined) expect(validateRestLimit(value)).toBe(valid);
    const client = new QverisClient({ apiKey: '<fixture-key>' });
    const execute = vi.spyOn(client, 'executeTool').mockResolvedValue({ execution_id: 'exec-fixture', success: true });
    if (valid) {
      await executeExecuteTool(client, input as ExecuteToolInput, 'session');
      expect(execute).toHaveBeenCalledOnce();
    } else {
      await expect(executeExecuteTool(client, input as ExecuteToolInput, 'session')).rejects.toThrow(
        'max_response_size',
      );
      expect(execute).not.toHaveBeenCalled();
    }
  },
);

const summaryCases = JSON.parse(
  readFileSync(new URL('../../../contracts/result-delivery.v1.json', import.meta.url), 'utf8'),
).summary_cases as Array<{ id: string; success: boolean; result: Record<string, unknown> }>;

test.each(summaryCases)('preserves shared summary payload: $id', async ({ success, result }) => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ execution_id: 'exec-summary', success, result }), { status: 200 }),
      ),
  );
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
  const response = await client.executeTool('tool-fixture', {
    parameters: {},
    respond_with: 'summary',
    search_id: 'search-fixture',
  });
  expect(response.result).toEqual(result);
  expect(response.success).toBe(success);
});

test.each([
  { vendor: 'value', nested: { respond_with: 'provider-owned' } },
  { respond_with: 'full', data: { respond_with: 'summary', arbitrary: true } },
  [1, null, { nested: true }],
  'text',
  0,
  false,
  null,
])('full delivery preserves raw JSON without wrapping or reinterpreting it: %j', async (result) => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        execution_id: 'exec-fixture',
        success: true,
        result,
      }),
      { status: 200 },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
  const response = await client.executeTool('tool-fixture', {
    parameters: {},
    respond_with: 'full',
    search_id: 'search-fixture',
  });
  expect(response.result).toEqual(result);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each(['call', 'probe'] as const)(
  '%s exposes and forwards every public field through the complete MCP path',
  async (operation) => {
    const contract = contracts[operation];
    const schema = operation === 'call' ? executeToolSchema : probeToolSchema;
    expect(Object.keys(schema.properties).sort()).toEqual(
      ['tool_id', ...Object.keys(contract.body).map((key) => contract.mcp[key] ?? key)].sort(),
    );
    for (const identity of [undefined, 'tenant-user-fixture', '用户/tenant-A']) {
      const body = { ...contract.body };
      if (identity === undefined) delete body.sub_user_id;
      else body.sub_user_id = identity;
      const input = {
        tool_id: 'tool/fixture',
        ...Object.fromEntries(Object.entries(body).map(([key, value]) => [contract.mcp[key] ?? key, value])),
      };
      const fetch = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ execution_id: 'exec-fixture', success: true, result: {} }), { status: 200 }),
        );
      vi.stubGlobal('fetch', fetch);
      const client = new QverisClient({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
      if (operation === 'call')
        await executeExecuteTool(client, input as unknown as ExecuteToolInput, 'fallback-session');
      else await executeProbeTool(client, input as ProbeToolInput);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
      expect(new URL(url).searchParams.get('tool_id')).toBe('tool/fixture');
      expect(JSON.parse(init.body as string)).toEqual(body);
    }
  },
);
