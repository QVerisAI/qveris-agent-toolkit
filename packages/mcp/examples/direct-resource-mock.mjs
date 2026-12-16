import { createServer } from 'node:http';

// Synthetic loopback-only fixture. It never accesses a provider.
const resource = 'fixture.resource.v1';
const checkNames = ['schema', 'authentication', 'permissions', 'provider_identity', 'freshness'];
const checks = checkNames.map((name) => ({ name, status: 'passed' }));
const tool = {
  tool_id: resource, verification_status: 'verified',
  verification: { status: 'verified', checks, required_checks: checkNames, expires_at: '2099-01-01T00:00:00Z' },
  execution_restrictions: { callable: true }, params: [{ name: 'objects', type: 'array', required: true }],
};
const server = createServer(async (request, response) => {
  const parts = [];
  for await (const chunk of request) parts.push(chunk);
  const url = new URL(request.url, 'http://127.0.0.1');
  let payload;
  let status = 200;
  try {
    const body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
    if (url.pathname === '/api/v1/tools/by-ids') {
      if (JSON.stringify(body.tool_ids) !== JSON.stringify([resource])) throw new Error('unknown');
      payload = { search_id: 'fixture-search', results: [tool] };
    } else if (url.pathname === '/api/v1/tools/probe') {
      if (url.searchParams.get('tool_id') !== resource) throw new Error('unknown');
      payload = { verification_status: 'verified', executable: true, schema: { valid: true },
        execution_constraints_supported: ['require_zero_quote_v1'], quote: { exact: true, currency: 'credits', estimate_credits: 0 },
        execution_restrictions: { callable: true, authentication: 'ready', allowed_actions: ['execute'] }, recovery: { next_action: 'execute' } };
    } else if (url.pathname === '/api/v1/tools/execute') {
      if (url.searchParams.get('tool_id') !== resource || body.require_zero_quote !== true ||
          !Array.isArray(body.parameters?.objects) || body.parameters.objects.some((key) => !['fixture_a', 'fixture_b'].includes(key))) throw new Error('blocked');
      payload = { success: true, execution_id: 'fixture-execution', tool_id: resource,
        result: { data: body.parameters.objects.map((key) => ({ object_key: key, observed_at: '2026-01-01T00:00:00Z', value: key === 'fixture_a' ? 12 : 13 })) } };
    } else if (url.pathname === '/api/v1/search') payload = { search_id: 'fixture-search', results: [tool], total: 1 };
    else throw new Error('unknown');
  } catch {
    status = 400;
    payload = { error: 'fixture request rejected' };
  }
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(payload));
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port })));
