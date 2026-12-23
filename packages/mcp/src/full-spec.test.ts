import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createQverisServer } from './index.js';
import type { QverisClient } from './api/client.js';
import type { ExecuteRequest, ExecuteResponse, SearchRequest } from './types.js';

type FakeQverisClient = QverisClient & {
  calls: string[];
  searchRequests: SearchRequest[];
  executeRequests: Array<{ toolId: string; request: ExecuteRequest }>;
};

/** Client-shaped fake covering the methods the tool executors use. */
function fakeQverisClient(): FakeQverisClient {
  const calls: string[] = [];
  const searchRequests: SearchRequest[] = [];
  const executeRequests: Array<{ toolId: string; request: ExecuteRequest }> = [];
  return {
    calls,
    searchRequests,
    executeRequests,
    async searchTools(request: SearchRequest) {
      calls.push('search');
      searchRequests.push(request);
      return { search_id: 's1', total: 1, results: [{ tool_id: 't1', name: 'T', description: 'd' }] };
    },
    async getToolsByIds() {
      calls.push('inspect');
      return { search_id: 's1', results: [{ tool_id: 't1', name: 'T', description: 'd' }] };
    },
    async probeTool() {
      calls.push('probe');
      return { schema: { valid: true } };
    },
    async executeTool(toolId: string, request: ExecuteRequest) {
      calls.push('execute');
      executeRequests.push({ toolId, request });
      return { execution_id: 'e1', success: true, result: { ok: 1 } };
    },
  } as unknown as FakeQverisClient;
}

async function connect(
  opts: {
    client?: QverisClient;
    elicitHandler?: (msg: string) => Promise<boolean>;
    includeDeprecatedAliases?: boolean;
    maxToolInputElements?: number;
  } = {},
) {
  const server = createQverisServer(opts.client, 'session-1', {
    includeDeprecatedAliases: opts.includeDeprecatedAliases,
    maxToolInputElements: opts.maxToolInputElements,
  });
  const capabilities = opts.elicitHandler ? { elicitation: { form: {} } } : {};
  const mcpClient = new Client({ name: 'full-spec-test', version: '0.0.0' }, { capabilities });
  if (opts.elicitHandler) {
    const handler = opts.elicitHandler;
    mcpClient.setRequestHandler(ElicitRequestSchema, async (request) => {
      const confirm = await handler(request.params.message);
      return { action: confirm ? 'accept' : 'decline', content: confirm ? { confirm: true } : undefined };
    });
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);
  return mcpClient;
}

describe('output schemas + structured content', () => {
  it('applies the finite input cap when no embedding options are supplied', async () => {
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris });
    const arguments_ = Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [`field_${index}`, index]));

    const result = await c.callTool({ name: 'discover', arguments: arguments_ });
    expect(result.isError).toBe(true);
    expect(result.content).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('maximum of 10000 elements') }),
    );
    expect(qveris.calls).toEqual([]);
    await c.close();
  });

  it('rejects tool arguments over the configured element cap before executing them', async () => {
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris, maxToolInputElements: 2 });

    const result = await c.callTool({
      name: 'discover',
      arguments: { query: 'weather', filters: { category: 'travel' } },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('maximum of 2 elements') }),
    );
    expect(qveris.calls).toEqual([]);
    await c.close();
  });

  it('declares outputSchema on canonical tools and reuses it for deprecated aliases', async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    for (const name of [
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
    ]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.outputSchema, `${name} outputSchema`).toBeDefined();
      expect((tool?.outputSchema as { additionalProperties?: boolean }).additionalProperties).toBe(true);
    }
    for (const [alias, canonical] of Object.entries({
      search_tools: 'discover',
      get_tools_by_ids: 'inspect',
      execute_tool: 'call',
    })) {
      const aliasSchema = tools.find((tool) => tool.name === alias)?.outputSchema;
      const canonicalSchema = tools.find((tool) => tool.name === canonical)?.outputSchema;
      expect(aliasSchema, `${alias} outputSchema`).toEqual(canonicalSchema);
    }
    await c.close();
  });

  it('initializes MCP and forwards projection inputs while omitted projections retain full behavior', async () => {
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris });
    const { tools } = await c.listTools();
    const discover = tools.find((tool) => tool.name === 'discover');
    const call = tools.find((tool) => tool.name === 'call');

    expect((discover?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('view');
    expect((discover?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('lang');
    expect((call?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('respond_with');
    expect((call?.outputSchema as { properties?: Record<string, unknown> }).properties?.remaining_credits).toEqual({
      anyOf: [{ type: 'number' }, { type: 'null' }],
    });

    await c.callTool({ name: 'discover', arguments: { query: 'weather', view: 'routing', lang: 'en' } });
    expect(qveris.searchRequests).toEqual([
      { query: 'weather', limit: 20, session_id: 'session-1', view: 'routing', lang: 'en' },
    ]);

    await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {}, respond_with: 'summary' },
    });
    expect(qveris.executeRequests[0]).toMatchObject({
      toolId: 't1',
      request: { search_id: 's1', session_id: 'session-1', parameters: {}, respond_with: 'summary' },
    });

    await c.callTool({ name: 'call', arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} } });
    expect(qveris.executeRequests[1]?.request).not.toHaveProperty('respond_with');
    await c.close();
  });

  it('returns structuredContent alongside the JSON text', async () => {
    const c = await connect({ client: fakeQverisClient() });
    const result = await c.callTool({ name: 'discover', arguments: { query: 'weather' } });
    expect(result.structuredContent).toMatchObject({ search_id: 's1' });
    const text = (result.content as Array<{ text: string }>)[0].text;
    expect(JSON.parse(text).search_id).toBe('s1');
    await c.close();
  });

  it('returns complete safety annotations from tools/list', async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const readOnlyCatalog = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    const localExport = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
    const generalCall = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
    const expected = {
      discover: readOnlyCatalog,
      search_tools: readOnlyCatalog,
      inspect: readOnlyCatalog,
      get_tools_by_ids: readOnlyCatalog,
      probe: readOnlyCatalog,
      lookup_execution: readOnlyCatalog,
      usage_history: localExport,
      credits_ledger: localExport,
      call: generalCall,
      execute_tool: generalCall,
    };
    expect([...byName.keys()].sort()).toEqual(Object.keys(expected).sort());
    for (const [name, annotations] of Object.entries(expected)) {
      expect(byName.get(name)?.annotations, `${name} annotations`).toMatchObject({
        title: expect.stringMatching(/\S/),
        ...annotations,
      });
    }
    await c.close();
  });

  it('can hide deprecated aliases from tools/list while retaining canonical tools', async () => {
    const c = await connect({ client: fakeQverisClient(), includeDeprecatedAliases: false });
    const { tools } = await c.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
    ]);

    // Hiding is a discovery decision, not an abrupt wire-level compatibility
    // break for a client that cached an older tool list.
    const legacy = await c.callTool({ name: 'search_tools', arguments: { query: 'weather' } });
    expect(legacy.isError).toBeFalsy();
    await c.close();
  });

  it('alias calls return structuredContent like their canonical tools', async () => {
    const c = await connect({ client: fakeQverisClient() });
    const result = await c.callTool({ name: 'search_tools', arguments: { query: 'weather' } });
    expect(result.structuredContent).toMatchObject({ search_id: 's1' });
    await c.close();
  });

  it('normalizes number, numeric-string, null, and invalid balances before MCP output validation', async () => {
    const qveris = fakeQverisClient();
    const balances: unknown[] = [42, '992.5', null, 'unavailable'];
    let submissions = 0;
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    qveris.executeTool = async () => {
      submissions += 1;
      return {
        execution_id: 'e1',
        success: true,
        result: { rows: [1] },
        remaining_credits: balances.shift(),
      } as unknown as ExecuteResponse;
    };
    const c = await connect({ client: qveris });

    const canonical = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(canonical.structuredContent).toMatchObject({ remaining_credits: 42, result: { rows: [1] } });

    const numericString = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(numericString.structuredContent).toMatchObject({ remaining_credits: 992.5, result: { rows: [1] } });

    const alias = await c.callTool({
      name: 'execute_tool',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(alias.structuredContent).toMatchObject({ remaining_credits: null, result: { rows: [1] } });

    const invalid = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(invalid.structuredContent).toMatchObject({ remaining_credits: null, result: { rows: [1] } });
    expect(submissions).toBe(4);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('treating the balance as unavailable'));
    stderr.mockRestore();
    await c.close();
  });
});

describe('elicitation billing consent (QVERIS_MCP_CONFIRM_CALLS)', () => {
  const OLD = process.env.QVERIS_MCP_CONFIRM_CALLS;
  afterEach(() => {
    if (OLD === undefined) delete process.env.QVERIS_MCP_CONFIRM_CALLS;
    else process.env.QVERIS_MCP_CONFIRM_CALLS = OLD;
  });

  it('proceeds when the user accepts', async () => {
    process.env.QVERIS_MCP_CONFIRM_CALLS = 'true';
    const qveris = fakeQverisClient();
    const seen: string[] = [];
    const c = await connect({
      client: qveris,
      elicitHandler: async (msg) => {
        seen.push(msg);
        return true;
      },
    });
    const result = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(result.isError).toBeFalsy();
    expect(qveris.calls).toContain('execute');
    expect(seen[0]).toContain('t1'); // the consent prompt names the capability
    await c.close();
  });

  it('cancels the charged call when the user declines', async () => {
    process.env.QVERIS_MCP_CONFIRM_CALLS = 'true';
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris, elicitHandler: async () => false });
    const result = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(result.isError).toBe(true);
    expect((result.content as Array<{ text: string }>)[0].text).toContain('declined');
    expect(qveris.calls).not.toContain('execute'); // nothing was charged
    await c.close();
  });

  it('does not elicit when the flag is off', async () => {
    delete process.env.QVERIS_MCP_CONFIRM_CALLS;
    const qveris = fakeQverisClient();
    let asked = false;
    const c = await connect({
      client: qveris,
      elicitHandler: async () => {
        asked = true;
        return true;
      },
    });
    await c.callTool({ name: 'call', arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} } });
    expect(asked).toBe(false);
    expect(qveris.calls).toContain('execute');
    await c.close();
  });

  it('proceeds without consent when the client lacks elicitation support', async () => {
    process.env.QVERIS_MCP_CONFIRM_CALLS = 'true';
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris }); // no elicitation capability
    const result = await c.callTool({
      name: 'call',
      arguments: { tool_id: 't1', search_id: 's1', params_to_tool: {} },
    });
    expect(result.isError).toBeFalsy();
    expect(qveris.calls).toContain('execute');
    await c.close();
  });
});

describe('resources: server card + capability metadata', () => {
  it('lists the server card resource and the capability template', async () => {
    const c = await connect();
    const { resources } = await c.listResources();
    expect(resources.map((r) => r.uri)).toContain('qveris://server-card');
    const { resourceTemplates } = await c.listResourceTemplates();
    expect(resourceTemplates[0].uriTemplate).toBe('qveris://capability/{tool_id}');
    await c.close();
  });

  it('reads the server card with the SEP media type', async () => {
    const c = await connect();
    const { contents } = await c.readResource({ uri: 'qveris://server-card' });
    expect(contents[0].mimeType).toBe('application/mcp-server-card+json');
    const card = JSON.parse(contents[0].text as string);
    expect(card.name).toBe('io.github.QVerisAI/mcp');
    expect(card.$schema).toContain('server-card.schema.json');
    await c.close();
  });

  it('reads capability metadata through the client', async () => {
    const qveris = fakeQverisClient();
    const c = await connect({ client: qveris });
    const { contents } = await c.readResource({ uri: 'qveris://capability/t1' });
    expect(JSON.parse(contents[0].text as string).results[0].tool_id).toBe('t1');
    await c.close();
  });

  it('gives an actionable error for capability reads without an API key', async () => {
    const c = await connect(); // keyless
    await expect(c.readResource({ uri: 'qveris://capability/t1' })).rejects.toThrow(/QVERIS_API_KEY/);
    await c.close();
  });
});
