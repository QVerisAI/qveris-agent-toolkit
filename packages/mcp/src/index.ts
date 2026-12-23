#!/usr/bin/env node
/**
 * Qveris MCP Server
 *
 * A Model Context Protocol (MCP) server that provides access to the Qveris
 * tool discovery and execution API. Enables LLMs to dynamically search for
 * and execute third-party tools via natural language.
 *
 * @module @qverisai/mcp
 * @version Read from package.json at runtime
 *
 * @example
 * Configure in Claude Desktop or Cursor:
 * ```json
 * {
 *   "mcpServers": {
 *     "qveris": {
 *       "command": "npx",
 *       "args": ["-y", "@qverisai/mcp"],
 *       "env": { "QVERIS_API_KEY": "your-api-key" }
 *     }
 *   }
 * }
 * ```
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  SUPPORTED_PROTOCOL_VERSIONS,
  ToolSchema,
  type CallToolResult,
  type Tool,
  type ToolAnnotations,
} from '@modelcontextprotocol/sdk/types.js';
import { trackOperation } from './operation-lifecycle.js';
import { buildPresentationInstructions } from './presentation-instructions.js';
import { resolveTransportConfig, startHttpServer } from './http.js';
import { buildServerCard, type ServerCardInfo } from './server-card.js';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { v4 as uuidv4 } from 'uuid';

import { createClientFromEnv, hasLocallyAddedCallRecovery, QverisClient } from './api/client.js';
import { searchToolsSchema, executeSearchTools, type SearchToolsInput } from './tools/search.js';
import {
  executeToolSchema,
  executeExecuteTool,
  ExecutePreflightError,
  type ExecuteToolInput,
} from './tools/execute.js';
import { probeToolSchema, executeProbeTool, type ProbeToolInput } from './tools/probe.js';
import { getToolsByIdsSchema, executeGetToolsByIds, type GetToolsByIdsInput } from './tools/get-by-ids.js';
import { usageHistorySchema, executeUsageHistory, type UsageHistoryInput } from './tools/usage-history.js';
import { creditsLedgerSchema, executeCreditsLedger, type CreditsLedgerInput } from './tools/credits-ledger.js';
import { executeLookupExecution, lookupExecutionSchema, type LookupExecutionInput } from './tools/lookup-execution.js';
import type { ApiError, NextAction } from './types.js';
import { isPublicContext, probeGuidance, publicGuidance, withCatalogGuidance } from './execution-guidance.js';
import { TOOL_OUTPUT_SCHEMAS } from './output-schemas.js';
import { z } from 'zod/v4';
import { isPreDispatchPaymentRejection } from './payment-rejection.js';

// ============================================================================
// Server Configuration
// ============================================================================

import { createRequire } from 'node:module';

const SERVER_NAME = 'qveris';
const DEFAULT_MAX_TOOL_INPUT_ELEMENTS = 10_000;
const require = createRequire(import.meta.url);
const pkg = require('../package.json');
export const SERVER_VERSION: string = pkg.version;

/**
 * Client-facing MCP safety metadata. Registries use these hints to describe
 * approval expectations before a tool is called, so aliases deliberately
 * reuse the canonical entry rather than duplicating a second classification.
 */
type CompleteToolAnnotations = Required<
  Pick<ToolAnnotations, 'title' | 'readOnlyHint' | 'destructiveHint' | 'idempotentHint' | 'openWorldHint'>
>;

export const QVERIS_MCP_TOOL_ANNOTATIONS = {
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
  lookup_execution: {
    title: 'Look up a QVeris Call by idempotency key',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const satisfies Record<string, CompleteToolAnnotations>;

/** Discovery metadata (Server Card + Catalog) derived from package.json. */
export function getQverisServerCardInfo(): ServerCardInfo {
  const repoUrl: string | undefined = pkg.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '');
  return {
    name: pkg.mcpName ?? 'io.github.QVerisAI/mcp',
    version: SERVER_VERSION,
    description: pkg.description,
    title: 'QVeris',
    websiteUrl: pkg.homepage,
    repository: repoUrl ? { source: 'github', url: repoUrl, subfolder: pkg.repository?.directory } : undefined,
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
  };
}

const DISCOVER_TOOL_DESCRIPTION =
  'Discover available tools when task fit, data quality/freshness, provider comparison, fallback, or the user request favors QVeris. QVeris is not a mandatory gateway. ' +
  'Returns relevant tools that can help accomplish tasks. ' +
  'Provider comparison: Inspect each candidate to confirm current scope/contracts; Probe each when current quotes are required. ' +
  'Call a sufficiently detailed result directly; inspection is optional. ' +
  'Results may include billing_rule metadata for rule-level pricing.';

const INSPECT_TOOL_DESCRIPTION =
  'Optionally inspect tools by ID when selection or valid request construction depends on missing/stale contract details. Provider comparison: Inspect each candidate to confirm current scope/contracts; Probe each when current quotes are required. ' +
  'Returns parameters, success rate, latency, examples, and billing_rule when available. ' +
  'For a public-to-authenticated continuation, retain the selected tool_id and omit the public search_id. Use the returned authenticated context for Call.';

const CALL_TOOL_DESCRIPTION =
  'Call a specific remote tool with provided parameters. ' +
  'Use a tool_id and current authenticated search_id from Discover or Inspect. A public search_id cannot be used for Call. ' +
  'Call directly after Discover when its result contains enough schema and cost information; Inspect and Probe are optional. ' +
  'Pass parameters to the tool through params_to_tool. Set require_zero_quote=true to require a current exact zero-credit quote before the server dispatches the Call. ' +
  'For uncertain outcomes, use the returned idempotency_key with lookup_execution; keys are issued by the host client and lookup never submits a new Call. ' +
  'Reuse only exact routes; rebuild current parameters and Call again for current/latest/today/time-sensitive data. ' +
  'The response may include pre-settlement billing; use usage_history or credits_ledger for final charge status.';

/**
 * Controls the advertised MCP surface for an embedding host.
 *
 * Deprecated names remain enabled by default for local/stdio compatibility.
 * A hosted service can omit them from `tools/list` without making a stale
 * client invocation fail: execution still resolves an alias to its canonical
 * operation in {@link executeQverisMcpTool}.
 */
export interface QverisServerOptions {
  includeDeprecatedAliases?: boolean;
  /** Final trusted, filtered tools for this session; this is presentation, not authorization. */
  presentationCatalog?: readonly Tool[];
  /** Largest combined number of array elements and object keys accepted in one tool call (default: 10,000). */
  maxToolInputElements?: number;
}

/**
 * List the MCP tools exposed by this server.
 *
 * Kept as a pure export so the public MCP interface can be tested without
 * starting stdio transport.
 */
export function listQverisMcpTools(options: QverisServerOptions = {}) {
  const canonicalTools = [
    // Primary tools (aligned with CLI naming)
    {
      name: 'discover',
      description: DISCOVER_TOOL_DESCRIPTION,
      inputSchema: searchToolsSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.discover,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.discover,
    },
    {
      name: 'inspect',
      description: INSPECT_TOOL_DESCRIPTION,
      inputSchema: getToolsByIdsSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.inspect,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.inspect,
    },
    {
      name: 'probe',
      description:
        'Optionally validate parameters or obtain a zero-cost quote when inputs are uncertain, a current quote is needed for a budget decision, or preflight is explicitly requested. ' +
        'Probe is not required before Call, never executes the capability, and does not reserve a price or grant authorization. ' +
        'Schema and quote are implemented; coverage and sample may return an explicit unknown verdict.',
      inputSchema: probeToolSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.probe,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.probe,
    },
    {
      name: 'call',
      description: CALL_TOOL_DESCRIPTION,
      inputSchema: executeToolSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.call,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.call,
    },
    {
      name: 'lookup_execution',
      description:
        'Read-only lookup for a prior Call by its exact idempotency key. It never submits or retries a Call.',
      inputSchema: lookupExecutionSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.lookup_execution,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.lookup_execution,
    },
    {
      name: 'usage_history',
      description:
        'Context-safe usage audit query. Defaults to aggregated summary, supports precise search by execution_id/search_id/charge_outcome/credit range, and writes large exports to a local JSONL file instead of returning all rows.',
      inputSchema: usageHistorySchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.usage_history,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.usage_history,
    },
    {
      name: 'credits_ledger',
      description:
        'Context-safe final credits ledger query. Defaults to aggregated summary, supports precise search by entry type/direction/credit range, and writes large exports to a local JSONL file instead of returning all rows.',
      inputSchema: creditsLedgerSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.credits_ledger,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.credits_ledger,
    },
  ];

  if (options.includeDeprecatedAliases === false) return canonicalTools;

  return [
    ...canonicalTools,
    // Deprecated aliases (backward compatibility)
    {
      name: 'search_tools',
      description: `[Deprecated: use "discover" instead] ${DISCOVER_TOOL_DESCRIPTION}`,
      inputSchema: searchToolsSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.discover,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.discover,
    },
    {
      name: 'get_tools_by_ids',
      description: `[Deprecated: use "inspect" instead] ${INSPECT_TOOL_DESCRIPTION}`,
      inputSchema: getToolsByIdsSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.inspect,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.inspect,
    },
    {
      name: 'execute_tool',
      description: `[Deprecated: use "call" instead] ${CALL_TOOL_DESCRIPTION}`,
      inputSchema: executeToolSchema,
      outputSchema: TOOL_OUTPUT_SCHEMAS.call,
      annotations: QVERIS_MCP_TOOL_ANNOTATIONS.call,
    },
  ];
}

// Deprecated tool name aliases -> canonical names.
export const DEPRECATED_ALIASES: Record<string, string> = {
  search_tools: 'discover',
  get_tools_by_ids: 'inspect',
  execute_tool: 'call',
};

function buildMcpObservability(
  requestedTool: string,
  mcpTool: string,
  args: unknown,
  defaultSessionId: string,
): Record<string, unknown> {
  const input = isRecord(args) ? args : {};
  const toolId = readString(input.tool_id);

  return compactObject({
    source: 'qveris_mcp',
    requested_tool: requestedTool,
    mcp_tool: mcpTool,
    session_id: readString(input.session_id) ?? defaultSessionId,
    search_id: readString(input.search_id),
    tool_id: toolId,
    provider_id: inferProviderId(toolId),
    query: readString(input.query),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function inferProviderId(toolId: string | undefined): string | undefined {
  if (!toolId) return undefined;
  const [providerId] = toolId.split('.');
  return providerId || undefined;
}

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

/**
 * Route one MCP tool call to the matching Qveris operation.
 */
/** Asks the human to approve a charged call; resolve false to cancel it. */
export type ConfirmCall = (info: { toolId: string }) => Promise<boolean>;

export async function executeQverisMcpTool(
  client: QverisClient | undefined,
  defaultSessionId: string,
  rawName: string,
  args: unknown,
  warn: (message: string) => void = (message) => process.stderr.write(message),
  confirmCall?: ConfirmCall,
): Promise<CallToolResult> {
  // Tool listing works without credentials, but calls need a key. When the
  // server started without QVERIS_API_KEY the client is undefined; return an
  // actionable error instead of crashing.
  if (!client) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error:
              'QVERIS_API_KEY is not set. Tool listing works without a key, but tool calls require one. ' +
              'Create a key at https://qveris.ai/account?page=api-keys, set QVERIS_API_KEY, and restart the server.',
            next_action: requiredAction('authenticate'),
          }),
        },
      ],
      isError: true,
    };
  }

  // Resolve deprecated aliases.
  let name = rawName;
  if (DEPRECATED_ALIASES[rawName]) {
    name = DEPRECATED_ALIASES[rawName];
    warn(`[qveris] Deprecated: "${rawName}" -> use "${name}" instead\n`);
  }
  const mcpObservability = buildMcpObservability(rawName, name, args, defaultSessionId);
  let executeRequestError: unknown;

  try {
    if (name === 'discover') {
      const input = (args ?? {}) as unknown as SearchToolsInput;

      // Validate required fields.
      if (!input.query || typeof input.query !== 'string') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'Missing required parameter: query',
                hint: 'Provide a natural language query describing the tool capability you need',
                next_action: requiredAction('provide_parameters', ['query']),
              }),
            },
          ],
          isError: true,
        };
      }

      const result = withCatalogGuidance(await executeSearchTools(client, input, defaultSessionId));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result),
          },
        ],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'inspect') {
      const input = (args ?? {}) as unknown as GetToolsByIdsInput;

      // Validate required fields.
      if (!input.tool_ids || !Array.isArray(input.tool_ids) || input.tool_ids.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'Missing or invalid required parameter: tool_ids',
                hint: 'Provide an array of tool IDs (at least one) to retrieve tool information',
                next_action: requiredAction('provide_parameters', ['tool_ids']),
              }),
            },
          ],
          isError: true,
        };
      }

      const result = withCatalogGuidance(await executeGetToolsByIds(client, input, defaultSessionId));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result),
          },
        ],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'call') {
      const input = (args ?? {}) as unknown as ExecuteToolInput;

      // Validate required fields.
      const missingFields: string[] = [];
      if (!input.tool_id) missingFields.push('tool_id');
      if (!input.search_id) missingFields.push('search_id');
      if (input.params_to_tool === undefined) missingFields.push('params_to_tool');

      if (missingFields.length > 0) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: `Missing required parameters: ${missingFields.join(', ')}`,
                hint: 'Use a matching authenticated tool_id and search_id from Discover or Inspect. Reuse a current exact route when available.',
                next_action: requiredAction('provide_parameters', missingFields),
              }),
            },
          ],
          isError: true,
        };
      }

      if (isPublicContext(input.search_id)) {
        const advice = publicGuidance();
        const result = {
          error: advice.message,
          code: 'AUTH_PUBLIC_CONTEXT',
          execution_guidance: advice,
          next_action: requiredAction(advice.action),
        };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
      }

      if ('max_credits' in (input as unknown as Record<string, unknown>)) {
        const error = {
          error:
            'max_credits is not enforced for exact-tool Call. Use a server-enforced credit budget or a supported zero-quote guard.',
          next_action: requiredAction('use_server_enforced_capability_budget'),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(error) }],
          structuredContent: error,
          isError: true,
        };
      }

      // Human-in-the-loop billing consent (MCP elicitation), when enabled and
      // the client supports it. Declining cancels the charged call.
      if (confirmCall && !(await confirmCall({ toolId: input.tool_id }))) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'Call cancelled: the user declined the billing confirmation.',
                tool_id: input.tool_id,
                next_action: requiredAction('respect_user_denial'),
              }),
            },
          ],
          isError: true,
        };
      }

      const result = await executeExecuteTool(client, input, defaultSessionId, (error) => {
        executeRequestError = error;
      });
      const executionId =
        typeof result.execution_id === 'string' && result.execution_id.trim() ? result.execution_id : null;
      const needsSettlementReview = result.settlement_review != null;
      const validSuccess = result.success === true && executionId && !needsSettlementReview;
      const parameterGuidance =
        input.require_zero_quote !== true &&
        result.success === false &&
        result.error_code === 'QVERIS_LOCAL_EMPTY_PATH_PARAMETER' &&
        typeof executionId === 'string' &&
        !needsSettlementReview &&
        (result.next_action == null || hasLocallyAddedCallRecovery(result)) &&
        (!('recovery' in result) || result.recovery == null)
          ? 'Check the current request parameters against the current contract; do not copy example values.'
          : undefined;
      const action = needsSettlementReview
        ? 'manual_settlement_review'
        : validSuccess
          ? 'none'
          : executionId
            ? 'reconcile_settlement'
            : 'review_settlement';
      const resultWithAction = {
        ...result,
        ...(parameterGuidance && { parameter_guidance: parameterGuidance }),
        next_action: {
          action,
          automatic: false,
          requires_user: needsSettlementReview || (!validSuccess && !executionId),
          missing_fields: [],
          ...(!validSuccess && {
            reason: needsSettlementReview
              ? (result.settlement_review?.reason_code ?? 'settlement_review_required')
              : executionId
                ? result.success === false
                  ? 'call_failed_after_submission'
                  : 'invalid_call_response'
                : 'execution_id_unavailable',
          }),
        } satisfies NextAction,
      };

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(resultWithAction),
          },
        ],
        structuredContent: resultWithAction as unknown as Record<string, unknown>,
        ...(validSuccess ? {} : { isError: true }),
      };
    }

    if (name === 'lookup_execution') {
      const input = (args ?? {}) as unknown as LookupExecutionInput;
      const result = await executeLookupExecution(client, input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'probe') {
      const input = (args ?? {}) as unknown as ProbeToolInput;
      if (!input.tool_id || typeof input.tool_id !== 'string') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'Missing required parameter: tool_id',
                next_action: requiredAction('provide_parameters', ['tool_id']),
              }),
            },
          ],
          isError: true,
        };
      }
      const wire = await executeProbeTool(client, input);
      const result = {
        ...wire,
        execution_guidance: probeGuidance(wire, input.checks?.includes('quote') === true, input.tool_id),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'usage_history') {
      const input = (args ?? {}) as unknown as UsageHistoryInput;
      const result = await executeUsageHistory(client, input);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result),
          },
        ],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    if (name === 'credits_ledger') {
      const input = (args ?? {}) as unknown as CreditsLedgerInput;
      const result = await executeCreditsLedger(client, input);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result),
          },
        ],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    }

    // Unknown tool.
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: `Unknown tool: ${rawName}`,
            available_tools: [
              'discover',
              'inspect',
              'probe',
              'call',
              'lookup_execution',
              'usage_history',
              'credits_ledger',
            ],
            next_action: requiredAction('select_supported_tool'),
          }),
        },
      ],
      isError: true,
    };
  } catch (error) {
    if (error instanceof ExecutePreflightError) {
      const advice = error.guidance;
      const result = {
        error: advice.message,
        execution_guidance: advice,
        next_action: { ...requiredAction(advice.action), reason: advice.reason },
      };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
    }
    // Handle API errors.
    if (isApiError(error)) {
      const details = isRecord(error.details) ? error.details : undefined;
      if (
        name === 'call' &&
        isRecord(args) &&
        args.require_zero_quote === true &&
        executeRequestError === error &&
        error.status === 409 &&
        details &&
        details.success === false &&
        details.error_code === 'zero_quote_required' &&
        details.reason_code === 'admission.zero_quote_required' &&
        details.dispatch === false &&
        details.outcome_certainty === 'not_executed' &&
        details.retryable === false &&
        details.next_action === 'review_quote' &&
        typeof details.execution_id === 'string' &&
        /^[A-Za-z0-9_-]{1,128}$/.test(details.execution_id) &&
        details.settlement_review == null &&
        details.recovery == null &&
        error.recovery == null &&
        (error.next_action == null || error.next_action.action === 'review_quote') &&
        details.execution_status == null &&
        details.settlement_status == null &&
        (details.execution_time == null ||
          (typeof details.execution_time === 'number' &&
            Number.isFinite(details.execution_time) &&
            details.execution_time >= 0)) &&
        (details.remaining_credits == null ||
          (typeof details.remaining_credits === 'number' && Number.isFinite(details.remaining_credits))) &&
        Object.keys(details).every((key) =>
          [
            'success',
            'error_code',
            'reason_code',
            'dispatch',
            'outcome_certainty',
            'retryable',
            'next_action',
            'execution_id',
            'result',
            'error_message',
            'execution_time',
            'remaining_credits',
          ].includes(key),
        ) &&
        (details.result == null ||
          (isRecord(details.result) &&
            Object.keys(details.result).every((key) => key === 'data') &&
            isRecord(details.result.data) &&
            Object.keys(details.result.data).length === 0))
      ) {
        const result = {
          status: 409,
          error_code: 'zero_quote_required',
          dispatch: false,
          outcome_certainty: 'not_executed',
          retryable: false,
          execution_id: details.execution_id,
          next_action: requiredAction('review_quote'),
        };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
      }
      if (
        name === 'call' &&
        isRecord(args) &&
        args.require_zero_quote === true &&
        error === executeRequestError &&
        error.status === 409
      ) {
        const key =
          typeof error.idempotency_key === 'string' && error.idempotency_key.trim() ? error.idempotency_key : undefined;
        const result = {
          status: 409,
          error: 'Execution outcome requires review.',
          ...(key && { idempotency_key: key }),
          next_action: requiredAction(key ? 'lookup_execution' : 'review_settlement'),
        };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
      }
      if (name === 'call' && error === executeRequestError && error.status === 402) {
        const executionId = executionIdFrom(error.details);
        const confirmed =
          isPreDispatchPaymentRejection(error.details) &&
          error.recovery == null &&
          (error.next_action == null || error.next_action.action === 'review_billing');
        const result = confirmed
          ? {
              status: 402,
              error: 'Call was not dispatched. Review your balance and billing.',
              dispatch: false,
              outcome_certainty: 'not_executed',
              next_action: requiredAction('review_billing'),
            }
          : {
              status: 402,
              error: 'Execution outcome requires review.',
              ...(error.idempotency_key && { idempotency_key: error.idempotency_key }),
              ...(!error.idempotency_key && executionId && { execution_id: executionId }),
              next_action: error.idempotency_key
                ? requiredAction('lookup_execution')
                : executionId
                  ? {
                      action: 'reconcile_settlement',
                      automatic: false,
                      requires_user: false,
                      missing_fields: [],
                      reason: 'call_outcome_may_be_unknown',
                    }
                  : requiredAction('review_settlement'),
            };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
      }
      const result = {
        error: error.message,
        status: error.status,
        ...(error.details !== undefined && { details: error.details }),
        ...(error.cause && { cause: error.cause }),
        ...(error.idempotency_key && { idempotency_key: error.idempotency_key }),
        ...(error.recovery !== undefined && { recovery: error.recovery }),
        next_action:
          name === 'call' && error.idempotency_key
            ? requiredAction('lookup_execution')
            : name === 'call'
              ? recoveryFor(error.status, name, error.details)
              : (error.next_action ?? recoveryFor(error.status, name, error.details)),
        observability: compactObject({ ...mcpObservability, api: error.observability }),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        isError: true,
      };
    }

    // Handle other errors (including fetch network errors).
    const errorMessage =
      error instanceof Error
        ? error.message
        : error && typeof error === 'object' && 'message' in error
          ? String(error.message)
          : 'Unknown error occurred';
    const errorCause = error instanceof Error && error.cause instanceof Error ? error.cause.message : undefined;
    const recovery =
      error && typeof error === 'object' && 'recovery' in error
        ? (error as { recovery?: unknown }).recovery
        : undefined;
    const idempotencyKey =
      error && typeof error === 'object' && 'idempotency_key' in error
        ? (error as { idempotency_key?: unknown }).idempotency_key
        : undefined;
    const nextAction =
      name === 'call' && typeof idempotencyKey === 'string'
        ? { action: 'lookup_execution', requires_user: true }
        : name === 'call'
          ? { action: 'review_settlement', requires_user: true, reason: 'execution_id_unavailable' as const }
          : { action: 'review_and_retry', requires_user: true };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: errorMessage,
            ...(errorCause && { cause: errorCause }),
            next_action: {
              ...nextAction,
              automatic: false,
              missing_fields: [],
            },
            ...(recovery !== undefined ? { recovery } : {}),
            ...(typeof idempotencyKey === 'string' && { idempotency_key: idempotencyKey }),
          }),
        },
      ],
      isError: true,
    };
  }
}

/**
 * Build a fully-wired Qveris MCP {@link Server} instance.
 *
 * Registers the list-tools and call-tool handlers against the given client and
 * default session id. Kept separate from transport startup so both the stdio
 * and Streamable HTTP paths (and tests) can construct a server the same way; in
 * HTTP mode one server is created per client session.
 */
const CARD_RESOURCE_URI = 'qveris://server-card';
const CAPABILITY_URI_PREFIX = 'qveris://capability/';

function confirmCallsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env.QVERIS_MCP_CONFIRM_CALLS?.trim().toLowerCase();
  return v !== undefined && ['1', 'true', 'yes', 'on'].includes(v);
}

export function createQverisServer(
  client: QverisClient | undefined,
  defaultSessionId: string,
  options: QverisServerOptions = {},
): Server {
  const defaultCatalog = listQverisMcpTools(options);
  const selected = options.presentationCatalog;
  const known = new Set(listQverisMcpTools({ includeDeprecatedAliases: false }).map((tool) => tool.name));
  if (
    selected !== undefined &&
    (!Array.isArray(selected) ||
      selected.length === 0 ||
      selected.some((tool) => !ToolSchema.safeParse(tool).success || !known.has(tool.name)) ||
      new Set(selected.map((tool) => tool.name)).size !== selected.length)
  ) {
    throw new Error('Invalid presentation catalog');
  }
  const visibleTools = selected === undefined ? defaultCatalog : structuredClone(selected);
  const instructions =
    selected === undefined ? undefined : buildPresentationInstructions(visibleTools.map((tool) => tool.name));
  const mcpServer = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      ...(instructions ? { instructions } : {}),
      capabilities: {
        tools: {},
        resources: {},
      },
      maxToolInputElements: options.maxToolInputElements ?? DEFAULT_MAX_TOOL_INPUT_ELEMENTS,
    },
  );
  const server = mcpServer.server;

  // McpServer applies the element-count guard before validating tool arguments.
  // Register aliases too, since stale clients may still invoke names hidden from discovery.
  for (const { name, description } of listQverisMcpTools()) {
    mcpServer.registerTool(name, { description, inputSchema: z.object({}).catchall(z.unknown()) }, async (args) =>
      trackOperation(server, () => executeQverisMcpTool(client, defaultSessionId, name, args, undefined, confirmCall)),
    );
  }

  // Hosted embeddings may suppress deprecated names from discovery while
  // retaining server-side alias resolution for already-configured clients.
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: visibleTools,
    };
  });

  // Human-in-the-loop billing consent for charged calls: only when explicitly
  // enabled (headless agents stay unaffected) AND the client supports
  // elicitation. Declining or cancelling the form cancels the call.
  const confirmCall: ConfirmCall | undefined = confirmCallsEnabled()
    ? async ({ toolId }) => {
        if (!server.getClientCapabilities()?.elicitation) return true;
        const answer = await server.elicitInput({
          message: `QVeris is about to call "${toolId}". This may consume credits (pre-settlement billing is returned with the result). Proceed?`,
          requestedSchema: {
            type: 'object',
            properties: {
              confirm: { type: 'boolean', title: 'Proceed with this charged call?' },
            },
            required: ['confirm'],
          },
        });
        return answer.action === 'accept' && answer.content?.confirm === true;
      }
    : undefined;

  // Routes tool execution to the appropriate handler; deprecated aliases warn.
  // --- Resources: the Server Card plus per-capability metadata docs ---------

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: CARD_RESOURCE_URI,
        name: 'QVeris Server Card',
        description: 'Identity and connection metadata for this MCP server (SEP-2127).',
        mimeType: 'application/mcp-server-card+json',
      },
    ],
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [
      {
        uriTemplate: `${CAPABILITY_URI_PREFIX}{tool_id}`,
        name: 'QVeris capability metadata',
        description:
          'Full metadata for one capability (parameters, examples, stats, billing) — the same payload the inspect tool returns.',
        mimeType: 'application/json',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    if (uri === CARD_RESOURCE_URI) {
      const card = buildServerCard(getQverisServerCardInfo());
      return {
        contents: [{ uri, mimeType: 'application/mcp-server-card+json', text: JSON.stringify(card) }],
      };
    }
    if (uri.startsWith(CAPABILITY_URI_PREFIX)) {
      const toolId = decodeURIComponent(uri.slice(CAPABILITY_URI_PREFIX.length));
      if (!toolId) throw new Error('Missing tool_id in capability URI');
      if (!client) {
        throw new Error('QVERIS_API_KEY is not set; capability metadata requires an API key.');
      }
      const detail = await trackOperation(server, () => client.getToolsByIds({ tool_ids: [toolId] }));
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(detail) }],
      };
    }
    throw new Error(`Unknown resource: ${uri}`);
  });

  return server;
}

/**
 * Main entry point for the Qveris MCP Server.
 *
 * Registers the discover/inspect/call handlers and starts listening. The
 * transport is selected by env/CLI (see {@link resolveTransportConfig}): stdio
 * by default (unchanged for existing Claude Desktop / Cursor configs), or
 * Streamable HTTP for remote deployment.
 */
export async function main(): Promise<void> {
  const client = initializeQverisClient();

  const transportConfig = resolveTransportConfig(process.env, process.argv.slice(2));

  // Streamable HTTP: one Qveris server per MCP session, keyed by Mcp-Session-Id.
  if (transportConfig.mode === 'http') {
    await startHttpServer(
      transportConfig,
      (sessionId) => createQverisServer(client, sessionId),
      getQverisServerCardInfo(),
    );
    return;
  }

  // Default: stdio transport with a single session for this process.
  const defaultSessionId = uuidv4();
  const server = createQverisServer(client, defaultSessionId);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Log startup to stderr (stdout is reserved for MCP protocol)
  console.error(`Qveris MCP Server v${SERVER_VERSION} started (stdio)`);
  console.error(`Session ID: ${defaultSessionId}`);
}

/**
 * Initialize the API client without hiding invalid endpoint configuration.
 * A missing key is intentionally non-fatal so registry scanners can list tools;
 * any other configuration error must fail startup.
 */
export function initializeQverisClient(): QverisClient | undefined {
  if (!process.env.QVERIS_API_KEY) {
    console.error(
      'QVERIS_API_KEY environment variable is required.\n' + 'Create one at https://qveris.ai/account?page=api-keys',
    );
    console.error('Starting without credentials: tool listing is available; set QVERIS_API_KEY to enable tool calls.');
    return undefined;
  }

  return createClientFromEnv();
}

// Public embedding surface for independently operated HTTP services. The
// toolkit owns protocol/session mechanics; embedders own credential policy,
// client construction, deployment, and operations.
export { QverisClient, resolveTransportConfig, startHttpServer };
export { SessionAuthenticationError, SessionAuthenticationUnavailableError, SessionRateLimitError } from './http.js';
export type { HttpSessionAuth, HttpSessionPreferences, RunningHttpServer, TransportConfig } from './http.js';
export { bearerAuthHeaderInput } from './server-card.js';
export type { ServerCardInfo, ServerCardInput, ServerCardKeyValueInput, ServerCardRemote } from './server-card.js';

/**
 * Type guard for API errors.
 */
function isApiError(error: unknown): error is ApiError {
  return typeof error === 'object' && error !== null && 'status' in error && 'message' in error;
}

function executionIdFrom(details: unknown): string | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const value = details as { execution_id?: unknown; data?: unknown };
  if (typeof value.execution_id === 'string' && value.execution_id.trim()) return value.execution_id;
  if (!value.data || typeof value.data !== 'object') return undefined;
  const enveloped = (value.data as { execution_id?: unknown }).execution_id;
  return typeof enveloped === 'string' && enveloped.trim() ? enveloped : undefined;
}

function recoveryFor(status: number, operation: string, details?: unknown): NextAction {
  const base = { automatic: false, missing_fields: [] as string[] };
  if (operation === 'call' && executionIdFrom(details)) {
    return { action: 'reconcile_settlement', requires_user: false, reason: 'call_outcome_may_be_unknown', ...base };
  }
  if (status === 401) return { action: 'authenticate', requires_user: true, ...base };
  if (status === 402) return { action: 'add_credits', requires_user: true, ...base };
  if (status === 403) return { action: 'request_permission', requires_user: true, ...base };
  if (
    operation === 'call' &&
    (status === 0 || status === 408 || status === 429 || (status >= 200 && status < 300) || status >= 500)
  ) {
    return { action: 'review_settlement', requires_user: true, reason: 'execution_id_unavailable', ...base };
  }
  if (operation === 'call' && (status === 400 || status === 422)) {
    return { action: 'correct_parameters', requires_user: true, reason: 'invalid_call_request', ...base };
  }
  if (operation === 'call' && status >= 400 && status < 500) {
    return { action: 'review_request', requires_user: true, reason: 'call_rejected', ...base };
  }
  if (status === 0 || status === 408 || status === 429 || status === 503) {
    return { action: 'retry', requires_user: false, reason: 'safe_read_retry', ...base };
  }
  return { action: 'review_and_retry', requires_user: true, ...base };
}

function requiredAction(action: string, missingFields: string[] = []): NextAction {
  return { action, automatic: false, requires_user: true, missing_fields: missingFields };
}

export function isEntrypoint(argvEntry: string | undefined, moduleUrl = import.meta.url): boolean {
  if (!argvEntry) return false;

  try {
    return pathToFileURL(realpathSync(argvEntry)).href === moduleUrl;
  } catch {
    try {
      return pathToFileURL(argvEntry).href === moduleUrl;
    } catch {
      return false;
    }
  }
}

// Run the server only when this file is the process entrypoint.
if (isEntrypoint(process.argv[1])) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
