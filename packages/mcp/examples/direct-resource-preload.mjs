// Replaces fetch inside the isolated child process; no network is opened.
const resource = 'fixture.resource.v1';
const paidFixture = process.env.FIXTURE_PAID === '1';
const checkNames = ['schema', 'authentication', 'permissions', 'provider_identity', 'freshness'];
const checks = checkNames.map((name) => ({ name, status: 'passed' }));
const rights = { callable: true, authentication: 'ready', allowed_actions: ['execute'], eligibility: 'not_required',
  license: 'approved', commercial_use: 'allowed', region_status: 'ready', technical: 'ready' };
const tool = { tool_id: resource, verification_status: 'verified',
  verification: { status: 'verified', checks, required_checks: checkNames, expires_at: '2099-01-01T00:00:00Z' },
  execution_restrictions: paidFixture ? rights : { callable: true },
  params: [{ name: 'objects', type: 'array', required: true, ...(paidFixture ? { items: { type: 'string', enum: ['fixture_a', 'fixture_b'] } } : {}) }],
  ...(paidFixture ? { billing_rule: { metering_mode: 'call_count', billing_unit: 'call', snapshot_version: 'fixture-v1',
    price_breakdown: [], pricing_dimensions: [], minimum_charge_credits: 0, price: { per: 1, amount_credits: 3 } } } : {}) };
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== 'http://127.0.0.1:1') throw new Error('Fixture rejects nonlocal requests');
  const body = JSON.parse(String(init.body || '{}'));
  let payload;
  let status = 200;
  if (url.pathname === '/api/v1/tools/by-ids' && JSON.stringify(body.tool_ids) === JSON.stringify([resource])) {
    payload = { search_id: 'fixture-search', results: [tool] };
  } else if (url.pathname === '/api/v1/tools/probe' && url.searchParams.get('tool_id') === resource) {
    payload = { verification_status: 'verified', executable: true, schema: { valid: true },
      execution_constraints_supported: ['require_zero_quote_v1'], quote: { exact: true, currency: 'credits', estimate_credits: paidFixture ? 3 : 0 },
      execution_restrictions: paidFixture ? rights : { callable: true, authentication: 'ready', allowed_actions: ['execute'] }, recovery: { next_action: 'execute' } };
  } else if (url.pathname === '/api/v1/tools/execute' && url.searchParams.get('tool_id') === resource &&
    (paidFixture ? body.require_zero_quote === undefined : body.require_zero_quote === true) &&
    Array.isArray(body.parameters?.objects) && body.parameters.objects.every((key) => ['fixture_a', 'fixture_b'].includes(key))) {
    payload = { success: true, execution_id: 'fixture-execution', tool_id: resource,
      result: { data: body.parameters.objects.map((key) => ({ object_key: key, observed_at: '2026-01-01T00:00:00Z', value: key === 'fixture_a' ? 12 : 13 })) } };
  } else if (url.pathname === '/api/v1/search') payload = { search_id: 'fixture-search', results: [tool], total: 1 };
  else { status = 400; payload = { error: 'fixture request rejected' }; }
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
};
