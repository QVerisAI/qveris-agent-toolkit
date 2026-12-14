import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QverisClient } from '../api/client.js';
import { createQverisServer } from '../index.js';
import { createDirectResource, parseDirectContract, type Variant } from './direct-resource.js';

const contract = parseDirectContract({
  tool_id: 'fixture.resource.v1',
  read_only_confirmed: true,
  fields: [{ name: 'objects', type: 'string_list', description: 'Object keys' }],
  object_input: 'objects',
  approved_objects: ['fixture_a', 'fixture_b'],
  object_output: 'object_key',
  timestamp_field: 'observed_at',
  value_field: 'value',
  output_fields: [
    { name: 'object_key', type: 'string' },
    { name: 'observed_at', type: 'string' },
    { name: 'value', type: 'number' },
  ],
});
const checks = ['schema', 'permissions', 'provider_identity', 'freshness'].map((name) => ({ name, status: 'passed' }));
const details = () => ({
  search_id: 'fixture-search',
  results: [
    {
      tool_id: contract.tool_id,
      verification_status: 'verified',
      verification: { status: 'verified', checks, expires_at: '2099-01-01T00:00:00Z' },
      execution_restrictions: { callable: true },
      params: [{ name: 'objects', type: 'array', required: true }],
    },
  ],
});
const probe = () => ({
  verification_status: 'verified',
  executable: true,
  schema: { valid: true },
  execution_constraints_supported: ['require_zero_quote_v1'],
  quote: { exact: true, currency: 'credits', estimate_credits: 0 },
  execution_restrictions: { callable: true, authentication: 'ready', allowed_actions: ['execute'] },
  recovery: { next_action: 'execute' },
});
const response = () => ({
  success: true,
  execution_id: 'fixture-execution',
  tool_id: contract.tool_id,
  result: {
    data: [
      { object_key: 'fixture_a', observed_at: '2026-01-01T00:00:00Z', value: 12, secret_extra: 'omit' },
      { object_key: 'fixture_b', observed_at: '2026-01-01T00:00:00Z', value: 13 },
    ],
  },
});
const args = { objects: ['fixture_a', 'fixture_b'] };

function fake() {
  return {
    getToolsByIds: vi.fn().mockResolvedValue(details()),
    probeTool: vi.fn().mockResolvedValue(probe()),
    executeTool: vi.fn().mockResolvedValue(response()),
  };
}
function action(client: ReturnType<typeof fake>, variant: Variant = 'append', grant = true) {
  return createDirectResource(contract, client as unknown as QverisClient, 'fixture-session', variant, grant);
}
afterEach(() => vi.unstubAllGlobals());

describe('direct resource admission and receipts', () => {
  it('returns actual projected records after one authorized, guarded execute', async () => {
    const client = fake();
    const direct = action(client);
    const result = await direct.invoke(args);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      status: 'completed',
      execution_id: 'fixture-execution',
      settlement_status: 'not_verified',
      data: [
        { object_key: 'fixture_a', value: 12 },
        { object_key: 'fixture_b', value: 13 },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('secret_extra');
    expect(client.getToolsByIds).toHaveBeenCalledTimes(1);
    expect(client.probeTool).toHaveBeenCalledTimes(1);
    expect(client.executeTool).toHaveBeenCalledTimes(1);
    expect(client.executeTool).toHaveBeenCalledWith(
      contract.tool_id,
      expect.objectContaining({
        search_id: 'fixture-search',
        parameters: args,
        require_zero_quote: true,
        respond_with: 'full',
      }),
    );
    expect((await direct.invoke(args)).isError).toBe(true);
    expect(client.executeTool).toHaveBeenCalledTimes(1);
  });

  it('requires an operator-granted one-shot authorization and whitelisted objects', async () => {
    const client = fake();
    expect((await action(client, 'append', false).invoke(args)).structuredContent?.reason).toBe(
      'host_authorization_required',
    );
    expect((await action(client).invoke({ objects: ['unknown'] })).structuredContent?.reason).toBe(
      'object_not_approved',
    );
    expect((await action(client).invoke({ objects: ['fixture_a'], unexpected: 1 })).structuredContent?.reason).toBe(
      'invalid_parameters',
    );
    expect(client.getToolsByIds).not.toHaveBeenCalled();
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it.each(['unverified', 'mismatch', 'expired', 'public', 'missing_permission'])(
    'fails closed for %s resource evidence',
    async (reason) => {
      const client = fake();
      const d = details();
      if (reason === 'unverified') d.results[0].verification_status = 'unverified';
      if (reason === 'mismatch') d.results[0].params[0].type = 'string';
      if (reason === 'expired') d.results[0].verification.expires_at = '2000-01-01T00:00:00Z';
      if (reason === 'public') d.search_id = 'pub_fixture';
      if (reason === 'missing_permission')
        d.results[0].verification.checks = checks.filter((entry) => entry.name !== 'permissions');
      client.getToolsByIds.mockResolvedValue(d);
      expect((await action(client).invoke(args)).isError).toBe(true);
      expect(client.executeTool).not.toHaveBeenCalled();
    },
  );

  it.each(['nonzero', 'unknown', 'guard_missing', 'invalid', 'restricted'])(
    'blocks %s preflight without executing',
    async (reason) => {
      const client = fake();
      const p = probe();
      if (reason === 'nonzero') p.quote.estimate_credits = 1;
      if (reason === 'unknown') p.quote.exact = false;
      if (reason === 'guard_missing') p.execution_constraints_supported = [];
      if (reason === 'invalid') p.schema.valid = false;
      if (reason === 'restricted') p.execution_restrictions.callable = false;
      client.probeTool.mockResolvedValue(p);
      expect((await action(client).invoke(args)).isError).toBe(true);
      expect(client.executeTool).not.toHaveBeenCalled();
    },
  );

  it.each(['object', 'field', 'receipt', 'timestamp'])(
    'does not present an unverified %s as success or resubmit',
    async (failure) => {
      const client = fake();
      const r = response();
      if (failure === 'object') r.result.data[0].object_key = 'other';
      if (failure === 'field') r.result.data[0].value = Number.NaN;
      if (failure === 'receipt') r.tool_id = 'other';
      if (failure === 'timestamp') r.result.data[0].observed_at = 'unknown';
      client.executeTool.mockResolvedValue(r);
      const direct = action(client);
      const result = await direct.invoke(args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent?.execution_id).toBe('fixture-execution');
      await direct.invoke(args);
      expect(client.executeTool).toHaveBeenCalledTimes(1);
    },
  );

  it('preserves a settlement review as an unresolved outcome', async () => {
    const client = fake();
    client.executeTool.mockResolvedValue({
      ...response(),
      settlement_review: { settlement_status: 'review_required' },
    } as ReturnType<typeof response>);
    const direct = action(client);
    const result = await direct.invoke(args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: 'review_required',
      reason: 'settlement_review_required',
      execution_id: 'fixture-execution',
    });
    expect(client.executeTool).toHaveBeenCalledTimes(1);
  });

  it('requires matching prepare in the two-step group and rechecks before its one execution', async () => {
    const client = fake();
    const direct = action(client, 'steps');
    expect((await direct.invoke({ ...args, phase: 'execute' })).structuredContent?.reason).toBe('prepare_required');
    expect((await direct.invoke({ ...args, phase: 'prepare' })).structuredContent?.status).toBe('prepared');
    expect(client.executeTool).not.toHaveBeenCalled();
    expect((await direct.invoke({ ...args, phase: 'execute' })).structuredContent?.status).toBe('completed');
    expect(client.probeTool).toHaveBeenCalledTimes(2);
    expect(client.executeTool).toHaveBeenCalledTimes(1);
  });

  it('keeps name and description variants isolated', () => {
    const client = fake();
    const a = action(client).definition;
    const n = action(client, 'name').definition;
    const d = action(client, 'description').definition;
    expect({ ...n, name: a.name }).toEqual(a);
    expect({ ...d, description: a.description }).toEqual(a);
    expect(n.name).not.toBe(a.name);
    expect(d.description).not.toBe(a.description);
  });

  it('adds one tool without altering the original MCP definitions', async () => {
    const connect = async (withDirect: boolean) => {
      const client = fake();
      const server = createQverisServer(
        client as unknown as QverisClient,
        'fixture-session',
        withDirect ? { directResource: action(client) } : {},
      );
      const peer = new Client({ name: 'local-fixture', version: '1' });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([peer.connect(a), server.connect(b)]);
      const result = await peer.listTools();
      await peer.close();
      return result.tools;
    };
    const base = await connect(false);
    const augmented = await connect(true);
    expect(augmented.slice(0, base.length)).toEqual(base);
    expect(augmented).toHaveLength(base.length + 1);
  });

  it('uses the real SDK client against a controlled fake upstream', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        requests.push({ url, body });
        const payload = url.includes('/tools/by-ids') ? details() : url.includes('/tools/probe') ? probe() : response();
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const client = new QverisClient({ apiKey: 'fixture', baseUrl: 'http://127.0.0.1:1/api/v1', maxRetries: 0 });
    const result = await createDirectResource(contract, client, 'fixture-session', 'append', true).invoke(args);
    expect(result.structuredContent?.status).toBe('completed');
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/api/v1/tools/by-ids',
      '/api/v1/tools/probe',
      '/api/v1/tools/execute',
    ]);
    expect(requests[2].body.require_zero_quote).toBe(true);
  });
});
