import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QverisClient } from '../api/client.js';
import { createQverisServer } from '../index.js';
import { createDirectResource, parseDirectContract, type Variant } from './direct-resource.js';

const contract = parseDirectContract({
  tool_id: 'fixture.resource.v1',
  resource_label: 'Synthetic data resource',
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
const checkNames = ['schema', 'authentication', 'permissions', 'provider_identity', 'freshness'];
const checks = checkNames.map((name) => ({ name, status: 'passed' }));
const details = () => ({
  search_id: 'fixture-search',
  results: [
    {
      tool_id: contract.tool_id,
      verification_status: 'verified',
      verification: { status: 'verified', checks, required_checks: checkNames, expires_at: '2099-01-01T00:00:00Z' },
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
  const direct = createDirectResource(contract, client as unknown as QverisClient, 'fixture-session', variant, grant);
  return {
    ...direct,
    invoke: (input: Record<string, unknown>, approve: Parameters<typeof direct.invoke>[1] = async () => true) =>
      direct.invoke(input, approve),
  };
}
function unlimitedClient() {
  const client = fake();
  const rights = {
    callable: true,
    authentication: 'ready',
    allowed_actions: ['execute'],
    eligibility: 'not_required',
    license: 'approved',
    commercial_use: 'allowed',
    region_status: 'ready',
    technical: 'ready',
  };
  const d = {
    ...details(),
    results: details().results.map((item) => ({
      ...item,
      execution_restrictions: rights,
      params: [{ ...item.params[0], items: { type: 'string', enum: ['fixture_a', 'fixture_b'] } }],
      billing_rule: {
        metering_mode: 'call_count',
        billing_unit: 'call',
        snapshot_version: 'fixture-v1',
        price_breakdown: [],
        pricing_dimensions: [],
        minimum_charge_credits: 0,
        price: { per: 1, amount_credits: 3 },
      },
    })),
  };
  const p = {
    ...probe(),
    execution_restrictions: rights,
    quote: { currency: 'credits', exact: true, estimate_credits: 3 },
  };
  client.getToolsByIds.mockResolvedValue(d);
  client.probeTool.mockResolvedValue(p);
  return client;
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
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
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

  it.each(['missing', 'declined'])(
    'blocks zero-quote dispatch when per-call client approval is %s',
    async (scenario) => {
      const client = fake();
      const direct = createDirectResource(
        contract,
        client as unknown as QverisClient,
        'fixture-session',
        'append',
        true,
      );
      const approve = scenario === 'declined' ? vi.fn().mockResolvedValue(false) : undefined;
      const result = await direct.invoke(args, approve);
      expect(result.structuredContent?.reason).toBe('client_approval_required');
      expect(client.executeTool).not.toHaveBeenCalled();
      if (approve) expect(approve).toHaveBeenCalledOnce();
    },
  );

  it.each(['unsupported', 'declined', 'accepted'])(
    'requires explicit client confirmation for zero-quote dispatch: %s',
    async (scenario) => {
      const client = fake();
      const direct = createDirectResource(
        contract,
        client as unknown as QverisClient,
        'fixture-session',
        'append',
        true,
      );
      const server = createQverisServer(client as unknown as QverisClient, 'fixture-session', {
        directResource: direct,
      });
      const peer = new Client(
        { name: 'local-fixture', version: '1' },
        { capabilities: scenario === 'unsupported' ? {} : { elicitation: { form: {} } } },
      );
      let prompt = '';
      if (scenario !== 'unsupported') {
        peer.setRequestHandler(ElicitRequestSchema, async (request) => {
          prompt = request.params.message;
          return scenario === 'accepted' ? { action: 'accept', content: { confirm: true } } : { action: 'decline' };
        });
      }
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([peer.connect(a), server.connect(b)]);
      try {
        const result = await peer.callTool({ name: direct.definition.name, arguments: args });
        if (scenario === 'accepted') {
          expect(result.structuredContent?.status).toBe('completed');
          expect(prompt).toContain('0 credits');
          expect(client.executeTool).toHaveBeenCalledOnce();
        } else {
          expect(result.structuredContent?.reason).toBe('client_approval_required');
          expect(client.executeTool).not.toHaveBeenCalled();
        }
      } finally {
        await peer.close();
      }
    },
  );

  it('cannot accept new objects, dates or requested fields without a matching authorized contract', async () => {
    const client = fake();
    const direct = action(client);
    expect((await direct.invoke({ objects: ['fixture_new'] })).structuredContent?.reason).toBe('object_not_approved');
    expect((await direct.invoke({ ...args, date: '2026-01-02' })).structuredContent?.reason).toBe('invalid_parameters');
    expect((await direct.invoke({ ...args, fields: ['other_value'] })).structuredContent?.reason).toBe(
      'invalid_parameters',
    );
    const missingScope = { ...contract, approved_objects: undefined };
    expect(() => parseDirectContract(missingScope)).toThrow();
    expect(client.getToolsByIds).not.toHaveBeenCalled();
    expect(client.probeTool).not.toHaveBeenCalled();
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it('does not let concurrent requests reuse the same host grant', async () => {
    const client = fake();
    let release!: (value: ReturnType<typeof details>) => void;
    client.getToolsByIds.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const direct = action(client);
    const first = direct.invoke(args);
    const concurrent = await direct.invoke(args);
    expect(concurrent.structuredContent?.reason).toBe('operation_in_progress');
    release(details());
    expect((await first).structuredContent?.status).toBe('completed');
    expect(client.executeTool).toHaveBeenCalledTimes(1);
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
      if (['unverified', 'expired', 'missing_permission'].includes(reason)) {
        expect(client.probeTool).toHaveBeenCalledTimes(1);
      } else {
        expect(client.probeTool).not.toHaveBeenCalled();
      }
      expect(client.executeTool).not.toHaveBeenCalled();
    },
  );

  it('allows read-only preflight of unendorsed candidates without dispatching them', async () => {
    let preflightCount = 0;
    let dispatchCount = 0;
    for (let i = 0; i < 45; i++) {
      const client = fake();
      const candidate = details();
      const candidateContract = { ...contract, tool_id: `fixture.resource.${i}` };
      candidate.results[0].tool_id = candidateContract.tool_id;
      candidate.results[0].verification_status = i === 44 ? 'failed' : 'unverified';
      client.getToolsByIds.mockResolvedValue(candidate);
      const result = await createDirectResource(
        candidateContract,
        client as unknown as QverisClient,
        'fixture-session',
        'append',
        true,
      ).invoke(args);
      expect(result.structuredContent).toMatchObject({
        reason: 'contract_unverified',
        probe_response_received: true,
        execution_authorized: false,
        next_action: 'review_contract_and_permissions',
      });
      preflightCount += client.probeTool.mock.calls.length;
      dispatchCount += client.executeTool.mock.calls.length;
    }
    expect(preflightCount).toBe(45);
    expect(dispatchCount).toBe(0);
  });

  it('probes a contract with an additional optional field without widening dispatch', async () => {
    const client = fake();
    const candidate = details();
    candidate.results[0].params.push({ name: 'optional_field', type: 'string', required: false });
    client.getToolsByIds.mockResolvedValue(candidate);
    const result = await action(client).invoke(args);
    expect(result.structuredContent?.reason).toBe('contract_unverified');
    expect(client.probeTool).toHaveBeenCalledTimes(1);
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it.each(['catalog_label', 'probe_label', 'omitted_optional'])(
    'documents the unresolved independent-admission blocker: %s',
    async (scenario) => {
      const client = fake();
      const catalog = details();
      const preflight = probe();
      const rights = {
        callable: true,
        authentication: 'ready',
        eligibility: 'not_required',
        license: 'approved',
        commercial_use: 'allowed',
        region_status: 'ready',
        technical: 'ready',
        allowed_actions: ['execute'],
      };
      catalog.results[0].execution_restrictions = rights;
      preflight.execution_restrictions = rights;
      if (scenario === 'catalog_label') catalog.results[0].verification_status = 'unverified';
      if (scenario === 'probe_label') preflight.verification_status = 'unverified';
      if (scenario === 'omitted_optional') {
        catalog.results[0].params.push({ name: 'optional_field', type: 'string', required: false });
      }
      client.getToolsByIds.mockResolvedValue(catalog);
      client.probeTool.mockResolvedValue(preflight);
      const approval = vi.fn().mockResolvedValue(true);
      const result = await action(client).invoke(args, approval);
      expect(result.isError).toBe(true);
      expect(result.structuredContent?.reason).toBe(
        scenario === 'probe_label' ? 'zero_price_or_permission_unverified' : 'contract_unverified',
      );
      if (scenario === 'catalog_label')
        expect(result.structuredContent?.evidence_gaps).toContain('catalog_evidence_not_current');
      if (scenario === 'omitted_optional')
        expect(result.structuredContent?.evidence_gaps).toContain('optional_parameter_contract_not_admitted');
      expect(client.probeTool).toHaveBeenCalledTimes(1);
      expect(client.executeTool).not.toHaveBeenCalled();
      expect(approval).not.toHaveBeenCalled();
    },
  );

  it.each(['missing_required', 'unknown_required'])(
    'does not probe or execute a %s parameter contract',
    async (scenario) => {
      const client = fake();
      const candidate = details();
      candidate.results[0].params.push({
        name: 'other_field',
        type: 'string',
        required: scenario === 'missing_required',
      });
      if (scenario === 'unknown_required') {
        (candidate.results[0].params[1] as { required?: boolean }).required = undefined;
      }
      client.getToolsByIds.mockResolvedValue(candidate);
      expect((await action(client).invoke(args)).structuredContent?.reason).toBe('contract_mismatch');
      expect(client.probeTool).not.toHaveBeenCalled();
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

  it.each([
    { license: 'restricted' },
    { commercial_use: 'prohibited' },
    { eligibility: 'restricted' },
    { region_status: 'blocked' },
    { authentication: 'blocked' },
    { technical: 'blocked' },
    { next_action: 'switch_provider' },
  ])('rejects catalog prohibition %j even if Probe omits it', async (restriction) => {
    const client = fake();
    const d = details();
    d.results[0].execution_restrictions = { callable: true, ...restriction };
    client.getToolsByIds.mockResolvedValue(d);
    expect((await action(client).invoke(args)).structuredContent?.reason).toBe('contract_unverified');
    expect(client.probeTool).not.toHaveBeenCalled();
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it('preserves the execution ID and idempotency key when the client throws after submission', async () => {
    const client = fake();
    client.executeTool.mockRejectedValue({
      message: 'malformed receipt',
      details: { execution_id: 'fixture-execution' },
      idempotency_key: 'fixture-key',
    });
    const direct = action(client);
    const result = await direct.invoke(args);
    expect(result.structuredContent).toMatchObject({
      status: 'blocked',
      reason: 'request_failed_or_outcome_unknown',
      execution_id: 'fixture-execution',
      idempotency_key: expect.any(String),
    });
    expect(result.structuredContent?.idempotency_key).toBe(client.executeTool.mock.calls[0][2]?.idempotencyKey);
    await direct.invoke(args);
    expect(client.executeTool).toHaveBeenCalledTimes(1);
  });

  it.each(['malformed-success', 'http-conflict'])(
    'retains reconciliation identifiers from the real client for %s',
    async (scenario) => {
      const client = new QverisClient({ apiKey: '<fixture-api-key>', baseUrl: 'http://127.0.0.1:1/api/v1' });
      vi.spyOn(client, 'getToolsByIds').mockResolvedValue(details() as never);
      vi.spyOn(client, 'probeTool').mockResolvedValue(probe() as never);
      const wire =
        scenario === 'malformed-success'
          ? new Response(JSON.stringify({ execution_id: 'fixture-execution' }), { status: 200 })
          : new Response(JSON.stringify({ message: 'conflict', execution_id: 'fixture-execution' }), { status: 409 });
      const fetch = vi.fn().mockResolvedValue(wire);
      vi.stubGlobal('fetch', fetch);
      const direct = createDirectResource(contract, client, 'session', 'append', true);
      const result = await direct.invoke(args, async () => true);
      expect(result.structuredContent).toMatchObject({ status: 'blocked', execution_id: 'fixture-execution' });
      expect(result.structuredContent?.idempotency_key).toEqual(expect.any(String));
      await direct.invoke(args);
      expect(fetch.mock.calls.filter(([url]) => String(url).includes('/tools/execute?'))).toHaveLength(1);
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
      expect(result.structuredContent?.idempotency_key).toEqual(expect.any(String));
      expect(result.structuredContent?.idempotency_key).toBe(client.executeTool.mock.calls[0][2]?.idempotencyKey);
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
    expect(result.structuredContent?.idempotency_key).toEqual(expect.any(String));
    expect(result.structuredContent?.idempotency_key).toBe(client.executeTool.mock.calls[0][2]?.idempotencyKey);
    expect(client.executeTool).toHaveBeenCalledTimes(1);
  });

  it('blocks guarded dispatch when approval outlives catalog evidence', async () => {
    const client = fake();
    const current = details();
    const expiry = Date.now() + 1000;
    current.results[0].verification.expires_at = new Date(expiry).toISOString();
    client.getToolsByIds.mockResolvedValue(current);
    const direct = action(client);
    let clock: ReturnType<typeof vi.spyOn> | undefined;
    try {
      const result = await direct.invoke(args, async () => {
        clock = vi.spyOn(Date, 'now').mockReturnValue(expiry + 1);
        return true;
      });
      expect(result.structuredContent).toMatchObject({ status: 'blocked', reason: 'catalog_evidence_not_current' });
      expect(client.executeTool).not.toHaveBeenCalled();
    } finally {
      clock?.mockRestore();
    }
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
    const result = await createDirectResource(contract, client, 'fixture-session', 'append', true).invoke(
      args,
      async () => true,
    );
    expect(result.structuredContent?.status).toBe('completed');
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      '/api/v1/tools/by-ids',
      '/api/v1/tools/probe',
      '/api/v1/tools/execute',
    ]);
    expect(requests[2].body.require_zero_quote).toBe(true);
  });

  it('requires a host authorization and a separate approval callback for nonzero execution', async () => {
    const client = unlimitedClient();
    const noGrant = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      false,
      'approved-unlimited',
    );
    expect((await noGrant.invoke(args, async () => true)).structuredContent?.reason).toBe(
      'host_authorization_required',
    );
    const noApproval = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    expect((await noApproval.invoke(args)).structuredContent?.reason).toBe('client_approval_required');
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it('rechecks the approved price but blocks dispatch without a server-enforced price constraint', async () => {
    const client = unlimitedClient();
    const approve = vi.fn().mockResolvedValue(true);
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    expect((await direct.invoke(args, approve)).structuredContent?.reason).toBe('server_enforced_price_required');
    expect(approve).toHaveBeenCalledWith({
      mode: 'approved-unlimited',
      resourceLabel: 'Synthetic data resource',
      parameters: args,
      unitPrice: 3,
      totalPrice: 3,
    });
    expect(client.getToolsByIds).toHaveBeenCalledTimes(2);
    expect(client.probeTool).toHaveBeenCalledTimes(2);
    expect(client.executeTool).not.toHaveBeenCalled();
    await direct.invoke(args, approve);
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it.each([
    'unknown_unit',
    'unknown_license',
    'unknown_scope',
    'changed_quote',
    'changed_quote_basis',
    'changed_contract',
    'declined',
  ])('blocks unlimited execution when %s', async (reason) => {
    const client = unlimitedClient();
    if (reason === 'unknown_unit') {
      const initial = await client.getToolsByIds();
      initial.results[0].billing_rule.price.per = undefined as unknown as number;
      client.getToolsByIds.mockResolvedValue(initial);
    }
    if (reason === 'unknown_license') {
      const initial = await client.getToolsByIds();
      initial.results[0].execution_restrictions.license = 'unknown';
      client.getToolsByIds.mockResolvedValue(initial);
    }
    if (reason === 'unknown_scope') {
      const initial = await client.getToolsByIds();
      initial.results[0].params[0].items.enum = [];
      client.getToolsByIds.mockResolvedValue(initial);
    }
    if (reason === 'changed_quote') {
      const initial = await client.probeTool();
      client.probeTool
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce({ ...initial, quote: { ...initial.quote, estimate_credits: 4 } });
    }
    if (reason === 'changed_quote_basis') {
      const initial = await client.probeTool();
      client.probeTool
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce({ ...initial, quote: { ...initial.quote, basis: 'changed' } });
    }
    if (reason === 'changed_contract')
      client.getToolsByIds.mockResolvedValueOnce(await client.getToolsByIds()).mockResolvedValueOnce(details());
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    const result = await direct.invoke(args, async () => reason !== 'declined');
    expect(result.isError).toBe(true);
    if (reason === 'unknown_license') expect(result.structuredContent?.reason).toBe('permission_or_license_unverified');
    if (reason === 'unknown_scope') expect(result.structuredContent?.reason).toBe('authorization_scope_unverified');
    if (reason === 'unknown_unit') expect(result.structuredContent?.reason).toBe('unit_price_unverified');
    if (reason === 'declined') expect(result.structuredContent?.reason).toBe('client_approval_required');
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it.each([false, true])('requires an actual MCP client approval (supports elicitation: %s)', async (supports) => {
    const client = unlimitedClient();
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    const server = createQverisServer(client as unknown as QverisClient, 's', {
      directResource: direct,
      blockGenericCalls: true,
    });
    const peer = new Client(
      { name: 'local-fixture', version: '1' },
      { capabilities: supports ? { elicitation: { form: {} } } : {} },
    );
    let prompt = '';
    if (supports)
      peer.setRequestHandler(ElicitRequestSchema, async (request) => {
        prompt = request.params.message;
        return { action: 'accept', content: { confirm: true } };
      });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([peer.connect(a), server.connect(b)]);
    const generic = await peer.callTool({
      name: 'call',
      arguments: { tool_id: 'fixture', search_id: 'fixture', params_to_tool: {} },
    });
    expect(generic.isError).toBe(true);
    const legacy = await peer.callTool({
      name: 'execute_tool',
      arguments: { tool_id: 'fixture', search_id: 'fixture', params_to_tool: {} },
    });
    expect(legacy.isError).toBe(true);
    const result = await peer.callTool({ name: direct.definition.name, arguments: args });
    if (supports) {
      expect(result.structuredContent?.reason).toBe('server_enforced_price_required');
      expect(prompt).toContain('3 credits per call');
      expect(prompt).toContain('No server-enforced price cap');
      expect(client.executeTool).not.toHaveBeenCalled();
    } else {
      expect(result.isError).toBe(true);
      expect(client.executeTool).not.toHaveBeenCalled();
    }
    await peer.close();
  });

  it('cannot turn a nonzero maximum into an execution guarantee', async () => {
    const client = unlimitedClient();
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    expect((await direct.invoke({ ...args, max_credits: 10 }, async () => true)).structuredContent?.reason).toBe(
      'invalid_parameters',
    );
    expect(client.executeTool).not.toHaveBeenCalled();
  });

  it('does not execute when an elicitation-capable client declines', async () => {
    const client = unlimitedClient();
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    const server = createQverisServer(client as unknown as QverisClient, 's', {
      directResource: direct,
      blockGenericCalls: true,
    });
    const peer = new Client({ name: 'local-fixture', version: '1' }, { capabilities: { elicitation: { form: {} } } });
    peer.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'decline' }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([peer.connect(a), server.connect(b)]);
    expect((await peer.callTool({ name: direct.definition.name, arguments: args })).isError).toBe(true);
    expect(client.executeTool).not.toHaveBeenCalled();
    await peer.close();
  });
});

describe('combined Probe identity boundary', () => {
  it('does not execute when preflight echoes another tool identity', async () => {
    const client = fake();
    client.probeTool.mockResolvedValue({ ...probe(), tool_id: 'different.resource.v1' });
    const result = await action(client).invoke(args);
    expect(result.isError).toBe(true);
    expect(client.executeTool).not.toHaveBeenCalled();
  });
});

describe('matched and refreshed Probe identity', () => {
  it('keeps matching zero-quote identity usable with approval and a server constraint', async () => {
    const client = fake();
    client.probeTool.mockResolvedValue({ ...probe(), tool_id: contract.tool_id });
    const result = await action(client).invoke(args);
    expect(result.structuredContent?.status).toBe('completed');
    expect(client.executeTool).toHaveBeenCalledOnce();
    expect(client.executeTool.mock.calls[0][1]).toMatchObject({ require_zero_quote: true });
  });
  it('rejects a changed identity during the post-approval quote recheck', async () => {
    const client = unlimitedClient();
    const current = await client.probeTool();
    client.probeTool.mockClear();
    client.probeTool.mockResolvedValueOnce({ ...current, tool_id: contract.tool_id });
    client.probeTool.mockResolvedValueOnce({ ...current, tool_id: 'different.resource.v1' });
    const direct = createDirectResource(
      contract,
      client as unknown as QverisClient,
      's',
      'append',
      true,
      'approved-unlimited',
    );
    const result = await direct.invoke(args, async () => true);
    expect(result.structuredContent?.reason).toBe('contract_or_price_changed');
    expect(client.executeTool).not.toHaveBeenCalled();
  });
});
