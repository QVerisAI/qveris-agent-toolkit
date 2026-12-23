import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  executeQverisMcpTool,
  initializeQverisClient,
  isEntrypoint,
  listQverisMcpTools,
  QVERIS_MCP_TOOL_ANNOTATIONS,
} from './index.js';
import { QverisClient } from './api/client.js';
import { creditsLedgerSchema } from './tools/credits-ledger.js';
import { lookupExecutionSchema } from './tools/lookup-execution.js';
import { executeToolSchema } from './tools/execute.js';
import { TOOL_OUTPUT_SCHEMAS } from './output-schemas.js';
import { probeToolSchema } from './tools/probe.js';
import { getToolsByIdsSchema } from './tools/get-by-ids.js';
import { searchToolsSchema } from './tools/search.js';
import { usageHistorySchema } from './tools/usage-history.js';

function payload(result: { content: Array<{ text: string }> }) {
  return JSON.parse(result.content[0].text);
}

const ORIGINAL_API_KEY = process.env.QVERIS_API_KEY;
const ORIGINAL_BASE_URL = process.env.QVERIS_BASE_URL;

afterEach(() => {
  if (ORIGINAL_API_KEY === undefined) delete process.env.QVERIS_API_KEY;
  else process.env.QVERIS_API_KEY = ORIGINAL_API_KEY;
  if (ORIGINAL_BASE_URL === undefined) delete process.env.QVERIS_BASE_URL;
  else process.env.QVERIS_BASE_URL = ORIGINAL_BASE_URL;
  vi.restoreAllMocks();
});

describe('MCP API client initialization', () => {
  it('starts without a client only when the API key is missing', () => {
    delete process.env.QVERIS_API_KEY;
    delete process.env.QVERIS_BASE_URL;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(initializeQverisClient()).toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('QVERIS_API_KEY environment variable is required'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Starting without credentials'));
  });

  it('fails startup when a configured API endpoint is invalid', () => {
    process.env.QVERIS_API_KEY = 'sk-test';
    process.env.QVERIS_BASE_URL = 'not-a-url';

    expect(() => initializeQverisClient()).toThrow(/base URL must be a valid HTTP\(S\) URL/);
  });
});

describe('MCP public tool interface', () => {
  it('accepts pending and unavailable lookup results with response: null', async () => {
    const validate = new Ajv2020.default({ strict: false }).compile(TOOL_OUTPUT_SCHEMAS.lookup_execution);
    for (const response of [
      { status: 'pending', response: null },
      { status: 'unavailable', response: null },
    ]) {
      const client = {
        hasIssuedExecutionKey: vi.fn(() => true),
        getExecutionByIdempotencyKey: vi.fn().mockResolvedValue(response),
      } as unknown as QverisClient;
      const result = await executeQverisMcpTool(client, 'session-1', 'lookup_execution', {
        idempotency_key: 'retained-key',
      });

      expect(result.structuredContent).toEqual(response);
      expect(payload(result)).toEqual(response);
      expect(validate(result.structuredContent)).toBe(true);
    }
  });

  it('detects the process entrypoint when npm launches the bin through a symlink', () => {
    // Canonicalize: on macOS tmpdir() sits behind the /var -> /private/var
    // symlink, but Node always reports canonical paths in import.meta.url,
    // which is what the moduleUrl argument simulates.
    const tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'qveris-mcp-entrypoint-')));
    try {
      const realEntrypoint = join(tempDir, 'dist-index.js');
      const symlinkEntrypoint = join(tempDir, 'qveris-mcp');
      writeFileSync(realEntrypoint, '#!/usr/bin/env node\n');

      expect(isEntrypoint(realEntrypoint, pathToFileURL(realEntrypoint).href)).toBe(true);

      try {
        symlinkSync(realEntrypoint, symlinkEntrypoint);
        expect(isEntrypoint(symlinkEntrypoint, pathToFileURL(realEntrypoint).href)).toBe(true);
      } catch (error) {
        if (hasErrorCode(error, 'EPERM')) return;

        throw error;
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('falls back to the original entrypoint path when realpath resolution fails', () => {
    const missingEntrypoint = join(tmpdir(), 'qveris-mcp-missing-entrypoint.js');

    expect(isEntrypoint(missingEntrypoint, pathToFileURL(missingEntrypoint).href)).toBe(true);
  });

  it('exposes canonical tools and deprecated aliases with matching schemas', () => {
    const tools = listQverisMcpTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect(tools.map((tool) => tool.name)).toEqual([
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
      'search_tools',
      'get_tools_by_ids',
      'execute_tool',
    ]);

    expect(byName.get('discover')?.inputSchema).toBe(searchToolsSchema);
    expect(byName.get('inspect')?.inputSchema).toBe(getToolsByIdsSchema);
    expect(byName.get('probe')?.inputSchema).toBe(probeToolSchema);
    expect(byName.get('call')?.inputSchema).toBe(executeToolSchema);
    expect(byName.get('lookup_execution')?.inputSchema).toBe(lookupExecutionSchema);
    expect(byName.get('usage_history')?.inputSchema).toBe(usageHistorySchema);
    expect(byName.get('credits_ledger')?.inputSchema).toBe(creditsLedgerSchema);

    expect(byName.get('search_tools')?.inputSchema).toBe(searchToolsSchema);
    expect(byName.get('get_tools_by_ids')?.inputSchema).toBe(getToolsByIdsSchema);
    expect(byName.get('execute_tool')?.inputSchema).toBe(executeToolSchema);
    expect(byName.get('search_tools')?.outputSchema).toBe(TOOL_OUTPUT_SCHEMAS.discover);
    expect(byName.get('get_tools_by_ids')?.outputSchema).toBe(TOOL_OUTPUT_SCHEMAS.inspect);
    expect(byName.get('execute_tool')?.outputSchema).toBe(TOOL_OUTPUT_SCHEMAS.call);

    expect(byName.get('search_tools')?.description).toContain('Deprecated');
    expect(byName.get('get_tools_by_ids')?.description).toContain('Deprecated');
    expect(byName.get('execute_tool')?.description).toContain('Deprecated');
  });

  it('can suppress deprecated aliases from tool discovery without changing the default local surface', () => {
    expect(listQverisMcpTools({ includeDeprecatedAliases: false }).map((tool) => tool.name)).toEqual([
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
    ]);
    expect(listQverisMcpTools().map((tool) => tool.name)).toContain('search_tools');
  });

  it('keeps provider comparison and fresh-call boundaries model-visible', () => {
    const byName = new Map(listQverisMcpTools().map((tool) => [tool.name, tool]));

    expect(byName.get('discover')?.description).toContain(
      'Provider comparison: Inspect each candidate to confirm current scope/contracts; Probe each when current quotes are required.',
    );
    expect(byName.get('inspect')?.description).toContain(
      'Provider comparison: Inspect each candidate to confirm current scope/contracts; Probe each when current quotes are required.',
    );
    expect(byName.get('call')?.description).toContain(
      'Reuse only exact routes; rebuild current parameters and Call again for current/latest/today/time-sensitive data.',
    );

    const aliases = {
      search_tools: 'discover',
      get_tools_by_ids: 'inspect',
      execute_tool: 'call',
    } as const;
    for (const [alias, canonical] of Object.entries(aliases)) {
      expect(byName.get(alias)?.description).toContain(byName.get(canonical)!.description);
    }
  });

  it('declares complete, conservative annotations for every tool', () => {
    const byName = new Map(listQverisMcpTools().map((tool) => [tool.name, tool]));
    const canonicalTools = [
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
    ] as const;
    const aliases = {
      search_tools: 'discover',
      get_tools_by_ids: 'inspect',
      execute_tool: 'call',
    } as const;

    expect(QVERIS_MCP_TOOL_ANNOTATIONS).toEqual({
      discover: {
        title: 'Discover QVeris capabilities',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inspect: {
        title: 'Inspect QVeris capabilities',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      probe: {
        title: 'Probe a QVeris capability',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      call: {
        title: 'Call a third-party capability',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      lookup_execution: {
        title: 'Look up a QVeris Call by idempotency key',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      usage_history: {
        title: 'Query QVeris usage history',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      credits_ledger: {
        title: 'Query QVeris credits ledger',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    });

    for (const name of canonicalTools) {
      expect(byName.get(name)?.annotations).toEqual(QVERIS_MCP_TOOL_ANNOTATIONS[name]);
    }
    for (const [alias, canonical] of Object.entries(aliases)) {
      expect(byName.get(alias)?.annotations).toEqual(QVERIS_MCP_TOOL_ANNOTATIONS[canonical]);
      expect(byName.get(alias)?.annotations).toEqual(byName.get(canonical)?.annotations);
    }
  });

  it('routes canonical and deprecated tool calls through the server-level dispatcher', async () => {
    const client = {
      searchTools: vi.fn().mockResolvedValue({ search_id: 'search-1', results: [] }),
      getToolsByIds: vi.fn().mockResolvedValue({ results: [{ tool_id: 'weather.tool.v1' }] }),
      probeTool: vi.fn().mockResolvedValue({ schema: { valid: true } }),
      executeTool: vi.fn().mockResolvedValue({ execution_id: 'exec-1', success: true }),
      getExecutionByIdempotencyKey: vi.fn().mockResolvedValue({ status: 'pending' }),
      hasIssuedExecutionKey: vi.fn(() => true),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;
    const warn = vi.fn();

    const discover = await executeQverisMcpTool(
      client,
      'session-1',
      'search_tools',
      { query: 'weather', limit: 2 },
      warn,
    );
    const inspect = await executeQverisMcpTool(
      client,
      'session-1',
      'inspect',
      { tool_ids: ['weather.tool.v1'], search_id: 'search-1' },
      warn,
    );
    const call = await executeQverisMcpTool(
      client,
      'session-1',
      'call',
      {
        tool_id: 'weather.tool.v1',
        search_id: 'search-1',
        params_to_tool: { city: 'London' },
        max_response_size: 4096,
      },
      warn,
    );
    const probe = await executeQverisMcpTool(client, 'session-1', 'probe', {
      tool_id: 'weather.tool.v1',
      parameters: { city: 'London' },
      checks: ['schema', 'quote'],
    });
    const lookup = await executeQverisMcpTool(client, 'session-1', 'lookup_execution', {
      idempotency_key: 'retained-key',
    });

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Deprecated'));
    expect(payload(discover).search_id).toBe('search-1');
    expect(payload(inspect).results[0].tool_id).toBe('weather.tool.v1');
    expect(payload(call).execution_id).toBe('exec-1');
    expect(payload(probe).schema.valid).toBe(true);
    expect(payload(lookup)).toEqual({ status: 'pending' });
    expect(client.getExecutionByIdempotencyKey).toHaveBeenCalledWith('retained-key');
    expect(client.executeTool).toHaveBeenCalledTimes(1);

    expect(client.searchTools).toHaveBeenCalledWith({
      query: 'weather',
      limit: 2,
      session_id: 'session-1',
    });
    expect(client.getToolsByIds).toHaveBeenCalledWith({
      tool_ids: ['weather.tool.v1'],
      search_id: 'search-1',
      session_id: 'session-1',
    });
    expect(client.executeTool).toHaveBeenCalledWith('weather.tool.v1', {
      search_id: 'search-1',
      session_id: 'session-1',
      parameters: { city: 'London' },
      max_response_size: 4096,
    });
    expect(client.probeTool).toHaveBeenCalledWith('weather.tool.v1', {
      parameters: { city: 'London' },
      checks: ['schema', 'quote'],
      live_budget: 'none',
    });
  });

  it('returns an actionable error when called without a client (no QVERIS_API_KEY)', async () => {
    const result = await executeQverisMcpTool(undefined, 'session-1', 'discover', { query: 'weather' });

    expect(result.isError).toBe(true);
    expect(payload(result).error).toContain('QVERIS_API_KEY');
  });

  it('returns MCP error payloads for validation, unknown tools, and API errors', async () => {
    const client = {
      searchTools: vi.fn().mockRejectedValue({
        status: 401,
        message: 'bad key',
        details: { code: 'auth' },
        observability: {
          operation: 'discover',
          endpoint: '/search',
          http_status: 401,
          error_type: 'http_error',
        },
      }),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn(),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const missingQuery = await executeQverisMcpTool(client, 'session-1', 'discover', {});
    const missingCallParams = await executeQverisMcpTool(client, 'session-1', 'call', { tool_id: 'weather.tool.v1' });
    const invalidCallParams = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.tool.v1',
      search_id: 'search-1',
      params_to_tool: '{"city":"London"}',
    });
    const unknown = await executeQverisMcpTool(client, 'session-1', 'not_a_tool', {});
    const apiError = await executeQverisMcpTool(client, 'session-1', 'discover', { query: 'weather' });

    expect(missingQuery.isError).toBe(true);
    expect(payload(missingQuery).error).toContain('query');
    expect(missingCallParams.isError).toBe(true);
    expect(payload(missingCallParams).error).toContain('search_id');
    expect(invalidCallParams.isError).toBe(true);
    expect(payload(invalidCallParams).error).toContain('JSON object');
    expect(unknown.isError).toBe(true);
    expect(payload(unknown).available_tools).toEqual([
      'discover',
      'inspect',
      'probe',
      'call',
      'lookup_execution',
      'usage_history',
      'credits_ledger',
    ]);
    expect(apiError.isError).toBe(true);
    expect(payload(apiError)).toMatchObject({
      error: 'bad key',
      status: 401,
      details: { code: 'auth' },
      next_action: {
        action: 'authenticate',
        automatic: false,
        requires_user: true,
        missing_fields: [],
      },
      observability: {
        source: 'qveris_mcp',
        requested_tool: 'discover',
        mcp_tool: 'discover',
        session_id: 'session-1',
        query: 'weather',
        api: {
          operation: 'discover',
          endpoint: '/search',
          http_status: 401,
          error_type: 'http_error',
        },
      },
    });
  });

  it('adds tool and provider observability to failed call payloads', async () => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue({
        status: 0,
        message: 'fetch failed',
        cause: 'ECONNRESET',
        observability: {
          operation: 'call',
          endpoint: '/tools/execute?tool_id=weather.forecast.v1',
          http_status: 0,
          error_type: 'network_error',
        },
      }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: { city: 'London' },
    });

    expect(result.isError).toBe(true);
    expect(payload(result)).toMatchObject({
      error: 'fetch failed',
      status: 0,
      cause: 'ECONNRESET',
      next_action: {
        action: 'review_settlement',
        automatic: false,
        requires_user: true,
        missing_fields: [],
        reason: 'execution_id_unavailable',
      },
      observability: {
        source: 'qveris_mcp',
        requested_tool: 'call',
        mcp_tool: 'call',
        session_id: 'session-1',
        search_id: 'search-1',
        tool_id: 'weather.forecast.v1',
        provider_id: 'weather',
        api: {
          operation: 'call',
          endpoint: '/tools/execute?tool_id=weather.forecast.v1',
          http_status: 0,
          error_type: 'network_error',
        },
      },
    });
  });

  it('never classifies a paid-call 429 as a safe read retry', async () => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue({
        status: 429,
        message: 'rate limited',
        observability: {
          operation: 'call',
          endpoint: '/tools/execute?tool_id=weather.forecast.v1',
          http_status: 429,
          error_type: 'http_error',
        },
      }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(payload(result).next_action).toEqual({
      action: 'review_settlement',
      automatic: false,
      requires_user: true,
      missing_fields: [],
      reason: 'execution_id_unavailable',
    });
  });

  it('classifies a malformed paid-call 2xx response as an unknown outcome', async () => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue({
        status: 200,
        message: 'Invalid or empty JSON response from API',
        observability: {
          operation: 'call',
          endpoint: '/tools/execute?tool_id=weather.forecast.v1',
          http_status: 200,
          error_type: 'invalid_json',
        },
      }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(payload(result).next_action).toEqual({
      action: 'review_settlement',
      automatic: false,
      requires_user: true,
      missing_fields: [],
      reason: 'execution_id_unavailable',
    });
  });

  it('prioritizes an execution ID over an HTTP boundary status', async () => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue({
        status: 402,
        message: 'balance changed',
        details: { data: { execution_id: 'exec-boundary' } },
        next_action: { action: 'retry', automatic: true, requires_user: false, missing_fields: [] },
      }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(payload(result).next_action).toMatchObject({
      action: 'reconcile_settlement',
      requires_user: false,
    });
  });

  it.each([400, 422])('requires parameter correction for a rejected Call HTTP %s', async (status) => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue({ status, message: 'invalid parameters' }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(payload(result).next_action).toMatchObject({
      action: 'correct_parameters',
      requires_user: true,
      reason: 'invalid_call_request',
    });
  });

  it.each(['call', 'execute_tool'])(
    'requires manual settlement review after provider success through %s',
    async (name) => {
      const settlementReview = {
        execution_status: 'executed',
        settlement_status: 'review_required',
        reason_code: 'settlement.zero_quote_actual_positive',
        quoted_amount_credits: '0',
        reported_actual_amount_credits: '1',
        user_charge_amount_credits: '0',
        settlement_owner: 'billing',
        retryable: false,
        next_action: 'manual_settlement_review',
      };
      const client = {
        executeTool: vi.fn().mockResolvedValue({
          execution_id: 'exec-review',
          success: true,
          result: { data: { ok: true } },
          settlement_review: settlementReview,
        }),
        getUsageHistory: vi.fn(),
        getCreditsLedger: vi.fn(),
      } as unknown as QverisClient;
      const result = await executeQverisMcpTool(client, 'session-1', name, {
        tool_id: 'tool-fixture',
        search_id: 'search-1',
        params_to_tool: {},
      });
      const data = payload(result);
      expect(result.isError).toBe(true);
      expect(data.success).toBe(true);
      expect(data.execution_id).toBe('exec-review');
      expect(data.settlement_review).toEqual(settlementReview);
      expect(data.next_action).toEqual({
        action: 'manual_settlement_review',
        automatic: false,
        requires_user: true,
        missing_fields: [],
        reason: settlementReview.reason_code,
      });
      expect(result.structuredContent).toEqual(data);
      expect(client.executeTool).toHaveBeenCalledOnce();
      expect(client.getUsageHistory).not.toHaveBeenCalled();
      expect(client.getCreditsLedger).not.toHaveBeenCalled();
    },
  );

  it('fails closed when a Call throws an unstructured error', async () => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      executeTool: vi.fn().mockRejectedValue(new Error('unexpected transport failure')),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(payload(result).next_action).toEqual({
      action: 'review_settlement',
      automatic: false,
      requires_user: true,
      missing_fields: [],
      reason: 'execution_id_unavailable',
    });
  });

  it('does not add local parameter guidance to a zero-quote guarded Call', async () => {
    const client = {
      probeTool: vi.fn().mockResolvedValue({
        executable: true,
        execution_constraints_supported: ['require_zero_quote_v1'],
        schema: { valid: true },
        quote: { exact: true, estimate_credits: 0, currency: 'credits' },
      }),
      executeTool: vi.fn().mockResolvedValue({
        success: false,
        execution_id: 'fixture-execution',
        error_code: 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER',
      }),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture-search',
      params_to_tool: {},
      require_zero_quote: true,
    });
    const data = payload(result);
    expect(data.parameter_guidance).toBeUndefined();
    expect(data.next_action.action).toBe('reconcile_settlement');
    expect(client.executeTool).toHaveBeenCalledOnce();
  });

  it('uses a guarded execute rejection only when the complete evidence is consistent', async () => {
    const evidence = {
      success: false,
      error_code: 'zero_quote_required',
      reason_code: 'admission.zero_quote_required',
      dispatch: false,
      outcome_certainty: 'not_executed',
      retryable: false,
      next_action: 'review_quote',
      execution_id: 'exec-fixture',
      result: { data: {} },
      error_message: 'private upstream text',
    };
    const probe = {
      executable: true,
      execution_constraints_supported: ['require_zero_quote_v1'],
      schema: { valid: true },
      quote: { exact: true, estimate_credits: 0, currency: 'credits' },
    };
    const cases = [
      { label: 'complete', changes: {}, action: 'review_quote' },
      { label: 'API key metadata', changes: { execution_time: 0.01, remaining_credits: 12 }, action: 'review_quote' },
      { label: 'negative balance', changes: { remaining_credits: -5 }, action: 'review_quote' },
      { label: 'null balance', changes: { remaining_credits: null }, action: 'review_quote' },
      { label: 'ID contains spaces', changes: { execution_id: 'id with space' }, action: 'lookup_execution' },
      { label: 'ID too long', changes: { execution_id: 'x'.repeat(129) }, action: 'lookup_execution' },
      { label: 'negative time', changes: { execution_time: -1 }, action: 'lookup_execution' },
      { label: 'balance string', changes: { remaining_credits: '150' }, action: 'lookup_execution' },
      { label: 'invalid time', changes: { execution_time: 'wrong' }, action: 'lookup_execution' },
      { label: 'invalid balance', changes: { remaining_credits: { value: 12 } }, action: 'lookup_execution' },
      { label: 'missing reason', changes: { reason_code: undefined }, action: 'lookup_execution' },
      { label: 'dispatched', changes: { dispatch: true }, action: 'lookup_execution' },
      { label: 'unknown outcome', changes: { outcome_certainty: 'unknown' }, action: 'lookup_execution' },
      { label: 'retryable', changes: { retryable: true }, action: 'lookup_execution' },
      { label: 'missing ID', changes: { execution_id: '' }, action: 'lookup_execution' },
      { label: 'manual settlement', changes: { settlement_review: {} }, action: 'lookup_execution' },
      { label: 'recovery', changes: { recovery: {} }, action: 'lookup_execution' },
      { label: 'result data', changes: { result: { data: { value: 1 } } }, action: 'lookup_execution' },
      { label: 'execution status', changes: { execution_status: 'completed' }, action: 'lookup_execution' },
      { label: 'unexpected charge evidence', changes: { charged_credits: 1 }, action: 'lookup_execution' },
    ];
    for (const test of cases) {
      const client = {
        probeTool: vi.fn().mockResolvedValue(probe),
        executeTool: vi.fn().mockRejectedValue({
          status: 409,
          message: 'private text',
          idempotency_key: 'fixture-key',
          details: { ...evidence, ...test.changes },
        }),
      } as unknown as QverisClient;
      const result = await executeQverisMcpTool(client, 'fixture', 'call', {
        tool_id: 'fixture.tool',
        search_id: 'fixture',
        params_to_tool: {},
        require_zero_quote: true,
      });
      expect(payload(result).next_action.action, test.label).toBe(test.action);
      expect(client.executeTool, test.label).toHaveBeenCalledOnce();
      if (test.action === 'review_quote') {
        expect(payload(result)).toMatchObject({ dispatch: false, outcome_certainty: 'not_executed', retryable: false });
        expect(JSON.stringify(result)).not.toContain('private');
      } else {
        expect(JSON.stringify(result), test.label).not.toMatch(
          /private|remaining_credits|execution_time|dispatch|outcome_certainty/,
        );
        expect(payload(result).idempotency_key, test.label).toBe('fixture-key');
        expect(payload(result).next_action.automatic, test.label).toBe(false);
      }
    }
    const client = {
      probeTool: vi
        .fn()
        .mockRejectedValue({ status: 409, message: 'probe error', idempotency_key: 'fixture', details: evidence }),
      executeTool: vi.fn(),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture',
      params_to_tool: {},
      require_zero_quote: true,
    });
    expect(payload(result).next_action.action).toBe('lookup_execution');
    expect(client.executeTool).not.toHaveBeenCalled();
    const unguarded = {
      executeTool: vi
        .fn()
        .mockRejectedValue({ status: 409, message: 'failure', idempotency_key: 'fixture', details: evidence }),
    } as unknown as QverisClient;
    const unguardedResult = await executeQverisMcpTool(unguarded, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture',
      params_to_tool: {},
    });
    expect(payload(unguardedResult).next_action.action).toBe('lookup_execution');
  });

  it('handles a guarded quote change through the real client without a second execute', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? '{}'));
        requests.push({ url, body });
        if (url.includes('/tools/probe'))
          return new Response(
            JSON.stringify({
              executable: true,
              execution_constraints_supported: ['require_zero_quote_v1'],
              schema: { valid: true },
              quote: { exact: true, estimate_credits: 0, currency: 'credits' },
            }),
            { status: 200 },
          );
        return new Response(
          JSON.stringify({
            success: false,
            error_code: 'zero_quote_required',
            reason_code: 'admission.zero_quote_required',
            dispatch: false,
            outcome_certainty: 'not_executed',
            retryable: false,
            next_action: 'review_quote',
            execution_id: 'fixture-id',
            result: { data: {} },
            execution_time: 0.01,
            remaining_credits: 12,
          }),
          { status: 409 },
        );
      }),
    );
    try {
      const client = new QverisClient({ apiKey: randomUUID(), baseUrl: 'https://example.invalid/api/v1' });
      const result = await executeQverisMcpTool(client, 'fixture', 'call', {
        tool_id: 'fixture.tool',
        search_id: 'fixture',
        params_to_tool: {},
        require_zero_quote: true,
      });
      expect(payload(result).next_action.action).toBe('review_quote');
      expect(requests).toHaveLength(2);
      expect(requests[1].url).toContain('/tools/execute');
      expect(requests[1].body.require_zero_quote).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    {
      name: 'failed response with an execution ID',
      response: { execution_id: 'exec-failed', success: false },
      action: 'reconcile_settlement',
      requiresUser: false,
      reason: 'call_failed_after_submission',
    },
    {
      name: 'failed response without an execution ID',
      response: { success: false },
      action: 'review_settlement',
      requiresUser: true,
      reason: 'execution_id_unavailable',
    },
    {
      name: 'nominal success without an execution ID',
      response: { success: true },
      action: 'review_settlement',
      requiresUser: true,
      reason: 'execution_id_unavailable',
    },
  ])('fails closed for $name', async ({ response, action, requiresUser, reason }) => {
    const client = {
      searchTools: vi.fn(),
      getToolsByIds: vi.fn(),
      probeTool: vi.fn(),
      executeTool: vi.fn().mockResolvedValue(response),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;

    const result = await executeQverisMcpTool(client, 'session-1', 'call', {
      tool_id: 'weather.forecast.v1',
      search_id: 'search-1',
      params_to_tool: {},
    });

    expect(result.isError).toBe(true);
    expect(payload(result).next_action).toMatchObject({
      action,
      requires_user: requiresUser,
      reason,
    });
  });
  it.each([
    { name: 'trusted top-level failure', extra: {}, flags: {}, hint: true, action: 'reconcile_settlement' },
    { name: 'success', extra: { success: true }, flags: {}, hint: false, action: 'none' },
    { name: 'missing ID', extra: { execution_id: '' }, flags: {}, hint: false, action: 'review_settlement' },
    { name: 'blank ID', extra: { execution_id: '  ' }, flags: {}, hint: false, action: 'review_settlement' },
    {
      name: 'nested code',
      extra: { error_code: null, result: { error_code: 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER' } },
      flags: {},
      hint: false,
      action: 'reconcile_settlement',
    },
    {
      name: 'manual review',
      extra: { settlement_review: { reason_code: 'review_required' } },
      flags: {},
      hint: false,
      action: 'manual_settlement_review',
    },
    {
      name: 'upstream recovery conflict',
      extra: { next_action: { action: 'request_permission' } },
      flags: {},
      hint: false,
      action: 'reconcile_settlement',
    },
    {
      name: 'upstream recovery object',
      extra: { recovery: { action: 'lookup_execution' } },
      flags: {},
      hint: false,
      action: 'reconcile_settlement',
    },
  ])('limits local parameter guidance for $name', async ({ extra, flags, hint, action }) => {
    const client = {
      executeTool: vi.fn().mockResolvedValue({
        success: false,
        execution_id: '00000000-0000-4000-8000-000000000052',
        error_code: 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER',
        ...extra,
      }),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture-search',
      params_to_tool: { field: '' },
      ...flags,
    });
    const data = payload(result);
    expect(data.next_action.action).toBe(action);
    expect(data.next_action.automatic).toBe(false);
    expect(result.structuredContent).toEqual(data);
    expect(Boolean(data.parameter_guidance)).toBe(hint);
    if (hint) expect(data.parameter_guidance).toMatch(/parameters.*example/i);
    expect(client.executeTool).toHaveBeenCalledOnce();
  });

  it.each([
    {
      name: 'nested provider-shaped error',
      extra: { result: { error_type: 'invalid_params', error_details: { provider_dispatched: false } }, cost: 0 },
      expected: 'reconcile_settlement',
    },
    { name: 'message alone', extra: { error_message: 'invalid parameters' }, expected: 'reconcile_settlement' },
    { name: 'uncontracted top-level code', extra: { error_code: 'invalid_params' }, expected: 'reconcile_settlement' },
    {
      name: 'unknown outcome',
      extra: { execution_id: null, result: { error_type: 'invalid_params' } },
      expected: 'review_settlement',
    },
    {
      name: 'manual review wins',
      extra: { result: { error_type: 'invalid_params' }, settlement_review: { reason_code: 'review_required' } },
      expected: 'manual_settlement_review',
    },
  ])('does not infer safe parameter recovery from $name', async ({ extra, expected }) => {
    const client = {
      executeTool: vi.fn().mockResolvedValue({ success: false, execution_id: 'fixture-execution', ...extra }),
      getUsageHistory: vi.fn(),
      getCreditsLedger: vi.fn(),
    } as unknown as QverisClient;
    const result = await executeQverisMcpTool(client, 'fixture', 'call', {
      tool_id: 'fixture.tool',
      search_id: 'fixture-search',
      params_to_tool: { field: '' },
    });
    const data = payload(result);
    expect(result.isError).toBe(true);
    expect(data.next_action.action).toBe(expected);
    expect(data.next_action.automatic).toBe(false);
    expect(client.executeTool).toHaveBeenCalledOnce();
    expect(client.getUsageHistory).not.toHaveBeenCalled();
    expect(client.getCreditsLedger).not.toHaveBeenCalled();
  });
});

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code;
}
