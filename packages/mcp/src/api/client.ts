/**
 * Qveris API HTTP Client
 *
 * Provides a type-safe HTTP client for interacting with the Qveris REST API.
 * Handles authentication, request formatting, timeouts, and error handling.
 *
 * @module api/client
 */

import type {
  SearchRequest,
  SearchResponse,
  GetToolsByIdsRequest,
  ExecuteRequest,
  ExecuteResponse,
  ToolExecutionReconciliationData,
  ExecutionLookupResponse,
  ProbeRequest,
  ProbeResponse,
  CreditsResponse,
  UsageHistoryRequest,
  UsageEventsResponse,
  CreditsLedgerRequest,
  CreditsLedgerResponse,
  ApiEnvelope,
  QverisClientConfig,
  ApiError,
  ApiObservability,
  ApiOperation,
  ExecuteTransportOptions,
} from '../types.js';
import { randomUUID } from 'node:crypto';
import { isPreDispatchPaymentRejection } from '../payment-rejection.js';

const locallyAddedCallRecovery = new WeakSet<object>();

/** Identifies a recovery action added locally when the server supplied none. */
export function hasLocallyAddedCallRecovery(response: object): boolean {
  return locallyAddedCallRecovery.has(response);
}

import {
  computeRetryDelayMs,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_DELAY_MS,
  parseRetryAfterMs,
  resolveMaxRetries,
  RETRYABLE_STATUS,
} from '../retry.js';
import { normalizeCreditBalanceResponse } from './credit-balance.js';

const DEFAULT_BASE_URL = 'https://qveris.ai/api/v1';
const MAX_ISSUED_EXECUTION_KEYS = 1024;

/**
 * Resolve the base URL for the QVeris API.
 * Priority: explicit baseUrl > QVERIS_BASE_URL env > built-in default.
 * API keys and QVERIS_REGION never affect endpoint selection.
 */
function resolveBaseUrl(explicitBaseUrl?: string): string {
  if (explicitBaseUrl !== undefined) return normalizeBaseUrl(explicitBaseUrl);
  if (typeof process.env.QVERIS_BASE_URL === 'string') {
    return normalizeBaseUrl(process.env.QVERIS_BASE_URL);
  }
  return DEFAULT_BASE_URL;
}

function normalizeBaseUrl(value: string): string {
  const candidate = value.trim();
  if (!candidate) throw new Error('Qveris API base URL must not be empty');
  if (!/^https?:\/\/[^/?#\s\\]/i.test(candidate) || /\s/.test(candidate) || candidate.includes('\\')) {
    throw new Error('Qveris API base URL must be a valid HTTP(S) URL');
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('Qveris API base URL must be a valid HTTP(S) URL');
  }

  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Qveris API base URL must be a valid HTTP(S) URL');
  }
  if (url.username || url.password || candidate.includes('?') || candidate.includes('#')) {
    throw new Error('Qveris API base URL must not contain credentials, a query, or a fragment');
  }

  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

/** Default timeout: 30s for search/inspect, 120s for execute */
const DEFAULT_TIMEOUT_MS = 30_000;
const EXECUTE_TIMEOUT_MS = 120_000;

/**
 * Qveris API Client
 *
 * A lightweight HTTP client for the Qveris API using native fetch.
 * Requires Node.js 18+ for native fetch support.
 *
 * @example
 * ```typescript
 * const client = new QverisClient({ apiKey: process.env.QVERIS_API_KEY! });
 *
 * const searchResult = await client.searchTools({
 *   query: 'weather API',
 *   limit: 5
 * });
 *
 * const execResult = await client.executeTool('tool-id', {
 *   search_id: searchResult.search_id,
 *   parameters: { city: 'London' }
 * });
 * ```
 */
export class QverisClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxRetries: number;
  private rateLimitRetries = 0;
  private readonly issuedExecutionKeys = new Set<string>();

  constructor(config: QverisClientConfig) {
    if (!config.apiKey) {
      throw new Error('Qveris API key is required');
    }
    this.apiKey = config.apiKey;
    this.baseUrl = resolveBaseUrl(config.baseUrl);
    this.defaultTimeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    // Retries for 429/503: explicit config wins, then the env var (the MCP
    // server itself is env-configured), then the default.
    this.maxRetries = resolveMaxRetries(config.maxRetries ?? process.env.QVERIS_MAX_RETRIES);
  }

  /**
   * How many times the client has backed off on a rate-limited (429) /
   * transient (503) response so far — retried pressure, not failure.
   */
  get rateLimitRetryCount(): number {
    return this.rateLimitRetries;
  }

  /** Bind a previously issued Call key restored by host-controlled persistence. */
  bindExecutionKey(idempotencyKey: string): void {
    this.rememberExecutionKey(idempotencyKey);
  }

  /** Whether this client issued or the host explicitly bound a Call key. */
  hasIssuedExecutionKey(idempotencyKey: string): boolean {
    return this.issuedExecutionKeys.has(idempotencyKey);
  }

  private rememberExecutionKey(idempotencyKey: string): void {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      throw new Error('idempotency key must be a non-empty string.');
    }
    this.issuedExecutionKeys.delete(idempotencyKey);
    this.issuedExecutionKeys.add(idempotencyKey);
    if (this.issuedExecutionKeys.size > MAX_ISSUED_EXECUTION_KEYS) {
      const oldest = this.issuedExecutionKeys.values().next().value as string | undefined;
      if (oldest !== undefined) this.issuedExecutionKeys.delete(oldest);
    }
  }

  /** Sleep for `ms` (a seam so tests can stub out the wait). */
  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Makes an authenticated HTTP request to the Qveris API.
   */
  private async request<T>(
    operation: ApiOperation,
    method: 'GET' | 'POST',
    endpoint: string,
    body?: unknown,
    timeoutMs?: number,
    query?: Record<string, unknown>,
    headers: Record<string, string> = {},
    sensitiveQueryKeys: readonly string[] = [],
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}${endpoint}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }
    const resolvedTimeoutMs = timeoutMs ?? this.defaultTimeoutMs;
    const queryParams = Object.fromEntries(
      [...url.searchParams.entries()].map(([key, value]) => [
        key,
        sensitiveQueryKeys.includes(key) ? '[REDACTED]' : value,
      ]),
    );
    const observableUrl = new URL(url);
    for (const key of sensitiveQueryKeys)
      if (observableUrl.searchParams.has(key)) observableUrl.searchParams.set(key, '[REDACTED]');
    const requestContext: ApiObservability = {
      source: 'qveris_api',
      operation,
      method,
      endpoint,
      url: observableUrl.toString(),
      ...(Object.keys(queryParams).length > 0 && { query_params: queryParams }),
      timeout_ms: resolvedTimeoutMs,
    };

    // Retry rate-limited (429) / transient (503) responses: honor Retry-After,
    // otherwise exponential backoff with jitter, bounded by maxRetries. Each
    // attempt is a fresh fetch with its own timeout.
    const retryLimit = operation === 'call' ? 0 : this.maxRetries;
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), resolvedTimeoutMs);
      // eslint-disable-next-line no-useless-assignment -- TS definite-assignment needs the init across try/finally
      let retryDelayMs: number | null = null;

      try {
        const response = await fetch(url.toString(), {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            ...headers,
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          redirect: 'error',
        });

        if (RETRYABLE_STATUS.has(response.status) && attempt < retryLimit) {
          retryDelayMs = computeRetryDelayMs({
            retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
            attempt,
            baseDelayMs: DEFAULT_BASE_DELAY_MS,
            maxDelayMs: DEFAULT_MAX_DELAY_MS,
          });
          // Discard the body so the connection is released before we retry.
          // (`.cancel?.()` so a body without cancel — e.g. a test double —
          // can't throw here and mask the rate-limit as a network error.)
          await response.body?.cancel?.().catch(() => undefined);
          this.rateLimitRetries++;
        } else if (!response.ok) {
          const status = response.status;
          let errorMessage: string;
          let errorDetails: unknown;

          try {
            const errorBody = (await response.json()) as Record<string, unknown>;
            errorMessage =
              (errorBody.error_message as string) ||
              (errorBody.message as string) ||
              (errorBody.error as string) ||
              response.statusText;
            errorDetails = errorBody;
          } catch {
            errorMessage = response.statusText || `HTTP ${status}`;
          }

          // Provide actionable hints for specific status codes
          if (status === 402) {
            const pricingHost = this.baseUrl.includes('qveris.cn') ? 'https://qveris.cn' : 'https://qveris.ai';
            errorMessage = `Insufficient credits. ${errorMessage}. Purchase credits at ${pricingHost}/pricing`;
          }

          const error: ApiError = {
            status,
            message: errorMessage,
            ...(errorDetails !== undefined && { details: errorDetails }),
            observability: withErrorContext(requestContext, 'http_error', status, extractRequestId(response)),
          };

          throw error;
        } else {
          try {
            return normalizeCreditBalanceResponse(await response.json()) as T;
          } catch {
            const error: ApiError = {
              status: response.status,
              message: 'Invalid or empty JSON response from API',
              observability: withErrorContext(
                requestContext,
                'invalid_json',
                response.status,
                extractRequestId(response),
              ),
            };
            throw error;
          }
        }
      } catch (err: unknown) {
        if (isApiError(err)) {
          throw err;
        }
        if (err instanceof Error && err.name === 'AbortError') {
          const cause = getErrorCause(err);
          const error: ApiError = {
            status: 408,
            message: 'Request timed out. Check connectivity or increase timeout.',
            observability: withErrorContext(requestContext, 'timeout', 0),
            ...(cause && { cause }),
          };
          throw error;
        }
        const cause = getErrorCause(err);
        const error: ApiError = {
          status: 0,
          message: getErrorMessage(err, 'Network request failed'),
          observability: withErrorContext(requestContext, 'network_error', 0),
          ...(cause && { cause }),
        };
        throw error;
      } finally {
        clearTimeout(timeout);
      }

      // Only reached on the retry path (success returns, errors throw above).
      await this.sleep(retryDelayMs ?? 0);
    }
  }

  /**
   * Search for tools based on a natural language query.
   * This is the Discover action and is free.
   */
  async searchTools(request: SearchRequest): Promise<SearchResponse> {
    const body: Record<string, unknown> = { ...request };
    try {
      return await this.request<SearchResponse>('discover', 'POST', '/search', body);
    } catch (error) {
      const unsupported = unsupportedOptionalFields(error, new Set(['view', 'lang']));
      if (unsupported.length === 0) throw error;
      for (const field of unsupported) delete body[field];
      return this.request<SearchResponse>('discover', 'POST', '/search', body);
    }
  }

  /**
   * Get tool descriptions by their IDs.
   * This is the Inspect action and is free.
   */
  async getToolsByIds(request: GetToolsByIdsRequest): Promise<SearchResponse> {
    return this.request<SearchResponse>('inspect', 'POST', '/tools/by-ids', request);
  }

  /**
   * Validate candidate parameters and obtain a zero-cost quote without
   * executing the capability.
   */
  async probeTool(toolId: string, request: ProbeRequest = {}): Promise<ProbeResponse> {
    const endpoint = `/tools/probe?tool_id=${encodeURIComponent(toolId)}`;
    return this.request<ProbeResponse>('probe', 'POST', endpoint, {
      parameters: request.parameters ?? {},
      checks: request.checks ?? ['schema'],
      live_budget: request.live_budget ?? 'none',
      ...(request.sub_user_id !== undefined && { sub_user_id: request.sub_user_id }),
    });
  }

  /**
   * Execute a tool with the specified parameters.
   * This is the Call action; the response may include pre-settlement billing.
   * Uses a longer timeout (120s) by default.
   */
  async executeTool(
    toolId: string,
    request: ExecuteRequest,
    options: ExecuteTransportOptions = {},
  ): Promise<ExecuteResponse> {
    const endpoint = `/tools/execute?tool_id=${encodeURIComponent(toolId)}`;
    const idempotencyKey = options.idempotencyKey ?? randomUUID();
    this.rememberExecutionKey(idempotencyKey);
    try {
      const result = await this.request<ExecuteResponse>(
        'call',
        'POST',
        endpoint,
        request,
        EXECUTE_TIMEOUT_MS,
        undefined,
        { 'Idempotency-Key': idempotencyKey },
      );
      const executionId = executionIdFrom(result) ?? null;
      if (typeof result?.success === 'boolean' && executionId) {
        if (result.success === false) {
          const response = {
            ...result,
            next_action: {
              action: 'reconcile_settlement',
              automatic: false,
              requires_user: false,
              missing_fields: [],
              reason: 'call_failed_after_submission',
            },
          };
          if (result.next_action == null) locallyAddedCallRecovery.add(response);
          return response;
        }
        return result;
      }
      const malformed: ApiError = {
        status: 200,
        message: 'Call response did not match the expected contract',
        ...(executionId && { details: { execution_id: executionId } }),
        observability: {
          source: 'qveris_api',
          operation: 'call',
          method: 'POST',
          endpoint,
          url: `${this.baseUrl}${endpoint}`,
          timeout_ms: EXECUTE_TIMEOUT_MS,
          http_status: 200,
          error_type: 'invalid_response',
        },
      };
      throw malformed;
    } catch (error) {
      if (isApiError(error) && error.status === 402) {
        const confirmed =
          isPreDispatchPaymentRejection(error.details) && error.recovery == null && error.next_action == null;
        error.message = confirmed
          ? 'Call was not dispatched. Review your balance and billing.'
          : 'Execution outcome requires review.';
        error.details = confirmed
          ? {
              success: false,
              dispatch: false,
              outcome_certainty: 'not_executed',
              error_code: (error.details as { error_code: string }).error_code,
              execution_id: (error.details as { execution_id: string }).execution_id,
            }
          : undefined;
        error.next_action = {
          action: confirmed ? 'review_billing' : 'lookup_execution',
          automatic: false,
          requires_user: true,
          missing_fields: [],
        };
        if (!confirmed) error.idempotency_key = idempotencyKey;
        throw error;
      }
      const uncertain = isUncertainCallError(error);
      const status =
        error && typeof error === 'object' && 'status' in error ? (error as { status?: unknown }).status : undefined;
      if (error && typeof error === 'object' && (uncertain || status === 200 || status === 409)) {
        (error as ApiError & { idempotency_key?: string }).idempotency_key = idempotencyKey;
      }
      if (!uncertain) throw error;
      let recoveryData: ExecutionLookupResponse | undefined;
      try {
        const recovered = await this.getExecutionByIdempotencyKey(idempotencyKey);
        const data = unwrapApiEnvelopeData(recovered) as ExecutionLookupResponse | undefined;
        if (data?.status === 'completed' && data.response && typeof data.response === 'object') {
          const response = normalizeCreditBalanceResponse(data.response) as ExecuteResponse;
          if (typeof response.success === 'boolean' && executionIdFrom(response)) return response;
        }
        recoveryData = data;
      } catch {
        // Recovery is read-only. Never submit a second execute request with a new key.
      }
      if (error && typeof error === 'object') {
        const recoverable = error as ApiError & { recovery?: unknown; idempotency_key?: string };
        if (recoveryData) recoverable.recovery = recoveryData;
      }
      throw error;
    }
  }

  /** Read-only recovery for an execute request whose response may have been lost. */
  async getExecutionByIdempotencyKey(idempotencyKey: string): Promise<unknown> {
    if (!this.hasIssuedExecutionKey(idempotencyKey)) {
      throw new Error('Execution lookup key was not issued or bound by this QverisClient instance.');
    }
    return this.request<unknown>(
      'call',
      'GET',
      '/tools/executions/by-idempotency-key',
      undefined,
      this.defaultTimeoutMs,
      { key: idempotencyKey },
      {},
      ['key'],
    );
  }

  /** Read-only host API; deliberately not exposed as an MCP model argument. */
  async reconcileToolExecution(idempotencyKey: string): Promise<ToolExecutionReconciliationData> {
    if (!idempotencyKey.trim()) throw new Error('idempotencyKey must not be empty');
    const response = await this.request<ApiEnvelope<ToolExecutionReconciliationData> | ToolExecutionReconciliationData>(
      'call_reconciliation',
      'GET',
      '/tools/executions/by-idempotency-key',
      undefined,
      undefined,
      { key: idempotencyKey },
      {},
      ['key'],
    );
    if ('status' in response && 'data' in response) {
      if (response.status !== 'success' || response.data == null) {
        throw new Error(response.message || 'Call reconciliation failed');
      }
      return response.data;
    }
    return response;
  }

  /**
   * Get current credit balance and bucket details.
   */
  async getCredits(): Promise<ApiEnvelope<CreditsResponse> | CreditsResponse> {
    return this.request<ApiEnvelope<CreditsResponse> | CreditsResponse>('credits', 'GET', '/auth/credits');
  }

  /**
   * Query request-level usage audit history.
   */
  async getUsageHistory(request: UsageHistoryRequest): Promise<ApiEnvelope<UsageEventsResponse> | UsageEventsResponse> {
    return this.request<ApiEnvelope<UsageEventsResponse> | UsageEventsResponse>(
      'usage_history',
      'GET',
      '/auth/usage/history/v2',
      undefined,
      this.defaultTimeoutMs,
      request as Record<string, unknown>,
    );
  }

  /**
   * Query final credits ledger entries.
   */
  async getCreditsLedger(
    request: CreditsLedgerRequest,
  ): Promise<ApiEnvelope<CreditsLedgerResponse> | CreditsLedgerResponse> {
    return this.request<ApiEnvelope<CreditsLedgerResponse> | CreditsLedgerResponse>(
      'credits_ledger',
      'GET',
      '/auth/credits/ledger',
      undefined,
      this.defaultTimeoutMs,
      request as Record<string, unknown>,
    );
  }
}

/**
 * Creates a Qveris client from environment variables.
 * Reads the API key from QVERIS_API_KEY and an optional endpoint override from
 * QVERIS_BASE_URL.
 */
export function createClientFromEnv(): QverisClient {
  const apiKey = process.env.QVERIS_API_KEY;

  if (!apiKey) {
    throw new Error(
      'QVERIS_API_KEY environment variable is required.\n' + 'Create one at https://qveris.ai/account?page=api-keys',
    );
  }

  const client = new QverisClient({ apiKey });
  console.error(`API endpoint: ${resolveBaseUrl()}`);

  return client;
}

function withErrorContext(
  context: ApiObservability,
  errorType: NonNullable<ApiObservability['error_type']>,
  httpStatus?: number,
  requestId?: string,
): ApiObservability {
  return {
    ...context,
    error_type: errorType,
    ...(httpStatus !== undefined && { http_status: httpStatus }),
    ...(requestId && { request_id: requestId }),
  };
}

function extractRequestId(response: Response): string | undefined {
  const headers = response.headers;
  return (
    headers?.get('x-request-id') ?? headers?.get('x-qveris-request-id') ?? headers?.get('x-correlation-id') ?? undefined
  );
}

function isApiError(error: unknown): error is ApiError {
  return typeof error === 'object' && error !== null && 'status' in error && 'message' in error;
}

function unsupportedOptionalFields(error: unknown, allowedFields: ReadonlySet<string>): string[] {
  if (!isApiError(error) || error.status !== 422 || !error.details) return [];
  const body = error.details as Record<string, unknown>;
  const candidates = Array.isArray(body.detail) ? body.detail : Array.isArray(body.details) ? body.details : [];
  const fields = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const item = candidate as Record<string, unknown>;
    const loc = Array.isArray(item.loc) ? item.loc : [];
    const field = loc.at(-1);
    if (item.type === 'extra_forbidden' && typeof field === 'string' && allowedFields.has(field)) {
      fields.add(field);
    }
  }
  return [...fields];
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

function executionIdFrom(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { execution_id?: unknown; data?: unknown };
  if (typeof record.execution_id === 'string' && record.execution_id.trim()) return record.execution_id;
  if (!record.data || typeof record.data !== 'object') return undefined;
  const enveloped = (record.data as { execution_id?: unknown }).execution_id;
  return typeof enveloped === 'string' && enveloped.trim() ? enveloped : undefined;
}

function getErrorCause(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause = error.cause;
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string' && cause) return cause;
  return undefined;
}

function isUncertainCallError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  const status = (error as { status?: unknown }).status;
  return status === 0 || status === 200 || status === 408 || (typeof status === 'number' && status >= 500);
}

function unwrapApiEnvelopeData(value: unknown): unknown {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as { status?: unknown; data?: unknown };
  return typeof record.status === 'string' && 'data' in record ? record.data : value;
}
