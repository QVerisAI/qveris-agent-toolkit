import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { Qveris, type CallOptions, type ProbeOptions } from './client.js';
import { getQverisTools } from './integrations/ai.js';

interface RequestContract {
  body: Record<string, unknown>;
  javascript: Record<string, string>;
}
const contracts = JSON.parse(
  readFileSync(new URL('../../../contracts/public-client-requests.v1.json', import.meta.url), 'utf8'),
) as Record<'call' | 'probe', RequestContract>;

afterEach(() => vi.unstubAllGlobals());

test.each([undefined, 'tenant-user', '用户/tenant-a'])(
  'adapter preserves host OAuth identity through actual HTTP: %s',
  async (subUserId) => {
    const fetch = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ execution_id: 'exec-adapter', success: true }), { status: 200 })),
      );
    vi.stubGlobal('fetch', fetch);
    const client = new Qveris({ apiKey: '<fixture-key>' });
    await client.probe('tool-fixture', { subUserId });
    const tools = getQverisTools(client, { subUserId });
    await tools.qveris_call.execute!(
      { tool_id: 'tool-fixture', params_to_tool: {} },
      { toolCallId: 'call-fixture', messages: [] },
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of fetch.mock.calls as [string, RequestInit][]) {
      const body = JSON.parse(init.body as string);
      expect(Object.hasOwn(body, 'sub_user_id')).toBe(subUserId !== undefined);
      expect(body.sub_user_id).toBe(subUserId);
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
  const client = new Qveris({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
  const response = await client.call('tool-fixture', { parameters: {}, respondWith: 'summary' });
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
  const client = new Qveris({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
  const response = await client.call('tool-fixture', {
    parameters: {},
    respondWith: 'full',
  });
  expect(response.result).toEqual(result);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each(['strict', 'legacyOptionalFields'] as const)(
  'identity rejection never falls back to another identity in %s mode',
  async (compatibilityMode) => {
    const fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            detail: [{ type: 'extra_forbidden', loc: ['body', 'sub_user_id'], msg: 'Unsupported identity' }],
          }),
          { status: 422 },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await expect(
        new Qveris({ apiKey: '<fixture-key>' }).call('tool-fixture', {
          parameters: {},
          subUserId: 'tenant-user-fixture',
          compatibilityMode,
        }),
      ).rejects.toMatchObject({ status: 422 });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  },
);

test.each(['call', 'probe'] as const)(
  '%s forwards every published field to HTTP without changing identity',
  async (operation) => {
    for (const identity of [undefined, 'tenant-user-fixture', '用户/tenant-A']) {
      const contract = contracts[operation];
      const body = { ...contract.body };
      if (identity === undefined) delete body.sub_user_id;
      else body.sub_user_id = identity;
      const options = Object.fromEntries(Object.entries(body).map(([key, value]) => [contract.javascript[key], value]));
      const fetch = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ execution_id: 'exec-fixture', success: true, result: {} }), { status: 200 }),
        );
      vi.stubGlobal('fetch', fetch);
      const client = new Qveris({ apiKey: '<fixture-key>', baseUrl: 'https://qveris.ai/api/v1' });
      // Compile-time field coverage is separately checked against these fixtures.
      if (operation === 'call') await client.call('tool/fixture', options as unknown as CallOptions);
      else await client.probe('tool/fixture', options as ProbeOptions);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
      expect(new URL(url).searchParams.get('tool_id')).toBe('tool/fixture');
      expect(JSON.parse(init.body as string)).toEqual(body);
    }
  },
);

test.each([undefined, false, true])(
  'Call forwards the explicit zero-quote guard without preflight or replay: %s',
  async (requireZeroQuote) => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ execution_id: 'exec-guard', success: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await new Qveris({ apiKey: '<fixture-key>' }).call('tool-fixture', { parameters: {}, requireZeroQuote });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/v1/tools/execute');
    const body = JSON.parse(init.body);
    expect(Object.hasOwn(body, 'require_zero_quote')).toBe(requireZeroQuote !== undefined);
    expect(body.require_zero_quote).toBe(requireZeroQuote);
  },
);

test.each([
  { maxCredits: 1 },
  { maxCredits: 0 },
  { max_credits: 0 },
  { max_credits: null },
  { require_zero_quote: true },
  { require_zero_quote: false },
  { require_zero_quote: 'true' },
  { requireZeroQuote: true, require_zero_quote: false },
  { requireZeroQuote: 'true' },
  { requireZeroQuote: null },
  { requireZeroQuote: 1 },
])('rejects unsupported or malformed call cost controls before network: %j', async (extra) => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const options = { parameters: {}, ...extra } as unknown as CallOptions;
  const expected = 'maxCredits' in extra || 'max_credits' in extra ? /server-enforced/ : /requireZeroQuote/;
  await expect(new Qveris({ apiKey: '<fixture-key>' }).call('tool-fixture', options)).rejects.toThrow(expected);
  expect(fetch).not.toHaveBeenCalled();
});

test('business parameters with cost-shaped names remain intact', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ execution_id: 'exec-fixture', success: true }), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  const parameters = { maxCredits: 1, max_credits: 0, requireZeroQuote: false, require_zero_quote: true };
  await new Qveris({ apiKey: '<fixture-key>' }).call('tool-fixture', { parameters, requireZeroQuote: true });
  expect(fetch).toHaveBeenCalledOnce();
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.parameters).toEqual(parameters);
  expect(body.require_zero_quote).toBe(true);
});

test('a rejected zero-quote guard remains a single submission and cannot use legacy replay', async () => {
  const fetch = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify({ detail: [{ type: 'extra_forbidden', loc: ['body', 'require_zero_quote'] }] }), {
        status: 422,
      }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const client = new Qveris({ apiKey: '<fixture-key>', maxRetries: 3 });
  await expect(client.call('tool-fixture', { parameters: {}, requireZeroQuote: true })).rejects.toMatchObject({
    status: 422,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(
    client.call('tool-fixture', { parameters: {}, requireZeroQuote: true, compatibilityMode: 'legacyOptionalFields' }),
  ).rejects.toThrow(/requires strict compatibility mode/);
  expect(fetch).toHaveBeenCalledTimes(1);
});
