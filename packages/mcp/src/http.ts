/**
 * Streamable HTTP transport for the Qveris MCP server.
 *
 * Adds a remote transport mode (MCP Streamable HTTP) alongside the default
 * stdio transport, so the same server can run locally over stdio or be deployed
 * behind HTTP for Claude Desktop Custom Connectors and other remote MCP clients.
 *
 * The transport is stateful: each client session gets its own
 * {@link StreamableHTTPServerTransport} (and its own Qveris {@link Server}),
 * keyed by the `Mcp-Session-Id` header the SDK assigns on `initialize`.
 *
 * Embedders may require a bearer per session and receive it only in the
 * asynchronous server factory. The transport binds an irreversible credential
 * fingerprint to the MCP session so later requests cannot switch identities.
 * Validation and client construction remain the embedding service's policy.
 *
 * @module @qverisai/mcp/http
 */

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { waitForOperations } from './operation-lifecycle.js';

import {
  isInitializeRequest,
  isJSONRPCResultResponse,
  isJSONRPCErrorResponse,
} from '@modelcontextprotocol/sdk/types.js';

import {
  buildCatalog,
  buildServerCard,
  CATALOG_PATH,
  SERVER_CARD_MEDIA_TYPE,
  type ServerCardInfo,
} from './server-card.js';

/** Transport selection plus the HTTP-mode settings. */
export interface TransportConfig {
  mode: 'stdio' | 'http';
  host: string;
  port: number;
  /** Request path the MCP endpoint is served on (default `/mcp`). */
  path: string;
  /** Extra `Host` header values accepted when DNS-rebinding protection is on. */
  allowedHosts: string[];
  /** Extra `Origin` header values accepted when DNS-rebinding protection is on. */
  allowedOrigins: string[];
  /** Reject requests whose Host/Origin isn't allow-listed (default on). */
  enableDnsRebindingProtection: boolean;
  /** Return JSON responses instead of an SSE stream (default off). */
  enableJsonResponse: boolean;
  /** Shared bearer token required on the MCP endpoint; unset = no inbound auth. */
  authToken?: string;
  /** Require a caller bearer and bind it to each new MCP session. Embedders set this directly. */
  requireSessionBearer?: boolean;
  /** Allow a non-loopback bind without a token (auth delegated externally). */
  allowUnauthenticated: boolean;
  /** Max accepted request body size in bytes (413 beyond it). */
  maxBodyBytes: number;
  /** Idle session TTL in ms; stale sessions are closed and evicted. */
  sessionTimeoutMs: number;
  /** Public origin (e.g. behind a TLS proxy) used in discovery documents. */
  publicUrl?: string;
}

/** Credential context supplied only while constructing a new MCP session. */
export interface HttpSessionAuth {
  /** Present only when requireSessionBearer is enabled. Never logged or persisted by the transport. */
  bearerToken?: string;
}

/** Presentation preference only; never conveys credentials or permissions. */
export interface HttpSessionPreferences {
  discoveryView?: 'operations-v1';
}

function readSessionPreferences(req: IncomingMessage): HttpSessionPreferences {
  const values: string[] = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() === 'x-qveris-discovery-view') values.push(req.rawHeaders[i + 1]);
  }
  return values.length === 1 && values[0] === 'operations-v1' ? { discoveryView: 'operations-v1' } : {};
}

/** The embedding service rejected the credential supplied for a new session. */
export class SessionAuthenticationError extends Error {
  override readonly name = 'SessionAuthenticationError';
}

/** The embedding service could not validate a supplied credential safely. */
export class SessionAuthenticationUnavailableError extends Error {
  override readonly name = 'SessionAuthenticationUnavailableError';
}

/** The embedding service rate-limited creation of a new authenticated session. */
export class SessionRateLimitError extends Error {
  override readonly name = 'SessionRateLimitError';
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds = 60) {
    super(message);
    this.retryAfterSeconds =
      Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.min(86_400, Math.ceil(retryAfterSeconds)) : 60;
  }
}

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PATH = '/mcp';
const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB
const DEFAULT_SESSION_TIMEOUT_MS = 5 * 60 * 1000; // 5 min
const SWEEP_INTERVAL_MS = 60 * 1000; // idle-session sweep cadence
const MAX_PORT = 65535;

class BodyTooLargeError extends Error {}
class JsonParseError extends Error {}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readFlag(argv: string[], name: string): string | undefined {
  // Supports `--name value` and `--name=value`.
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === name) {
      const next = argv[i + 1];
      return next && !next.startsWith('--') ? next : '';
    }
    if (arg.startsWith(`${name}=`)) {
      return arg.slice(name.length + 1);
    }
  }
  return undefined;
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.some((arg) => arg === name || arg.startsWith(`${name}=`));
}

// Matches the whole IPv4 loopback range 127.0.0.0/8 (and only that) — a precise
// address check, not a `startsWith('127.')` prefix that would also accept a
// hostname like `127.example.com`.
const IPV4_LOOPBACK = /^127(?:\.(?:0|[1-9]\d?|1\d\d|2[0-4]\d|25[0-5])){3}$/;

function isLoopbackHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, ''); // strip IPv6 brackets
  return h === 'localhost' || h === '::1' || IPV4_LOOPBACK.test(h);
}

/**
 * Resolve the transport configuration from environment and CLI flags.
 *
 * HTTP mode is selected when `--http` is passed, `QVERIS_MCP_TRANSPORT=http`,
 * or an HTTP port/host is explicitly set; otherwise the transport stays stdio
 * so existing local configs are unaffected.
 */
export function resolveTransportConfig(env: NodeJS.ProcessEnv, argv: string[] = []): TransportConfig {
  const portFlag = readFlag(argv, '--port');
  const hostFlag = readFlag(argv, '--host');
  const pathFlag = readFlag(argv, '--path');

  const envPort = env.QVERIS_MCP_HTTP_PORT;
  const envHost = env.QVERIS_MCP_HTTP_HOST;
  const envTransport = env.QVERIS_MCP_TRANSPORT?.trim().toLowerCase();

  const httpRequested =
    hasFlag(argv, '--http') ||
    envTransport === 'http' ||
    portFlag !== undefined ||
    envPort !== undefined ||
    hostFlag !== undefined ||
    envHost !== undefined;

  const mode: TransportConfig['mode'] = envTransport === 'stdio' ? 'stdio' : httpRequested ? 'http' : 'stdio';

  const rawPort = portFlag || envPort;
  const parsedPort = Number(rawPort);
  const port =
    rawPort !== undefined &&
    rawPort.trim() !== '' && // e.g. a bare `--port` -> '' -> Number('') === 0; fall back instead
    Number.isInteger(parsedPort) &&
    parsedPort >= 0 &&
    parsedPort <= MAX_PORT
      ? parsedPort
      : DEFAULT_PORT;

  return {
    mode,
    host: hostFlag || envHost || DEFAULT_HOST,
    port,
    path: pathFlag || env.QVERIS_MCP_HTTP_PATH || DEFAULT_PATH,
    allowedHosts: parseList(env.QVERIS_MCP_ALLOWED_HOSTS),
    allowedOrigins: parseList(env.QVERIS_MCP_ALLOWED_ORIGINS),
    enableDnsRebindingProtection: parseBool(env.QVERIS_MCP_DNS_REBINDING_PROTECTION, true),
    enableJsonResponse: parseBool(env.QVERIS_MCP_HTTP_JSON, false),
    authToken: env.QVERIS_MCP_HTTP_AUTH_TOKEN?.trim() || undefined,
    requireSessionBearer: false,
    allowUnauthenticated: parseBool(env.QVERIS_MCP_HTTP_ALLOW_UNAUTHENTICATED, false),
    maxBodyBytes: parsePositiveInt(env.QVERIS_MCP_MAX_BODY_BYTES, DEFAULT_MAX_BODY_BYTES),
    sessionTimeoutMs: parsePositiveInt(env.QVERIS_MCP_SESSION_TIMEOUT_MS, DEFAULT_SESSION_TIMEOUT_MS),
    publicUrl: env.QVERIS_MCP_PUBLIC_URL?.trim().replace(/\/+$/, '') || undefined,
  };
}

/** Absolute origin for discovery URLs: the configured public origin, or derived
 *  from the request (honoring an `X-Forwarded-Proto` from a TLS-terminating proxy). */
function requestOrigin(req: IncomingMessage, publicUrl: string | undefined): string {
  if (publicUrl) return publicUrl;
  const forwarded = req.headers['x-forwarded-proto'];
  const proto = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : undefined) || 'http';
  const host = req.headers.host ?? 'localhost';
  return `${proto}://${host}`;
}

/** Read and JSON-parse a request body with a hard size cap. */
async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > maxBytes) {
      throw new BodyTooLargeError(`Request body exceeds ${maxBytes} bytes`);
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return undefined;
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim().length === 0) return undefined;
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new JsonParseError(err instanceof Error ? err.message : 'Invalid JSON');
  }
}

function writeJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(payload);
}

function jsonRpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0' as const, error: { code, message }, id: id ?? null };
}

/** Constant-time bearer check against the configured token. */
function bearerMatches(authHeader: string | undefined, token: string): boolean {
  const provided = readBearerToken(authHeader);
  if (!provided) return false;
  // Compare fixed-length SHA-256 digests so the comparison is constant-time
  // *and* doesn't leak the expected token's length via an early length check.
  const providedHash = createHash('sha256').update(provided).digest();
  const expectedHash = createHash('sha256').update(token).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

function readBearerToken(authHeader: string | undefined): string | undefined {
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();
  return token || undefined;
}

function credentialFingerprint(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

function credentialMatches(fingerprint: Buffer | undefined, token: string | undefined): boolean {
  if (!fingerprint || !token) return false;
  return timingSafeEqual(fingerprint, credentialFingerprint(token));
}

/** Handle to a running HTTP server. */
export interface RunningHttpServer {
  httpServer: HttpServer;
  /** The port actually bound (useful when config.port is 0). */
  port: number;
  /** Stop admission, finish accepted requests/operations, then close sessions.
   * The embedder owns the shutdown deadline; this never force-cancels a Call. */
  close: () => Promise<void>;
}

/**
 * Start the Streamable HTTP server.
 *
 * @param config - Resolved HTTP transport settings.
 * @param makeServer - Factory that builds a fresh Qveris {@link Server} for a
 *   new client session. Called once per `initialize`.
 * @param cardInfo - Metadata for the discovery documents (Server Card + Catalog).
 *   When omitted those endpoints are not served.
 * @param logger - Where to write startup/lifecycle lines (defaults to stderr,
 *   keeping stdout clean).
 * @throws if binding a non-loopback host without an auth token and without an
 *   explicit opt-out (fail-closed).
 */
export async function startHttpServer(
  config: TransportConfig,
  makeServer: (
    sessionId: string,
    auth: HttpSessionAuth,
    preferences?: HttpSessionPreferences,
  ) => Server | Promise<Server>,
  cardInfo?: ServerCardInfo,
  logger: (message: string) => void = (message) => process.stderr.write(message),
): Promise<RunningHttpServer> {
  const nonLoopback = !isLoopbackHost(config.host);
  if (config.requireSessionBearer && config.authToken) {
    throw new Error('Shared authToken cannot be combined with per-session bearer authentication.');
  }
  if (config.requireSessionBearer && config.allowUnauthenticated) {
    throw new Error('allowUnauthenticated cannot be enabled with per-session bearer authentication.');
  }
  if (nonLoopback && !config.requireSessionBearer && !config.authToken && !config.allowUnauthenticated) {
    throw new Error(
      `Refusing to start: HTTP transport is binding a non-loopback host (${config.host}) with no authentication. ` +
        `Set QVERIS_MCP_HTTP_AUTH_TOKEN to require a bearer token, or set ` +
        `QVERIS_MCP_HTTP_ALLOW_UNAUTHENTICATED=true if an external layer (proxy/gateway) authenticates requests.`,
    );
  }
  if (nonLoopback && !config.requireSessionBearer && !config.authToken) {
    logger(
      '[qveris] WARNING: HTTP transport exposed on a non-loopback host without an auth token. ' +
        'Ensure an external auth layer protects the endpoint.\n',
    );
  }
  // The reserved public paths are matched before the transport path; a custom
  // QVERIS_MCP_HTTP_PATH set to one of them would shadow the MCP endpoint, so
  // fail fast rather than start a silently-broken server (consistent with the
  // fail-closed auth check above). The card path (config.path + '/server-card')
  // can't equal config.path, so it isn't a collision candidate.
  const reservedPaths = cardInfo ? ['/health', CATALOG_PATH] : ['/health'];
  if (reservedPaths.includes(config.path)) {
    throw new Error(
      `Refusing to start: QVERIS_MCP_HTTP_PATH="${config.path}" collides with a reserved ` +
        `endpoint (${reservedPaths.join(', ')}) and would shadow the MCP transport; choose a different path.`,
    );
  }

  const transports = new Map<string, StreamableHTTPServerTransport>();
  const sessionCredentialFingerprints = new Map<string, Buffer>();
  const lastSeen = new Map<string, number>();
  const inflight = new Map<string, number>(); // requests currently being handled per session
  let boundPort = config.port;
  let draining = false;
  const servers = new Set<Server>();
  const requests = new Set<Promise<void>>();

  // In-flight guards keep the idle sweep from evicting a session that has an
  // active request or a live (long-lived) SSE stream. A session is only
  // eligible for idle eviction once it has zero in-flight requests.
  const retain = (sessionId: string): void => {
    inflight.set(sessionId, (inflight.get(sessionId) ?? 0) + 1);
  };
  const release = (sessionId: string): void => {
    const remaining = (inflight.get(sessionId) ?? 0) - 1;
    if (remaining > 0) inflight.set(sessionId, remaining);
    else inflight.delete(sessionId);
  };

  // The SDK matches the Host header (which includes the port) against
  // allowedHosts. Build the effective list once the real port is known so DNS
  // rebinding protection works even when config.port is 0 (ephemeral).
  const effectiveAllowedHosts = (): string[] => {
    const base = [`${config.host}:${boundPort}`, `localhost:${boundPort}`, `127.0.0.1:${boundPort}`];
    return [...new Set([...base, ...config.allowedHosts])];
  };

  const evict = (sessionId: string): void => {
    lastSeen.delete(sessionId);
    inflight.delete(sessionId);
    sessionCredentialFingerprints.delete(sessionId);
    if (transports.get(sessionId)) transports.delete(sessionId);
  };

  const createTransport = async (
    auth: HttpSessionAuth,
    preferences: HttpSessionPreferences,
  ): Promise<StreamableHTTPServerTransport> => {
    const fingerprint = auth.bearerToken ? credentialFingerprint(auth.bearerToken) : undefined;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: config.enableJsonResponse,
      enableDnsRebindingProtection: config.enableDnsRebindingProtection,
      allowedHosts: effectiveAllowedHosts(),
      allowedOrigins: config.allowedOrigins,
      onsessioninitialized: (sessionId) => {
        transports.set(sessionId, transport);
        if (fingerprint) sessionCredentialFingerprints.set(sessionId, fingerprint);
        lastSeen.set(sessionId, Date.now());
        logger(`[qveris] MCP session initialized: ${sessionId}\n`);
      },
    });
    let server: Server | undefined;
    transport.onclose = () => {
      const closingServer = server;
      if (closingServer) void waitForOperations(closingServer).then(() => servers.delete(closingServer));
      const sessionId = transport.sessionId;
      if (sessionId && transports.get(sessionId) === transport) {
        evict(sessionId);
        logger(`[qveris] MCP session closed: ${sessionId}\n`);
      }
    };
    try {
      server = await makeServer(randomUUID(), auth, preferences);
      servers.add(server);
      await server.connect(transport);
      return transport;
    } catch (error) {
      await transport.close().catch(() => undefined);
      if (server) await server.close().catch(() => undefined);
      throw error;
    }
  };

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (draining && (url.pathname !== config.path || req.method !== 'POST')) {
        req.resume();
        writeJson(res, 503, jsonRpcError(null, -32002, 'Server is draining'), { Connection: 'close' });
        return;
      }

      // Lightweight, unauthenticated health check for load balancers.
      if (req.method === 'GET' && url.pathname === '/health') {
        writeJson(res, 200, { status: 'ok', transport: 'streamable-http' });
        return;
      }

      // Public, unauthenticated discovery documents (Server Card + Catalog).
      // Like robots.txt / OAuth metadata, these are meant to be crawled without
      // credentials, so they are handled before the auth check.
      const cardPath = `${config.path}/server-card`;
      if (cardInfo && (url.pathname === cardPath || url.pathname === CATALOG_PATH)) {
        const cors = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Accept',
        };
        if (req.method === 'OPTIONS') {
          req.resume();
          res.writeHead(204, { ...cors, 'Access-Control-Max-Age': '86400' });
          res.end();
          return;
        }
        if (req.method === 'GET') {
          const origin = requestOrigin(req, config.publicUrl);
          // With a configured public origin the response is host-independent and
          // freely cacheable. When the origin is derived from the request Host,
          // don't let a shared cache serve it cross-host (cache-poisoning): mark
          // it no-store and Vary on the headers it depends on.
          const cache: Record<string, string> = config.publicUrl
            ? { 'Cache-Control': 'public, max-age=3600' }
            : { 'Cache-Control': 'no-store', Vary: 'Host, X-Forwarded-Proto' };
          if (url.pathname === cardPath) {
            const card = buildServerCard(cardInfo, `${origin}${config.path}`);
            writeJson(res, 200, card, { ...cors, ...cache, 'Content-Type': SERVER_CARD_MEDIA_TYPE });
          } else {
            const catalog = buildCatalog(cardInfo, `${origin}${cardPath}`);
            writeJson(res, 200, catalog, { ...cors, ...cache });
          }
          return;
        }
        req.resume();
        res.writeHead(405, { Allow: 'GET, OPTIONS' });
        res.end();
        return;
      }

      if (url.pathname !== config.path) {
        req.resume(); // drain the body so the connection can be reused/closed
        writeJson(res, 404, jsonRpcError(null, -32601, `Not found: ${url.pathname}`));
        return;
      }

      // Inbound auth (when a token is configured) on the MCP endpoint.
      if (config.authToken && !bearerMatches(req.headers['authorization'], config.authToken)) {
        req.resume(); // drain the (unread) body before short-circuiting
        writeJson(res, 401, jsonRpcError(null, -32001, 'Unauthorized'), {
          'WWW-Authenticate': 'Bearer',
        });
        return;
      }

      const sessionBearer = config.requireSessionBearer ? readBearerToken(req.headers['authorization']) : undefined;
      if (config.requireSessionBearer && !sessionBearer) {
        req.resume();
        writeJson(res, 401, jsonRpcError(null, -32001, 'Bearer credential required'), {
          'WWW-Authenticate': 'Bearer',
        });
        return;
      }

      const sessionId = req.headers['mcp-session-id'];
      const existing = typeof sessionId === 'string' ? transports.get(sessionId) : undefined;
      if (
        config.requireSessionBearer &&
        existing &&
        typeof sessionId === 'string' &&
        !credentialMatches(sessionCredentialFingerprints.get(sessionId), sessionBearer)
      ) {
        req.resume();
        writeJson(res, 401, jsonRpcError(null, -32001, 'Session credential mismatch'), {
          'WWW-Authenticate': 'Bearer',
        });
        return;
      }
      if (typeof sessionId === 'string' && existing) lastSeen.set(sessionId, Date.now());

      if (req.method === 'POST') {
        let body: unknown;
        try {
          body = await readJsonBody(req, config.maxBodyBytes);
        } catch (err) {
          if (err instanceof BodyTooLargeError) {
            // Don't drain the rest of an oversized upload — terminate the
            // connection so an attacker can't keep streaming a huge body.
            writeJson(res, 413, jsonRpcError(null, -32600, 'Request body too large'), {
              Connection: 'close',
            });
            req.destroy();
            return;
          }
          if (err instanceof JsonParseError) {
            writeJson(res, 400, jsonRpcError(null, -32700, 'Parse error'));
            return;
          }
          throw err;
        }

        // Accepted calls can still need a client response (billing consent).
        // Keep authentication/session binding above and reject all new work,
        // including mixed batches, while allowing only protocol responses.
        if (
          draining &&
          (!existing ||
            !body ||
            typeof body !== 'object' ||
            'method' in body ||
            (!isJSONRPCResultResponse(body) && !isJSONRPCErrorResponse(body)))
        ) {
          writeJson(res, 503, jsonRpcError(null, -32002, 'Server is draining'), { Connection: 'close' });
          return;
        }
        let transport = existing;
        if (!transport) {
          if (sessionId !== undefined) {
            writeJson(res, 404, jsonRpcError(null, -32001, 'Session not found'));
            return;
          }
          if (!isInitializeRequest(body)) {
            writeJson(res, 400, jsonRpcError(null, -32000, 'Missing session ID: first request must be initialize'));
            return;
          }
          try {
            transport = await createTransport({ bearerToken: sessionBearer }, readSessionPreferences(req));
          } catch (error) {
            if (error instanceof SessionAuthenticationError) {
              writeJson(res, 401, jsonRpcError(null, -32001, 'Invalid session credential'), {
                'WWW-Authenticate': 'Bearer',
              });
              return;
            }
            if (error instanceof SessionAuthenticationUnavailableError) {
              writeJson(res, 503, jsonRpcError(null, -32002, 'Credential validation temporarily unavailable'), {
                'Retry-After': '5',
              });
              return;
            }
            if (error instanceof SessionRateLimitError) {
              writeJson(res, 429, jsonRpcError(null, -32003, 'Session creation rate limit exceeded'), {
                'Retry-After': String(error.retryAfterSeconds),
              });
              return;
            }
            throw error;
          }
        }

        // Guard only requests against an existing session (a known id); a fresh
        // initialize gets its id mid-handle and can't be swept in that window.
        if (existing && typeof sessionId === 'string') {
          retain(sessionId);
          try {
            await transport.handleRequest(req, res, body);
          } finally {
            release(sessionId);
          }
        } else {
          try {
            await transport.handleRequest(req, res, body);
          } finally {
            // SDK validation can reject initialize without issuing a session
            // or closing its transport. Such servers cannot enter idle sweep.
            if (!transport.sessionId) await transport.close();
          }
        }
        return;
      }

      // GET (SSE stream) and DELETE (session teardown) require a live session.
      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!existing || typeof sessionId !== 'string') {
          writeJson(res, 404, jsonRpcError(null, -32001, 'Invalid or missing session ID'));
          return;
        }
        // A GET holds the SSE stream open for the session's lifetime; retaining
        // it keeps the idle sweep from tearing down an active channel.
        retain(sessionId);
        try {
          await existing.handleRequest(req, res);
        } finally {
          release(sessionId);
        }
        return;
      }

      req.resume();
      res.writeHead(405, { Allow: 'GET, POST, DELETE' });
      res.end();
    } catch (error) {
      logger(`[qveris] HTTP handler error: ${error instanceof Error ? error.message : error}\n`);
      if (!res.headersSent) {
        writeJson(res, 500, jsonRpcError(null, -32603, 'Internal server error'));
      }
    }
  };

  const acceptedSockets = new Set<Socket>();
  const httpServer = createServer((req, res) => {
    const pending = handler(req, res);
    // Standalone GET SSE is closed only after accepted operations finish.
    if (req.method !== 'GET') {
      requests.add(pending);
      void pending.then(
        () => requests.delete(pending),
        () => requests.delete(pending),
      );
    }
  });
  httpServer.on('connection', (socket) => {
    acceptedSockets.add(socket);
    socket.once('close', () => acceptedSockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.port, config.host, () => {
      httpServer.removeListener('error', reject);
      const address = httpServer.address() as AddressInfo | null;
      if (address) boundPort = address.port;
      resolve();
    });
  });

  // Keep a persistent error handler so a post-startup server error (e.g. EMFILE)
  // is logged instead of crashing the process as an unhandled 'error' event.
  httpServer.on('error', (err: Error) => {
    logger(`[qveris] HTTP server error: ${err.message}\n`);
  });

  // Evict idle sessions so abandoned connections don't leak transports/servers.
  // Sessions with an in-flight request or an open SSE stream are skipped so an
  // active call is never torn down mid-flight.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [sessionId, seen] of lastSeen) {
      if (now - seen > config.sessionTimeoutMs && !inflight.get(sessionId)) {
        const transport = transports.get(sessionId);
        evict(sessionId);
        if (transport) void transport.close().catch(() => undefined);
        logger(`[qveris] MCP session evicted (idle): ${sessionId}\n`);
      }
    }
  }, SWEEP_INTERVAL_MS);
  sweep.unref();

  logger(`[qveris] Qveris MCP Server started (streamable-http) on http://${config.host}:${boundPort}${config.path}\n`);

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closing) return closing;
    draining = true;
    clearInterval(sweep);
    // Retain the listener for authenticated protocol responses needed by
    // accepted operations; the handler rejects new calls and health checks.
    closing = (async () => {
      while (requests.size) await Promise.allSettled([...requests]);
      await Promise.all([...servers].map(waitForOperations));
      const listenerClosed = new Promise<void>((resolve) => httpServer.close(() => resolve()));
      httpServer.closeIdleConnections?.();
      // An embedding dispatcher may own other requests on this listener. Only
      // close sockets that never received any bytes; the HTTP server itself
      // identifies idle HTTP connections without interrupting other handlers.
      for (const socket of acceptedSockets) if (socket.bytesRead === 0) socket.destroy();
      for (const transport of transports.values()) await transport.close();
      httpServer.closeIdleConnections?.();
      transports.clear();
      sessionCredentialFingerprints.clear();
      lastSeen.clear();
      inflight.clear();
      await listenerClosed;
    })();
    return closing;
  };

  return { httpServer, port: boundPort, close };
}
