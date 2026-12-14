import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const useHttp = process.argv.includes('--http');
const unlimited = process.argv.includes('--unlimited');
if (useHttp && unlimited) throw new Error('Unlimited approval fixture supports only the no-network preload');
const mock = useHttp ? spawn(process.execPath, [join(root, 'examples/direct-resource-mock.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] }) : undefined;
const port = mock ? await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('mock startup timed out')), 10000);
  createInterface({ input: mock.stdout }).once('line', (line) => { clearTimeout(timer); resolve(JSON.parse(line).port); });
  mock.once('error', reject);
}) : 1;

async function run(variant, testCalls = false) {
  const child = spawn(process.execPath, [join(root, 'dist/experimental/direct-entry.js'), '--variant', variant,
    '--contract', join(root, 'examples/direct-resource.fixture.json'), unlimited ? '--authorize-unlimited-once' : '--authorize-once'], {
    cwd: root, env: { PATH: process.env.PATH, LANG: 'C.UTF-8', QVERIS_API_KEY: 'fixture', QVERIS_BASE_URL: `http://127.0.0.1:${port}/api/v1`, QVERIS_MAX_RETRIES: '0',
      ...(useHttp ? {} : { NODE_OPTIONS: `--import=${join(root, 'examples/direct-resource-preload.mjs')}` }),
      ...(unlimited ? { FIXTURE_PAID: '1' } : {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.resume();
  const pending = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (message.method === 'elicitation/create') {
      assert.ok(unlimited ? message.params.message.includes('No server-enforced price cap') : message.params.message.includes('0 credits'));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { action: 'accept', content: { confirm: true } } })}\n`);
      return;
    }
    pending.get(message.id)?.(message);
  });
  let id = 0;
  const request = (method, params) => new Promise((resolve, reject) => {
    const next = ++id;
    const timer = setTimeout(() => reject(new Error(`${variant} ${method} timed out`)), 10000);
    pending.set(next, (message) => { clearTimeout(timer); pending.delete(next); resolve(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next, method, params })}\n`);
  });
  try {
    const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: { elicitation: { form: {} } }, clientInfo: { name: 'local-fixture', version: '1' } });
    assert.ok(init.result);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const list = await request('tools/list', {});
    assert.ok(list.result?.tools);
    const generic = await request('tools/call', { name: 'call', arguments: { tool_id: 'fixture', search_id: 'fixture', params_to_tool: {} } });
    assert.equal(generic.result.isError, true);
    if (testCalls) {
      const name = variant === 'name' ? 'fetch_structured_records' : 'retrieve_structured_data';
      const base = { objects: ['fixture_a', 'fixture_b'] };
      if (variant === 'steps') {
        const prepared = await request('tools/call', { name, arguments: { ...base, phase: 'prepare' } });
        assert.equal(prepared.result.structuredContent.status, 'prepared');
      }
      const result = await request('tools/call', { name, arguments: variant === 'steps' ? { ...base, phase: 'execute' } : base });
      if (unlimited) {
        assert.equal(result.result.structuredContent.reason, 'server_enforced_price_required');
        assert.equal(result.result.isError, true);
      } else {
        assert.equal(result.result.structuredContent.status, 'completed');
        assert.deepEqual(result.result.structuredContent.data.map((row) => row.value), [12, 13]);
        assert.equal(result.result.structuredContent.execution_id, 'fixture-execution');
      }
      const repeat = await request('tools/call', { name, arguments: variant === 'steps' ? { ...base, phase: 'execute' } : base });
      assert.equal(repeat.result.isError, true);
    }
    return list.result.tools;
  } finally { child.stdin.end(); child.kill(); }
}

try {
  const control = await run('control');
  const append = await run('append', true);
  const name = await run('name');
  const description = await run('description');
  const steps = await run('steps', true);
  assert.equal(append.length, control.length + 1);
  for (const list of [append, name, description, steps]) assert.deepEqual(list.slice(0, control.length), control);
  assert.deepEqual({ ...name.at(-1), name: append.at(-1).name }, append.at(-1));
  assert.deepEqual({ ...description.at(-1), description: append.at(-1).description }, append.at(-1));
  assert.equal(steps.at(-1).inputSchema.properties.phase.type, 'string');
  console.log(JSON.stringify({ control_tools: control.length, augmented_tools: append.length, name_only: true,
    description_only: true, steps_group: 'prepare_then_execute', direct_result: unlimited ? 'blocked before dispatch' : 'two synthetic records',
    authorization: unlimited ? 'synthetic client approval; nonzero dispatch blocked' : 'synthetic client approval; one execution per process',
    upstream: useHttp ? 'loopback-http' : 'in-process-fetch-fixture', external_requests: 0 }));
} finally { mock?.kill(); }
