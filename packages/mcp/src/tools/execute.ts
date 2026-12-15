/**
 * call MCP Tool Implementation (formerly execute_tool)
 *
 * Executes a specific remote tool with provided parameters.
 * Reuse a current authenticated Discover or Inspect route when it matches.
 *
 * @module tools/execute
 */

import type { QverisClient } from '../api/client.js';
import { normalizeCreditBalanceResponse } from '../api/credit-balance.js';
import type { ExecuteResponse } from '../types.js';
import { probeGuidance } from '../execution-guidance.js';

export class ExecutePreflightError extends Error {
  constructor(readonly guidance: ReturnType<typeof probeGuidance>) {
    super(guidance.message);
  }
}

/**
 * Input parameters for the call tool.
 */
export interface ExecuteToolInput {
  /** End-user identity for provider OAuth; use the same value as Probe. */
  sub_user_id?: string;
  /**
   * The ID of the remote tool to execute.
   * From the same authenticated route as search_id.
   */
  tool_id: string;

  /**
   * The matching authenticated Discover or Inspect search_id.
   * Links the execution to the original search for analytics and billing.
   */
  search_id: string;

  /**
   * Dictionary of parameters to pass to the remote tool.
   * Keys are parameter names, values can be of any type.
   *
   * @example {"city": "London", "units": "metric"}
   * @example {"query": "AI news", "limit": 10}
   */
  params_to_tool: Record<string, unknown>;

  /**
   * Session identifier for tracking user sessions.
   * If not provided, the server will use an auto-generated session ID.
   */
  session_id?: string;

  /** Model that selected and parameterized this capability call. */
  model?: string;

  /**
   * Maximum size of response data in bytes.
   * If the tool generates data longer than this limit, the response
   * will be truncated and a download URL provided for the full content.
   *
   * @default 20480 (20KB)
   * Must be -1 (no limit) or a positive integer.
   */
  max_response_size?: number;

  /** Server-side result projection. Omit for the legacy/full response. */
  respond_with?: 'full' | 'summary' | `fields:${string}`;

  /** Probe and require the server-side exact quote to be zero before Call. */
  require_zero_quote?: boolean;
}

/**
 * JSON Schema for the call tool input.
 * Used by MCP to validate and document the tool parameters.
 */
export const executeToolSchema = {
  type: 'object' as const,
  properties: {
    sub_user_id: {
      type: 'string',
      minLength: 1,
      pattern: '.*\\S.*',
      description: 'End-user identity for provider OAuth; use the same value as Probe.',
    },
    tool_id: {
      type: 'string',
      description: 'Tool ID from the matching authenticated Discover or Inspect result.',
    },
    search_id: {
      type: 'string',
      description:
        'Matching authenticated search_id from Discover or Inspect. Reuse a current cached route for the same tool, account and deployment; never use a public ID.',
    },
    params_to_tool: {
      type: 'object',
      description:
        'A dictionary of parameters to pass to the remote tool. ' +
        'Keys are param names and values can be of any type. ' +
        'Example: {"city": "London", "units": "metric"}',
    },
    session_id: {
      type: 'string',
      description:
        'Session identifier for tracking user sessions. ' +
        'If not provided, an auto-generated session ID will be used.',
    },
    model: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[^\\s\\x00-\\x1f\\x7f]+$',
      description:
        'Optional model identifier, at most 128 characters with no whitespace or control characters. Use an identifier, not a display name; omit when unknown.',
    },
    max_response_size: {
      anyOf: [{ const: -1 }, { type: 'integer', minimum: 1 }],
      description:
        'Automatic inline limit measured in UTF-8 bytes. When respond_with is omitted, oversized results use the overflow envelope. ' +
        'Explicit full takes precedence over a finite value and either returns complete inline data or fails with response_too_large. ' +
        'Use -1 for no limit. Default is 20480 (20KB).',
      default: 20480,
    },
    respond_with: {
      type: 'string',
      pattern: '^(full|summary|fields:.+)$',
      description:
        'Server-side result projection: omit for compatibility auto-delivery; use "full" to force complete inline data, ' +
        '"summary", or "fields:<JSONPath,...>".',
    },
    require_zero_quote: {
      type: 'boolean',
      description:
        'When true, Probe schema and exact quote first, then require the server to reject the Call unless the current quote is exactly zero.',
    },
  },
  required: ['tool_id', 'search_id', 'params_to_tool'],
};

const modelIdentifierPattern = new RegExp(executeToolSchema.properties.model.pattern, 'u');

/**
 * Executes the call operation.
 *
 * @param client - Initialized Qveris API client
 * @param input - Execution parameters
 * @param defaultSessionId - Fallback session ID if not provided in input
 * @returns Execution result from the tool
 * @throws {Error} If params_to_tool is not a JSON object
 */
export async function executeExecuteTool(
  client: QverisClient,
  input: ExecuteToolInput,
  defaultSessionId: string,
  onExecuteError?: (error: unknown) => void,
): Promise<ExecuteResponse> {
  if ('max_credits' in (input as unknown as Record<string, unknown>)) {
    throw new Error(
      'max_credits is not enforced for exact-tool Call. Use a server-enforced credit budget or a supported zero-quote guard.',
    );
  }
  if (!isParamsObject(input.params_to_tool)) {
    throw new Error('params_to_tool must be a JSON object.');
  }
  if ('idempotency_key' in (input as unknown as Record<string, unknown>)) {
    throw new Error('idempotency_key is host-controlled transport metadata and is not accepted in call arguments.');
  }
  if (
    input.max_response_size !== undefined &&
    input.max_response_size !== -1 &&
    (!Number.isInteger(input.max_response_size) || input.max_response_size <= 0)
  ) {
    throw new Error('max_response_size must be -1 or a positive integer.');
  }

  if (
    input.model !== undefined &&
    (typeof input.model !== 'string' ||
      Array.from(input.model).length > executeToolSchema.properties.model.maxLength ||
      !modelIdentifierPattern.test(input.model))
  ) {
    throw new Error(
      'model must be a non-empty identifier of at most 128 characters without whitespace or control characters; omit it when unknown.',
    );
  }

  if (input.require_zero_quote === true) {
    const probe = await client.probeTool(input.tool_id, {
      ...(input.sub_user_id !== undefined && { sub_user_id: input.sub_user_id }),
      parameters: input.params_to_tool,
      checks: ['schema', 'quote'],
      live_budget: 'none',
    });
    const advice = probeGuidance(probe, true, input.tool_id);
    if (advice.action === 'confirm_budget' && probe.quote?.exact === false) {
      throw new ExecutePreflightError({
        ...advice,
        message: 'Zero-quote Call blocked: an exact zero-credit quote is required; an estimate is not a spending cap.',
      });
    }
    if (advice.action !== 'review_and_call') throw new ExecutePreflightError(advice);
    if (
      probe.executable !== true ||
      !Array.isArray(probe.execution_constraints_supported) ||
      !probe.execution_constraints_supported.every((value) => typeof value === 'string') ||
      !probe.execution_constraints_supported.includes('require_zero_quote_v1') ||
      probe.schema?.valid !== true ||
      probe.quote?.exact !== true ||
      probe.quote.currency !== 'credits' ||
      typeof probe.quote.estimate_credits !== 'number' ||
      probe.quote.estimate_credits !== 0
    ) {
      throw new ExecutePreflightError({
        action: 'stop_and_review_preflight',
        reason: 'zero_quote_not_confirmed',
        message:
          'Zero-quote Call blocked: executable schema, require_zero_quote_v1 support, and exact zero-credit quote were not confirmed.',
        automatic: false,
      });
    }
  }

  const request = {
    search_id: input.search_id,
    session_id: input.session_id ?? defaultSessionId,
    ...(input.model !== undefined && { model: input.model }),
    parameters: input.params_to_tool,
    ...(input.sub_user_id !== undefined && { sub_user_id: input.sub_user_id }),
    max_response_size: input.max_response_size,
    ...(input.respond_with !== undefined && { respond_with: input.respond_with }),
    ...(input.require_zero_quote !== undefined && { require_zero_quote: input.require_zero_quote }),
  };
  let response: ExecuteResponse;
  try {
    response = await client.executeTool(input.tool_id, request);
  } catch (error) {
    onExecuteError?.(error);
    throw error;
  }

  return normalizeCreditBalanceResponse(response);
}

function isParamsObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
