/**
 * QVeris API client.
 *
 * A lightweight, dependency-free typed client for the QVeris REST API using
 * native fetch (Node.js 18+). Handles authentication, endpoint resolution,
 * success-envelope unwrapping, timeouts, and error normalization.
 *
 * The wire semantics mirror the Python SDK (`qveris` on PyPI) and the MCP
 * server (`@qverisai/mcp`).
 *
 * @module client
 */

import { QverisApiError } from './errors.js';
import { ApiKeyCredentialProvider, resolveCredential } from './credentials.js';
import type { CredentialProvider } from './credentials.js';
import {
  computeRetryDelayMs,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_DELAY_MS,
  parseRetryAfterMs,
  resolveMaxRetries,
  RETRYABLE_STATUS,
} from './retry.js';
import { normalizeCreditBalanceResponse } from './credit-balance.js';
import { assertOperationAccess, resolveAccessMode } from './access-mode.js';
import type { ClientAccessMode } from './access-mode.js';
import { isPublicDiscoveryContext, isPublicResponse, validatePublicBody } from './public-discovery.js';
import type { PublicSearchResponse, PublicDiscoveryContext } from './public-discovery.js';
import type {
  ApiEnvelope,
  ApiError,
  ApiObservability,
  ApiOperation,
  CapabilityDetailResponse,
  CapabilityQueryRequest,
  CapabilityQueryResponse,
  CreditsLedgerRequest,
  CreditsLedgerResponse,
  CreditsResponse,
  ExecuteResponse,
  ToolExecutionReconciliationData,
  ProbeCheck,
  ProbeLiveBudget,
  ProbeResponse,
  QverisClientConfig,
  SearchResponse,
  UsageEventsResponse,
  UsageHistoryRequest,
} from './types.js';

/** Configuration accepted by the QVeris REST client. */
export type QverisClientOptions = Omit<QverisClientConfig, 'apiKey'> & {
  /** Exact OAuth audience/resource forwarded to credential providers. */
  credentialAudience?: string;
  /** OAuth scopes forwarded to credential providers. */
  credentialScopes?: readonly string[];
} & (
    | {
        /** API authentication token. Mutually exclusive with credentialProvider. */
        apiKey: string;
        publicReadOnly?: false;
        credentialProvider?: never;
      }
    | {
        apiKey?: never;
        /** Async-capable credential source. Mutually exclusive with apiKey. */
        credentialProvider: CredentialProvider;
        publicReadOnly?: false;
      }
    | { publicReadOnly: true; apiKey?: never; credentialProvider?: never }
  );

export type PublicDiscoveryClientOptions = Omit<QverisClientConfig, 'apiKey'> & {
  apiKey?: never;
  credentialProvider?: never;
};
export type PublicDiscoverOptions = Omit<DiscoverOptions, 'sessionId' | 'lang'>;
export interface PublicInspectOptions {
  searchId?: PublicDiscoveryContext;
  view?: 'routing' | 'full';
  timeoutMs?: number;
}
/** Restricted public surface; sign-in requires a new authenticated client. */
export interface PublicDiscoveryClient {
  discover(query: string, options?: PublicDiscoverOptions): Promise<PublicSearchResponse>;
  inspect(toolIds: string | string[], options?: PublicInspectOptions): Promise<PublicSearchResponse>;
}

const DEFAULT_BASE_URL = 'https://qveris.ai/api/v1';

/**
 * Resolve the base URL for the QVeris API.
 * Priority: explicit baseUrl > QVERIS_BASE_URL env > built-in default.
 * API keys and QVERIS_REGION never affect endpoint selection.
 */
function resolveBaseUrl(explicitBaseUrl?: string): string {
  if (explicitBaseUrl !== undefined) return normalizeBaseUrl(explicitBaseUrl);
  if (typeof process !== 'undefined' && typeof process.env?.QVERIS_BASE_URL === 'string') {
    return normalizeBaseUrl(process.env.QVERIS_BASE_URL);
  }
  return DEFAULT_BASE_URL;
}

function normalizeBaseUrl(value: string): string {
  const candidate = value.trim();
  if (!candidate) throw new Error('QVeris API base URL must not be empty');
  if (!/^https?:\/\/[^/?#\s\\]/i.test(candidate) || /\s/.test(candidate) || candidate.includes('\\')) {
    throw new Error('QVeris API base URL must be a valid HTTP(S) URL');
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('QVeris API base URL must be a valid HTTP(S) URL');
  }

  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    throw new Error('QVeris API base URL must be a valid HTTP(S) URL');
  }
  if (url.username || url.password || candidate.includes('?') || candidate.includes('#')) {
    throw new Error('QVeris API base URL must not contain credentials, a query, or a fragment');
  }

  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

/** Default timeout: 30s for discover/inspect/audit, 120s for call */
const DEFAULT_TIMEOUT_MS = 30_000;
const EXECUTE_TIMEOUT_MS = 120_000;

function unsupportedOptionalFields(error: unknown, allowedFields: ReadonlySet<string>): string[] {
  if (!(error instanceof QverisApiError) || error.status !== 422 || !error.details) return [];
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

/** Options for {@link Qveris.discover}. */
export interface DiscoverOptions {
  /** Maximum number of results (1-100, server default 20) */
  limit?: number;
  /** Session identifier for tracking */
  sessionId?: string;
  /** Response projection. Omit for the legacy/full response shape. */
  view?: 'routing' | 'full';
  /** Response language. Omit to use server-side language negotiation. */
  lang?: 'zh' | 'en';
  /** Per-request timeout override in milliseconds */
  timeoutMs?: number;
}

/** Options for {@link Qveris.inspect}. */
export interface InspectOptions {
  /** The search_id from the discover call that returned the tool(s) */
  searchId?: string;
  /** Session identifier for tracking */
  sessionId?: string;
  /** Per-request timeout override in milliseconds */
  timeoutMs?: number;
  /** Public read-only projection; omitted for normal authenticated Inspect. */
  view?: 'routing' | 'full';
}

/** Options for {@link Qveris.call}. */
export interface CallOptions {
  /** End-user identity for provider OAuth; use the same value for Probe and Call. */
  subUserId?: string;
  /** Key-value parameters matching the tool's parameter schema */
  parameters: Record<string, unknown>;
  /** The search_id from the discover call that returned this tool */
  searchId?: string;
  /** Session identifier for tracking */
  sessionId?: string;
  /** Model that selected and parameterized this capability call. */
  model?: string;
  /** Caller-generated key for reconciling this exact Call after an uncertain response. */
  idempotencyKey?: string;
  /** Auto-delivery inline limit in UTF-8 bytes (-1 for unlimited, server default 20480). Explicit full takes precedence. */
  maxResponseSize?: number;
  /** Server-side result projection. Omit for compatibility auto-delivery; explicit full forces complete inline data. */
  respondWith?: 'full' | 'summary' | `fields:${string}`;
  /** Optional server-side zero-credit admission guard. Omitted by default. */
  requireZeroQuote?: boolean;
  /** Per-request timeout override in milliseconds (default 120s) */
  timeoutMs?: number;
  /**
   * Strict mode never resubmits a paid call. The deprecated legacy mode may
   * replay once without an optional field rejected by an older service.
   * @default 'strict'
   */
  compatibilityMode?: 'strict' | 'legacyOptionalFields';
}

/** Options for {@link Qveris.probe}. */
export interface ProbeOptions {
  /** End-user identity for provider OAuth readiness checks. */
  subUserId?: string;
  /** Candidate parameters to validate without executing the capability. */
  parameters?: Record<string, unknown>;
  /** Checks to run. Defaults to schema. */
  checks?: ProbeCheck[];
  /** Probe budget. Every current value avoids capability execution. */
  liveBudget?: ProbeLiveBudget;
  /** Per-request timeout override in milliseconds. */
  timeoutMs?: number;
}

/**
 * QVeris API client.
 *
 * @example
 * ```typescript
 * import { Qveris } from '@qverisai/sdk';
 *
 * const qveris = new Qveris({ apiKey: process.env.QVERIS_API_KEY! });
 *
 * const found = await qveris.discover('stock price market data API', { limit: 5 });
 * const parameters = { symbol: 'AAPL' };
 * const matchesType = (type: string, value: unknown) => {
 *   if (type === 'string') return typeof value === 'string';
 *   if (type === 'integer') return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
 *   if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
 *   if (type === 'boolean') return typeof value === 'boolean';
 *   if (type === 'array') return Array.isArray(value);
 *   if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
 *   return false;
 * };
 * const tool = found.results.find((candidate) => {
 *   if (!Array.isArray(candidate.params) || !candidate.params.every((parameter) =>
 *     parameter !== null && typeof parameter === 'object' && !Array.isArray(parameter) &&
 *     typeof parameter.name === 'string' && typeof parameter.type === 'string' &&
 *     typeof parameter.required === 'boolean')) return false;
 *   const definitions = new Map(candidate.params.map((parameter) => [parameter.name, parameter]));
 *   if (definitions.size !== candidate.params.length) return false;
 *   return Object.entries(parameters).every(([name, value]) => {
 *     const parameter = definitions.get(name);
 *     return Boolean(parameter && matchesType(parameter.type, value) &&
 *       (!parameter.enum || parameter.enum.some((allowed) => Object.is(allowed, value))));
 *   }) && candidate.params.every((parameter) =>
 *       !parameter.required || Object.prototype.hasOwnProperty.call(parameters, parameter.name));
 * });
 * if (!tool) throw new Error('Inspect promising candidates to obtain a compatible contract.');
 *
 * const outcome = await qveris.call(tool.tool_id, {
 *   searchId: found.search_id,
 *   parameters,
 * });
 * ```
 */
export class Qveris {
  private readonly credentialProvider?: CredentialProvider;
  private readonly accessMode: ClientAccessMode;
  private readonly baseUrl: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly credentialAudience?: string;
  private readonly credentialScopes: readonly string[];
  private rateLimitRetries = 0;

  constructor(config: QverisClientOptions) {
    this.accessMode = resolveAccessMode(
      config.publicReadOnly,
      config.apiKey !== undefined || config.credentialProvider !== undefined,
    );
    if (config.apiKey !== undefined && config.credentialProvider !== undefined) {
      throw new Error('Configure either apiKey or credentialProvider, not both.');
    }
    if (this.accessMode === 'public-read-only') {
      this.credentialProvider = undefined;
    } else if (config.credentialProvider !== undefined) {
      if (typeof config.credentialProvider?.getCredential !== 'function') {
        throw new Error('QVeris credentialProvider must implement getCredential().');
      }
      this.credentialProvider = config.credentialProvider;
    } else if (typeof config.apiKey === 'string' && config.apiKey.trim()) {
      this.credentialProvider = new ApiKeyCredentialProvider(config.apiKey);
    } else {
      throw new Error('QVeris API key is required.\n' + 'Create one at https://qveris.ai/account?page=api-keys');
    }
    this.baseUrl = resolveBaseUrl(config.baseUrl);
    this.defaultTimeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = resolveMaxRetries(config.maxRetries);
    this.credentialAudience = config.credentialAudience;
    this.credentialScopes = Object.freeze([...(config.credentialScopes ?? [])]);
  }

  /** Explicit, credential-free Discover/Inspect; never creates an account. */
  static publicReadOnly(options: PublicDiscoveryClientOptions = {}): PublicDiscoveryClient {
    const client = new Qveris({ ...options, publicReadOnly: true });
    return Object.freeze({
      discover: async (query: string, options?: PublicDiscoverOptions) =>
        (await client.discover(query, options)) as PublicSearchResponse,
      inspect: async (toolIds: string | string[], options?: PublicInspectOptions) =>
        (await client.inspect(toolIds, options)) as PublicSearchResponse,
    });
  }

  /**
   * How many times the client has backed off on a rate-limited (429) /
   * transient (503) response so far. Rate-limit backoff is retried pressure,
   * not failure — observe this rather than counting the retried responses.
   */
  get rateLimitRetryCount(): number {
    return this.rateLimitRetries;
  }

  /** Sleep for `ms` (a seam so tests can stub out the wait). */
  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Create a client from the QVERIS_API_KEY environment variable.
   * An explicit baseUrl override takes priority over QVERIS_BASE_URL.
   */
  static fromEnv(overrides?: Omit<QverisClientOptions, 'apiKey' | 'credentialProvider' | 'publicReadOnly'>): Qveris {
    const apiKey = process.env.QVERIS_API_KEY;
    if (!apiKey) {
      throw new Error(
        'QVERIS_API_KEY environment variable is required.\n' + 'Create one at https://qveris.ai/account?page=api-keys',
      );
    }
    return new Qveris({ apiKey, ...overrides });
  }

  /**
   * Discover capabilities from a natural-language query. Free.
   */
  async discover(query: string, options: DiscoverOptions = {}): Promise<SearchResponse> {
    const body: Record<string, unknown> = {
      query,
      ...(options.limit !== undefined && { limit: options.limit }),
      ...(options.sessionId !== undefined && { session_id: options.sessionId }),
      ...(options.view !== undefined && { view: options.view }),
      ...(options.lang !== undefined && { lang: options.lang }),
    };
    if (this.accessMode === 'public-read-only') {
      return this.request<SearchResponse>(
        'discover',
        'POST',
        '/search',
        validatePublicBody(body, 'discover'),
        options.timeoutMs,
      );
    }
    try {
      return await this.request<SearchResponse>('discover', 'POST', '/search', body, options.timeoutMs);
    } catch (error) {
      const unsupported = unsupportedOptionalFields(error, new Set(['view', 'lang']));
      if (unsupported.length === 0) throw error;
      for (const field of unsupported) delete body[field];
      return this.request<SearchResponse>('discover', 'POST', '/search', body, options.timeoutMs);
    }
  }

  /**
   * Inspect capabilities by id to get current parameter schemas. Free.
   * An empty id list resolves locally without a network request.
   */
  async inspect(toolIds: string | string[], options: InspectOptions = {}): Promise<SearchResponse> {
    const ids = typeof toolIds === 'string' ? [toolIds] : toolIds;
    if (this.accessMode !== 'public-read-only' && isPublicDiscoveryContext(options.searchId)) {
      throw new Error(
        'Public context cannot authorize authenticated actions. Inspect the selected IDs without it and obtain a fresh quote before Call.',
      );
    }
    if (this.accessMode === 'public-read-only') {
      return this.request<SearchResponse>(
        'inspect',
        'POST',
        '/tools/by-ids',
        validatePublicBody(
          {
            tool_ids: ids,
            ...(options.searchId !== undefined && { search_id: options.searchId }),
            ...(options.sessionId !== undefined && { session_id: options.sessionId }),
            ...(options.view !== undefined && { view: options.view }),
          },
          'inspect',
        ),
        options.timeoutMs,
      );
    }
    if (ids.length === 0) {
      return { search_id: options.searchId ?? '', total: 0, results: [] };
    }
    return this.request<SearchResponse>(
      'inspect',
      'POST',
      '/tools/by-ids',
      {
        tool_ids: ids,
        ...(options.searchId !== undefined && { search_id: options.searchId }),
        ...(options.sessionId !== undefined && { session_id: options.sessionId }),
      },
      options.timeoutMs,
    );
  }

  /**
   * Validate candidate parameters and request a zero-cost quote without
   * executing the capability.
   */
  async probe(toolId: string, options: ProbeOptions = {}): Promise<ProbeResponse> {
    return this.request<ProbeResponse>(
      'probe',
      'POST',
      `/tools/probe?tool_id=${encodeURIComponent(toolId)}`,
      {
        parameters: options.parameters ?? {},
        checks: options.checks ?? ['schema'],
        live_budget: options.liveBudget ?? 'none',
        ...(options.subUserId !== undefined && { sub_user_id: options.subUserId }),
      },
      options.timeoutMs,
    );
  }

  /**
   * Call a capability. The response may include pre-settlement billing;
   * final charges are reflected in usage() and ledger().
   */
  async call(toolId: string, options: CallOptions): Promise<ExecuteResponse> {
    if ('maxCredits' in options || 'max_credits' in options) {
      throw new TypeError(
        'Call does not support a server-enforced maxCredits or max_credits limit. Use an applicable server-enforced capability budget or a supported zero-quote guard.',
      );
    }
    if ('require_zero_quote' in options) {
      throw new TypeError('Call does not accept require_zero_quote. Use the boolean requireZeroQuote option.');
    }
    if (options.requireZeroQuote !== undefined && typeof options.requireZeroQuote !== 'boolean') {
      throw new TypeError('requireZeroQuote must be a boolean.');
    }
    if (isPublicDiscoveryContext(options.searchId))
      throw new Error('Public context cannot authorize Call. Refresh authenticated Inspect, inputs and quote first.');
    const endpoint = `/tools/execute?tool_id=${encodeURIComponent(toolId)}`;
    const body: Record<string, unknown> = {
      parameters: options.parameters,
      ...(options.subUserId !== undefined && { sub_user_id: options.subUserId }),
      search_id: options.searchId ?? null,
      ...(options.sessionId !== undefined && { session_id: options.sessionId }),
      ...(options.model !== undefined && { model: options.model }),
      ...(options.maxResponseSize !== undefined && {
        max_response_size: options.maxResponseSize,
      }),
      ...(options.respondWith !== undefined && { respond_with: options.respondWith }),
      ...(options.requireZeroQuote !== undefined && { require_zero_quote: options.requireZeroQuote }),
    };
    const timeoutMs = options.timeoutMs ?? EXECUTE_TIMEOUT_MS;
    const compatibilityMode = options.compatibilityMode ?? 'strict';
    if (options.idempotencyKey !== undefined && !options.idempotencyKey.trim()) {
      throw new Error('idempotencyKey must not be empty');
    }
    if (options.idempotencyKey !== undefined && compatibilityMode !== 'strict') {
      throw new Error('idempotencyKey requires strict compatibility mode to prevent resubmission');
    }
    if (options.requireZeroQuote === true && compatibilityMode !== 'strict') {
      throw new Error('requireZeroQuote requires strict compatibility mode to prevent resubmission');
    }
    const validateResponse = (result: ExecuteResponse): ExecuteResponse => {
      const executionId =
        typeof result?.execution_id === 'string' && result.execution_id.trim() ? result.execution_id : null;
      if (typeof result?.success === 'boolean' && executionId) {
        if (result.success === false) {
          return {
            ...result,
            next_action: {
              action: 'reconcile_settlement',
              automatic: false,
              requires_user: false,
              missing_fields: [],
              reason: 'call_failed_after_submission',
            },
          };
        }
        return result;
      }
      throw new QverisApiError({
        status: 200,
        message: 'Call response did not match the expected contract',
        ...(executionId && { details: { execution_id: executionId } }),
        observability: {
          source: 'qveris_api',
          operation: 'call',
          method: 'POST',
          endpoint,
          url: `${this.baseUrl}${endpoint}`,
          timeout_ms: timeoutMs,
          http_status: 200,
          error_type: 'invalid_response',
        },
      });
    };
    try {
      return validateResponse(
        await this.request<ExecuteResponse>(
          'call',
          'POST',
          endpoint,
          body,
          timeoutMs,
          undefined,
          options.idempotencyKey === undefined ? undefined : { 'Idempotency-Key': options.idempotencyKey },
        ),
      );
    } catch (error) {
      if (compatibilityMode !== 'legacyOptionalFields') throw error;
      const unsupported = unsupportedOptionalFields(error, new Set(['respond_with']));
      if (unsupported.length === 0) throw error;
      globalThis.console?.warn('QVeris legacyOptionalFields compatibility may resubmit a paid call and is deprecated.');
      delete body.respond_with;
      return validateResponse(await this.request<ExecuteResponse>('call', 'POST', endpoint, body, timeoutMs));
    }
  }

  /** Read-only lookup for the original Call identified by its idempotency key. */
  async reconcileCall(
    idempotencyKey: string,
    options: { timeoutMs?: number } = {},
  ): Promise<ToolExecutionReconciliationData> {
    if (!idempotencyKey.trim()) throw new Error('idempotencyKey must not be empty');
    return this.request<ToolExecutionReconciliationData>(
      'call_reconciliation',
      'GET',
      '/tools/executions/by-idempotency-key',
      undefined,
      options.timeoutMs,
      { key: idempotencyKey },
      undefined,
      ['key'],
    );
  }

  /** Inspect a published CAP contract. This operation does not execute it. */
  async capabilityDetail(
    capabilityId: string,
    options: { runId?: string; providerId?: string; timeoutMs?: number } = {},
  ): Promise<CapabilityDetailResponse> {
    if (!capabilityId.trim()) throw new TypeError('capabilityId must be non-empty.');
    return this.request<CapabilityDetailResponse>(
      'capability_detail',
      'GET',
      `/capabilities/${encodeURIComponent(capabilityId)}`,
      undefined,
      options.timeoutMs,
      {
        run_id: options.runId,
        provider_id: options.providerId,
      },
    );
  }

  /** Execute a published CAP Query once. A budget is a ceiling, not a reserved quote. */
  async capabilityQuery(
    request: CapabilityQueryRequest,
    options: { timeoutMs?: number } = {},
  ): Promise<CapabilityQueryResponse> {
    if (![request.capability_id, request.query].some((value) => typeof value === 'string' && value.trim())) {
      throw new TypeError('capability_id or query is required.');
    }
    for (const selector of [request.capability_id, request.query]) {
      if (selector !== undefined && (typeof selector !== 'string' || !selector.trim())) {
        throw new TypeError('Each supplied CAP selector must be a non-empty string.');
      }
    }
    if (request.max_credits !== undefined && (!Number.isFinite(request.max_credits) || request.max_credits <= 0)) {
      throw new TypeError('max_credits must be finite and positive.');
    }
    const result = await this.request<CapabilityQueryResponse>(
      'capability_query',
      'POST',
      '/capabilities/query',
      request,
      options.timeoutMs ?? EXECUTE_TIMEOUT_MS,
    );
    if (
      !result ||
      typeof result.success !== 'boolean' ||
      typeof result.execution_id !== 'string' ||
      !result.execution_id.trim()
    ) {
      throw new QverisApiError({
        status: 200,
        message: 'Invalid CAP Query response contract',
        ...(typeof result?.execution_id === 'string' && result.execution_id.trim()
          ? { details: { execution_id: result.execution_id } }
          : {}),
        observability: {
          source: 'qveris_api',
          operation: 'capability_query',
          method: 'POST',
          endpoint: '/capabilities/query',
          url: `${this.baseUrl}/capabilities/query`,
          timeout_ms: options.timeoutMs ?? EXECUTE_TIMEOUT_MS,
          http_status: 200,
          error_type: 'invalid_response',
        },
      });
    }
    return result;
  }

  /** Get current credit balance and bucket details. */
  async credits(): Promise<CreditsResponse> {
    return this.request<CreditsResponse>('credits', 'GET', '/auth/credits');
  }

  /** Query request-level usage audit history. */
  async usage(filters: UsageHistoryRequest = {}): Promise<UsageEventsResponse> {
    return this.request<UsageEventsResponse>(
      'usage_history',
      'GET',
      '/auth/usage/history/v2',
      undefined,
      undefined,
      filters as Record<string, unknown>,
    );
  }

  /** Query final credits ledger entries. */
  async ledger(filters: CreditsLedgerRequest = {}): Promise<CreditsLedgerResponse> {
    return this.request<CreditsLedgerResponse>(
      'credits_ledger',
      'GET',
      '/auth/credits/ledger',
      undefined,
      undefined,
      filters as Record<string, unknown>,
    );
  }

  /**
   * Makes an authenticated HTTP request and unwraps success envelopes.
   */
  private async request<T>(
    operation: ApiOperation,
    method: 'GET' | 'POST',
    endpoint: string,
    body?: unknown,
    timeoutMs?: number,
    query?: Record<string, unknown>,
    headers?: Record<string, string>,
    sensitiveQueryKeys: readonly string[] = [],
  ): Promise<T> {
    assertOperationAccess(this.accessMode, operation);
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
    const retryLimit = operation === 'call' || operation === 'capability_query' ? 0 : this.maxRetries;
    for (let attempt = 0; ; attempt++) {
      // Credential acquisition is not part of the API request timeout. Resolve
      // it for every attempt so a retry can refresh a short-lived token, and
      // let provider failures retain their authentication-specific error.
      const credential =
        this.accessMode === 'public-read-only'
          ? undefined
          : await resolveCredential(this.credentialProvider!, {
              resource: this.baseUrl,
              ...(this.credentialAudience !== undefined && { audience: this.credentialAudience }),
              scopes: this.credentialScopes,
              operation,
              purpose:
                operation === 'call' || operation === 'capability_query'
                  ? 'paid_execution'
                  : operation === 'usage_history'
                    ? 'usage_audit'
                    : operation === 'credits_ledger'
                      ? 'ledger_audit'
                      : 'data_read',
              ...(body &&
              typeof body === 'object' &&
              !Array.isArray(body) &&
              typeof (body as Record<string, unknown>).session_id === 'string'
                ? { sessionId: (body as Record<string, unknown>).session_id as string }
                : {}),
            });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), resolvedTimeoutMs);
      // eslint-disable-next-line no-useless-assignment -- TS definite-assignment needs the init across try/finally
      let retryDelayMs: number | null = null;
      try {
        const response = await fetch(url.toString(), {
          method,
          headers: {
            ...(this.accessMode === 'public-read-only'
              ? { 'X-Qveris-Access-Mode': 'public-readonly' }
              : { Authorization: `Bearer ${credential}` }),
            'Content-Type': 'application/json',
            ...headers,
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          redirect: 'error',
          ...(this.accessMode === 'public-read-only' ? ({ credentials: 'omit', cache: 'no-store' } as const) : {}),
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

          if (status === 402) {
            const pricingHost = this.baseUrl.includes('qveris.cn') ? 'https://qveris.cn' : 'https://qveris.ai';
            errorMessage = `Insufficient credits. ${errorMessage}. Purchase credits at ${pricingHost}/pricing`;
          }

          throw new QverisApiError({
            status,
            message: errorMessage,
            ...(errorDetails !== undefined && { details: errorDetails }),
            observability: withErrorContext(requestContext, 'http_error', status, extractRequestId(response)),
          });
        } else {
          let payload: unknown;
          try {
            payload = await response.json();
          } catch {
            throw new QverisApiError({
              status: response.status,
              message: 'Invalid or empty JSON response from API',
              observability: withErrorContext(
                requestContext,
                'invalid_json',
                response.status,
                extractRequestId(response),
              ),
            });
          }

          const result = normalizeCreditBalanceResponse(
            this.unwrapEnvelope<T>(payload, requestContext, response.status, extractRequestId(response)),
          );
          if (this.accessMode === 'public-read-only' && !isPublicResponse(result)) {
            throw new QverisApiError({
              status: response.status,
              message: 'Endpoint did not return the public-readonly-v1 discovery contract',
              observability: withErrorContext(
                requestContext,
                'invalid_response',
                response.status,
                extractRequestId(response),
              ),
            });
          }
          return result;
        }
      } catch (err: unknown) {
        if (err instanceof QverisApiError) {
          throw err;
        }
        if (err instanceof Error && err.name === 'AbortError') {
          throw new QverisApiError({
            status: 408,
            message: 'Request timed out. Check connectivity or increase timeout.',
            observability: withErrorContext(requestContext, 'timeout', 0),
            ...(errorCause(err) && { cause: errorCause(err) }),
          });
        }
        throw new QverisApiError({
          status: 0,
          message: err instanceof Error && err.message ? err.message : 'Network request failed',
          observability: withErrorContext(requestContext, 'network_error', 0),
          ...(errorCause(err) && { cause: errorCause(err) }),
        });
      } finally {
        clearTimeout(timeout);
      }

      // Only reached on the retry path (success returns, errors throw above).
      await this.sleep(retryDelayMs ?? 0);
    }
  }

  /**
   * Unwrap `{status: "success", data: ...}` envelopes; raw payloads pass
   * through. A failure envelope throws before any result parsing, matching
   * the Python SDK behavior.
   */
  private unwrapEnvelope<T>(
    payload: unknown,
    context: ApiObservability,
    transportStatus: number,
    requestId?: string,
  ): T {
    if (
      payload !== null &&
      typeof payload === 'object' &&
      'status' in payload &&
      'data' in payload &&
      typeof (payload as { status: unknown }).status === 'string'
    ) {
      const envelope = payload as ApiEnvelope<T>;
      if (envelope.status !== 'success') {
        const status = envelope.status_code ?? transportStatus;
        throw new QverisApiError({
          status,
          message: envelope.message ?? `API returned status "${envelope.status}"`,
          details: payload,
          observability: withErrorContext(
            context,
            status >= 200 && status < 300 ? 'invalid_response' : 'http_error',
            status,
            requestId,
          ),
        });
      }
      return envelope.data;
    }
    return payload as T;
  }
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

function errorCause(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause = error.cause;
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string' && cause) return cause;
  return undefined;
}

export type { ApiError };
