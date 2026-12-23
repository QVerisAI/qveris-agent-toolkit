import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { request as httpRequest } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { createConnection } from 'node:net';

import { createQverisServer, listQverisMcpTools } from './index.js';
import {
  resolveTransportConfig,
  SessionAuthenticationError,
  SessionAuthenticationUnavailableError,
  SessionRateLimitError,
  startHttpServer,
  type RunningHttpServer,
} from './http.js';
import { bearerAuthHeaderInput } from './server-card.js';
import type { QverisClient } from './api/client.js';
import type { ExecuteRequest, SearchRequest } from './types.js';

describe('resolveTransportConfig', () => {
  it('defaults to stdio with no flags or env', () => {
    const config = resolveTransportConfig({}, []);
    expect(config.mode).toBe('stdio');
  });

  it('selects http via --http flag', () => {
    expect(resolveTransportConfig({}, ['--http']).mode).toBe('http');
  });

  it('selects http via QVERIS_MCP_TRANSPORT=http', () => {
    expect(resolveTransportConfig({ QVERIS_MCP_TRANSPORT: 'http' }, []).mode).toBe('http');
  });

  it('infers http when a port is set, and parses it', () => {
    const fromEnv = resolveTransportConfig({ QVERIS_MCP_HTTP_PORT: '8080' }, []);
    expect(fromEnv.mode).toBe('http');
    expect(fromEnv.port).toBe(8080);

    const fromFlag = resolveTransportConfig({}, ['--port', '9090']);
    expect(fromFlag.mode).toBe('http');
    expect(fromFlag.port).toBe(9090);
  });

  it('lets QVERIS_MCP_TRANSPORT=stdio win over an http port', () => {
    const config = resolveTransportConfig({ QVERIS_MCP_TRANSPORT: 'stdio', QVERIS_MCP_HTTP_PORT: '8080' }, []);
    expect(config.mode).toBe('stdio');
  });

  it('uses sensible HTTP defaults', () => {
    const config = resolveTransportConfig({}, ['--http']);
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(3000);
    expect(config.path).toBe('/mcp');
    expect(config.enableDnsRebindingProtection).toBe(true);
    expect(config.enableJsonResponse).toBe(false);
    expect(config.authToken).toBeUndefined();
    expect(config.requireSessionBearer).toBe(false);
    expect(config.allowUnauthenticated).toBe(false);
    expect(config.maxBodyBytes).toBe(4 * 1024 * 1024);
    expect(config.sessionTimeoutMs).toBe(5 * 60 * 1000);
  });

  it('falls back to the default port for an out-of-range, empty, or valueless port', () => {
    expect(resolveTransportConfig({ QVERIS_MCP_HTTP_PORT: '99999' }, []).port).toBe(3000);
    expect(resolveTransportConfig({}, ['--port', '-1']).port).toBe(3000);
    expect(resolveTransportConfig({ QVERIS_MCP_HTTP_PORT: '' }, []).port).toBe(3000);
    // A bare `--http --port` (no value) must not become an ephemeral port 0.
    expect(resolveTransportConfig({}, ['--http', '--port']).port).toBe(3000);
    // But an explicit 0 (ephemeral bind) is still honored.
    expect(resolveTransportConfig({ QVERIS_MCP_HTTP_PORT: '0' }, []).port).toBe(0);
  });

  it('reads the inbound auth token and body/timeout overrides', () => {
    const config = resolveTransportConfig(
      {
        QVERIS_MCP_TRANSPORT: 'http',
        QVERIS_MCP_HTTP_AUTH_TOKEN: '  <fixture-secret>  ',
        QVERIS_MCP_MAX_BODY_BYTES: '1024',
        QVERIS_MCP_SESSION_TIMEOUT_MS: '1000',
      },
      [],
    );
    expect(config.authToken).toBe('<fixture-secret>');
    expect(config.maxBodyBytes).toBe(1024);
    expect(config.sessionTimeoutMs).toBe(1000);
  });

  it('parses host/path/allow-lists and boolean toggles from env', () => {
    const config = resolveTransportConfig(
      {
        QVERIS_MCP_TRANSPORT: 'http',
        QVERIS_MCP_HTTP_HOST: '0.0.0.0',
        QVERIS_MCP_HTTP_PATH: '/rpc',
        QVERIS_MCP_ALLOWED_HOSTS: 'a.example, b.example',
        QVERIS_MCP_ALLOWED_ORIGINS: 'https://a.example',
        QVERIS_MCP_DNS_REBINDING_PROTECTION: 'false',
        QVERIS_MCP_HTTP_JSON: 'true',
      },
      [],
    );
    expect(config.host).toBe('0.0.0.0');
    expect(config.path).toBe('/rpc');
    expect(config.allowedHosts).toEqual(['a.example', 'b.example']);
    expect(config.allowedOrigins).toEqual(['https://a.example']);
    expect(config.enableDnsRebindingProtection).toBe(false);
    expect(config.enableJsonResponse).toBe(true);
  });
});

describe('startHttpServer (end-to-end over Streamable HTTP)', () => {
  let running: RunningHttpServer | undefined;

  it('keeps legacy two-argument factory invocation type-compatible', async () => {
    const factory: Parameters<typeof startHttpServer>[1] = (id, _auth) => createQverisServer(undefined, id);
    const server = await factory('fixture', {});
    await server.close();
  });

  afterEach(async () => {
    await running?.close();
    running = undefined;
    vi.unstubAllEnvs();
  });

  const CARD_INFO = {
    name: 'io.github.QVerisAI/mcp',
    version: '9.9.9',
    description: 'QVeris MCP server.',
    title: 'QVeris',
    websiteUrl: 'https://qveris.ai',
    protocolVersions: ['2025-11-25'],
  };

  async function startServer(
    extraEnv: Record<string, string> = {},
    cardInfo?: typeof CARD_INFO,
    makeServer: Parameters<typeof startHttpServer>[1] = (sessionId) => createQverisServer(undefined, sessionId),
    requireSessionBearer = false,
  ): Promise<void> {
    const config = {
      ...resolveTransportConfig({ QVERIS_MCP_TRANSPORT: 'http', QVERIS_MCP_HTTP_PORT: '0', ...extraEnv }, []),
      requireSessionBearer,
    };
    // Server has no QVERIS_API_KEY, so tool listing works but calls return an
    // actionable error — exactly the credential-less path we want to exercise.
    running = await startHttpServer(config, makeServer, cardInfo);
  }

  const initializeBody = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'raw-test-client', version: '0.0.0' },
    },
  };

  it('normalizes discovery preference only at authenticated session creation and isolates sessions', async () => {
    const seen: Array<Record<string, unknown>> = [];
    await startServer(
      { QVERIS_MCP_HTTP_JSON: 'true' },
      undefined,
      (id, _auth, preferences) => {
        seen.push(preferences ?? {});
        const catalog = listQverisMcpTools({ includeDeprecatedAliases: false }).filter(
          (tool) => tool.name === 'discover',
        );
        return createQverisServer(undefined, id, preferences?.discoveryView ? { presentationCatalog: catalog } : {});
      },
      true,
    );
    const url = `http://127.0.0.1:${running!.port}/mcp`;
    const base = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    const send = (headers: Record<string, string>, body: unknown = initializeBody) =>
      fetch(url, { method: 'POST', headers: { ...base, ...headers }, body: JSON.stringify(body) });
    expect((await send({ 'X-QVeris-Discovery-View': 'operations-v1' })).status).toBe(401);
    expect(seen).toEqual([]);
    const [chosen, normal, invalid] = await Promise.all([
      send({ Authorization: 'Bearer fixture-a', 'X-QVeris-Discovery-View': 'operations-v1' }),
      send({ Authorization: 'Bearer fixture-b' }),
      send({ Authorization: 'Bearer fixture-c', 'X-QVeris-Discovery-View': 'unknown' }),
    ]);
    const chosenData = (await chosen.json()) as { result: { instructions?: string } };
    const normalData = (await normal.json()) as { result: { instructions?: string } };
    const invalidData = (await invalid.json()) as { result: { instructions?: string } };
    expect(chosenData.result.instructions).toContain('discover=find');
    expect(normalData.result.instructions).toBeUndefined();
    expect(invalidData.result.instructions).toBeUndefined();
    const list = await send(
      {
        Authorization: 'Bearer fixture-a',
        'Mcp-Session-Id': chosen.headers.get('mcp-session-id')!,
        'X-QVeris-Discovery-View': 'unknown',
      },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    );
    expect(
      ((await list.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((x) => x.name),
    ).toEqual(['discover']);
    expect(seen.filter((x) => x.discoveryView === 'operations-v1')).toHaveLength(1);
    expect(seen).toHaveLength(3);
    const duplicate = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        url,
        {
          method: 'POST',
          headers: {
            ...base,
            Authorization: 'Bearer fixture-d',
            'X-QVeris-Discovery-View': ['operations-v1', 'operations-v1'],
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode!));
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify(initializeBody));
    });
    expect(duplicate).toBe(200);
    expect(seen).toHaveLength(4);
    expect(seen[3]).toEqual({});
    expect(seen.every((value) => Object.keys(value).every((key) => key === 'discoveryView'))).toBe(true);
  });

  async function connectClient(bearer?: string): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
    if (!running) await startServer();
    const url = new URL(`http://127.0.0.1:${running!.port}/mcp`);
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : undefined,
    });
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(transport);
    return { client, transport };
  }

  it('closes servers whose initialize request is rejected before session creation', async () => {
    let closed = 0;
    await startServer({}, undefined, (id) => {
      const server = createQverisServer(undefined, id);
      server.onclose = () => {
        closed += 1;
      };
      return server;
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(initializeBody),
      });
      expect(response.status).toBe(406);
      await response.text();
      await vi.waitFor(() => expect(closed).toBe(attempt + 1));
    }
  });

  it('closes an accepted connection that has not sent an HTTP request', async () => {
    await startServer();
    const accepted = once(running!.httpServer, 'connection');
    const socket = createConnection({ host: '127.0.0.1', port: running!.port });
    try {
      await accepted;
      const disconnected = once(socket, 'close');
      await running!.close();
      await disconnected;
      expect(running!.httpServer.listening).toBe(false);
    } finally {
      socket.destroy();
    }
  });

  it.each([false, true])(
    'keeps a shared readonly request alive when an authenticated client disconnects=%s',
    async (disconnect) => {
      let releaseRead!: () => void;
      let readStarted!: () => void;
      const readPending = new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      const readReady = new Promise<void>((resolve) => {
        readStarted = resolve;
      });
      let releaseCall!: () => void;
      let callStarted!: () => void;
      const callPending = new Promise<void>((resolve) => {
        releaseCall = resolve;
      });
      const callReady = new Promise<void>((resolve) => {
        callStarted = resolve;
      });
      const qveris = {
        async searchTools() {
          callStarted();
          await callPending;
          return { search_id: 'fixture', total: 0, results: [] };
        },
      } as unknown as QverisClient;
      await startServer({}, undefined, (sessionId) => createQverisServer(qveris, sessionId));
      const server = running!.httpServer;
      const original = server.listeners('request')[0];
      server.removeListener('request', original as Parameters<typeof server.removeListener>[1]);
      server.on('request', (req, res) => {
        if (req.url !== '/readonly-fixture') {
          Reflect.apply(original, server, [req, res]);
          return;
        }
        readStarted();
        void readPending.then(() => {
          res.writeHead(200);
          res.end('completed');
        });
      });
      const { client } = await connectClient();
      const call = client.callTool({ name: 'discover', arguments: { query: 'fixture' } }).then(
        () => true,
        () => false,
      );
      await callReady;
      const readonly = fetch(`http://127.0.0.1:${running!.port}/readonly-fixture`)
        .then(async (res) => res.text())
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
      await readReady;
      if (disconnect) await client.close();
      releaseCall();
      await call;
      const closing = running!.close();
      await new Promise((resolve) => setTimeout(resolve, 25));
      releaseRead();
      expect(await readonly).toEqual({ value: 'completed' });
      await closing;
      if (!disconnect) await client.close();
    },
  );

  for (const json of ['true', 'false']) {
    it(`accepts billing consent responses while rejecting new work during drain (json=${json})`, async () => {
      vi.stubEnv('QVERIS_MCP_CONFIRM_CALLS', 'true');
      let consent!: () => void;
      let prompted!: () => void;
      const consentWait = new Promise<void>((resolve) => {
        consent = resolve;
      });
      const promptWait = new Promise<void>((resolve) => {
        prompted = resolve;
      });
      let calls = 0;
      const qveris = {
        async executeTool() {
          calls += 1;
          return { success: true, execution_id: 'consent-fixture', result: {} };
        },
      } as unknown as QverisClient;
      await startServer({ QVERIS_MCP_HTTP_JSON: json }, undefined, (id) => createQverisServer(qveris, id), true);
      const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${running!.port}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer consent-fixture' } },
      });
      const client = new Client(
        { name: 'consent-test', version: '1' },
        { capabilities: { elicitation: { form: {} } } },
      );
      client.setRequestHandler(ElicitRequestSchema, async () => {
        prompted();
        await consentWait;
        return { action: 'accept', content: { confirm: true } };
      });
      await client.connect(transport);
      const call = client.callTool({
        name: 'call',
        arguments: { tool_id: 'fixture', search_id: 'fixture', params_to_tool: {} },
      });
      await promptWait;
      const closing = running!.close();
      try {
        expect(calls).toBe(0);
        await expect(client.listTools()).rejects.toThrow();
        const mixed = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer consent-fixture',
            'Content-Type': 'application/json',
            'mcp-session-id': transport.sessionId!,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list', result: {} }),
        });
        expect(mixed.status).toBe(503);
      } finally {
        consent();
      }
      const result = await call;
      expect(result.isError).not.toBe(true);
      expect(calls).toBe(1);
      await closing;
      await client.close();
    });

    for (const disconnect of [false, true]) {
      it(`drains an active tool before close (json=${json}, disconnected=${disconnect})`, async () => {
        let release!: () => void;
        let started!: () => void;
        const blocked = new Promise<void>((resolve) => {
          release = resolve;
        });
        const executing = new Promise<void>((resolve) => {
          started = resolve;
        });
        let operationDone = false;
        const qveris = {
          async searchTools() {
            started();
            await blocked;
            operationDone = true;
            return { search_id: 'drain-fixture', total: 0, results: [] };
          },
        } as unknown as QverisClient;
        await startServer({ QVERIS_MCP_HTTP_JSON: json }, undefined, (sessionId) =>
          createQverisServer(qveris, sessionId),
        );
        const { client } = await connectClient();
        const call = client.callTool({ name: 'discover', arguments: { query: 'drain fixture' } });
        // Attach rejection handling before intentionally disconnecting.
        const outcome = call.then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        await executing;
        if (disconnect) await client.close();
        let closed = false;
        const closing = running!.close().then(() => {
          closed = true;
        });
        expect((await fetch(`http://127.0.0.1:${running!.port}/health`)).status).toBe(503);
        await expect(client.listTools()).rejects.toThrow();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(operationDone).toBe(false);
        expect(closed).toBe(false);
        release();
        const result = await outcome;
        await closing;
        expect(running!.httpServer.listening).toBe(false);
        expect(operationDone).toBe(true);
        if (!disconnect) {
          expect(result).toHaveProperty('value');
          await client.close();
        }
        await running!.close();
      });
    }
  }

  it('completes the initialize handshake and assigns a session id', async () => {
    const { client, transport } = await connectClient();
    expect(transport.sessionId).toBeTruthy();
    await client.close();
  });

  it('lists the Qveris MCP tools over HTTP', async () => {
    const { client } = await connectClient();
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['discover', 'inspect', 'call', 'lookup_execution', 'usage_history', 'credits_ledger']),
    );
    await client.close();
  });

  it('initializes, lists projection inputs, and forwards projections through MCP over HTTP', async () => {
    const searchRequests: SearchRequest[] = [];
    const executeRequests: Array<{ toolId: string; request: ExecuteRequest }> = [];
    const qveris = {
      async searchTools(request: SearchRequest) {
        searchRequests.push(request);
        return { search_id: 's1', total: 1, results: [] };
      },
      async executeTool(toolId: string, request: ExecuteRequest) {
        executeRequests.push({ toolId, request });
        return {
          execution_id: 'e1',
          success: true,
          result: { ok: true },
          remaining_credits: '992.5',
        } as unknown as Awaited<ReturnType<QverisClient['executeTool']>>;
      },
    } as unknown as QverisClient;
    await startServer({}, undefined, (sessionId) => createQverisServer(qveris, sessionId));

    const { client } = await connectClient();
    const { tools } = await client.listTools();
    const discover = tools.find((tool) => tool.name === 'discover');
    const call = tools.find((tool) => tool.name === 'call');
    expect((discover?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('view');
    expect((discover?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('lang');
    expect((call?.inputSchema as { properties?: Record<string, unknown> }).properties).toHaveProperty('respond_with');

    await client.callTool({ name: 'discover', arguments: { query: 'weather', view: 'routing', lang: 'en' } });
    const projected = await client.callTool({
      name: 'call',
      arguments: { tool_id: 'weather.v1', search_id: 's1', params_to_tool: {}, respond_with: 'summary' },
    });
    await client.callTool({ name: 'call', arguments: { tool_id: 'weather.v1', search_id: 's1', params_to_tool: {} } });

    expect(searchRequests).toEqual([
      { query: 'weather', limit: 20, session_id: expect.any(String), view: 'routing', lang: 'en' },
    ]);
    expect(executeRequests[0]).toMatchObject({
      toolId: 'weather.v1',
      request: { search_id: 's1', parameters: {}, respond_with: 'summary' },
    });
    expect(executeRequests[1]?.request).not.toHaveProperty('respond_with');
    expect(projected.structuredContent).toMatchObject({ remaining_credits: 992.5, result: { ok: true } });
    await client.close();
  });

  it('routes a tool call and returns the no-credentials error over HTTP', async () => {
    const { client } = await connectClient();
    const result = await client.callTool({
      name: 'discover',
      arguments: { query: 'weather forecast API' },
    });
    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    expect(text).toContain('QVERIS_API_KEY');
    await client.close();
  });

  it('rejects a POST without a session id that is not initialize', async () => {
    await connectClient();
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message).toMatch(/initialize/);
  });

  it('answers the health check', async () => {
    await connectClient();
    const res = await fetch(`http://127.0.0.1:${running!.port}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', transport: 'streamable-http' });
  });

  it('enforces the bearer token when one is configured', async () => {
    await startServer({ QVERIS_MCP_HTTP_AUTH_TOKEN: '<fixture-secret>' });

    // No credentials -> 401.
    const unauth = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('www-authenticate')).toBe('Bearer');
    await unauth.text(); // drain so the socket doesn't linger

    // Correct token -> handshake succeeds and tools list.
    const { client } = await connectClient('<fixture-secret>');
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    await client.close();

    // Health check stays unauthenticated.
    const health = await fetch(`http://127.0.0.1:${running!.port}/health`);
    expect(health.status).toBe(200);
    await health.text();
  });

  it('passes each required bearer only to its own session factory', async () => {
    const sessionKeys: string[] = [];
    await startServer(
      {},
      undefined,
      (sessionId, auth) => {
        sessionKeys.push(auth.bearerToken ?? '');
        return createQverisServer(undefined, sessionId);
      },
      true,
    );

    const first = await connectClient('user-key-a');
    const second = await connectClient('user-key-b');
    expect(first.transport.sessionId).not.toBe(second.transport.sessionId);
    expect(sessionKeys).toEqual(['user-key-a', 'user-key-b']);
    await first.client.close();
    await second.client.close();
  });

  it('requires a bearer when the embedding service enables session auth', async () => {
    await startServer({}, undefined, undefined, true);
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(initializeBody),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
    await res.text();
  });

  it('rejects a credential change on an established session', async () => {
    await startServer({}, undefined, undefined, true);
    const { client, transport } = await connectClient('user-key-a');
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer user-key-b',
        'Mcp-Session-Id': transport.sessionId!,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
    expect((await res.json()) as object).toMatchObject({ error: { message: 'Session credential mismatch' } });
    await client.close();
  });

  it('maps rejected and unavailable credential validation safely', async () => {
    await startServer(
      {},
      undefined,
      () => {
        throw new SessionAuthenticationError('upstream details must not escape');
      },
      true,
    );
    const rejected = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer invalid-key',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(initializeBody),
    });
    expect(rejected.status).toBe(401);
    expect(await rejected.text()).not.toContain('upstream details');
    await running?.close();
    running = undefined;

    await startServer(
      {},
      undefined,
      () => {
        throw new SessionAuthenticationUnavailableError('internal network details');
      },
      true,
    );
    const unavailable = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer user-key',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(initializeBody),
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('retry-after')).toBe('5');
    expect(await unavailable.text()).not.toContain('internal network details');
  });

  it('maps embedding-service session limits to a retryable response', async () => {
    await startServer(
      {},
      undefined,
      () => {
        throw new SessionRateLimitError('internal limiter details', 17);
      },
      true,
    );
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer caller-credential',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(initializeBody),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('17');
    expect(await res.text()).not.toContain('internal limiter details');
  });

  it('normalizes invalid embedding-service retry windows before writing the header', async () => {
    await startServer(
      {},
      undefined,
      () => {
        throw new SessionRateLimitError('internal limiter details', Number.NaN);
      },
      true,
    );
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer caller-credential',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(initializeBody),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    await res.text();
  });

  it('returns 413 for an oversized request body', async () => {
    await startServer({ QVERIS_MCP_MAX_BODY_BYTES: '512' });
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'x', params: { blob: 'a'.repeat(2000) } }),
    });
    expect(res.status).toBe(413);
    await res.text();
  });

  it('returns 400 / parse-error for malformed JSON', async () => {
    await connectClient();
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: '{ not valid json ',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: number } };
    expect(body.error?.code).toBe(-32700);
  });

  it('refuses to start on a non-loopback host without auth (fail-closed)', async () => {
    const config = resolveTransportConfig(
      { QVERIS_MCP_TRANSPORT: 'http', QVERIS_MCP_HTTP_HOST: '0.0.0.0', QVERIS_MCP_HTTP_PORT: '0' },
      [],
    );
    await expect(startHttpServer(config, (sessionId) => createQverisServer(undefined, sessionId))).rejects.toThrow(
      /non-loopback/,
    );
  });

  it('treats a 127.x hostname as non-loopback (precise address check, not a prefix)', async () => {
    // `127.example.com` must NOT be mistaken for the 127.0.0.0/8 loopback range;
    // it fails closed (throws before any bind is attempted).
    const config = resolveTransportConfig(
      { QVERIS_MCP_TRANSPORT: 'http', QVERIS_MCP_HTTP_HOST: '127.example.com', QVERIS_MCP_HTTP_PORT: '0' },
      [],
    );
    await expect(startHttpServer(config, (sessionId) => createQverisServer(undefined, sessionId))).rejects.toThrow(
      /non-loopback/,
    );
  });

  it('allows a non-loopback bind once a token is set', async () => {
    await startServer({ QVERIS_MCP_HTTP_HOST: '0.0.0.0', QVERIS_MCP_HTTP_AUTH_TOKEN: 'tok' });
    const res = await fetch(`http://127.0.0.1:${running!.port}/health`);
    expect(res.status).toBe(200);
    await res.text();
  });

  it('allows a non-loopback bind with mandatory per-session bearer auth', async () => {
    await startServer({ QVERIS_MCP_HTTP_HOST: '0.0.0.0' }, undefined, undefined, true);
    const res = await fetch(`http://127.0.0.1:${running!.port}/health`);
    expect(res.status).toBe(200);
    await res.text();
  });

  it('rejects auth options that conflict with per-session bearer auth', async () => {
    const withSharedToken = {
      ...resolveTransportConfig(
        {
          QVERIS_MCP_TRANSPORT: 'http',
          QVERIS_MCP_HTTP_PORT: '0',
          QVERIS_MCP_HTTP_AUTH_TOKEN: '<shared-token>',
        },
        [],
      ),
      requireSessionBearer: true,
    };
    await expect(
      startHttpServer(withSharedToken, (sessionId) => createQverisServer(undefined, sessionId)),
    ).rejects.toThrow(/cannot be combined/);

    const withUnauthenticated = {
      ...resolveTransportConfig(
        {
          QVERIS_MCP_TRANSPORT: 'http',
          QVERIS_MCP_HTTP_PORT: '0',
          QVERIS_MCP_HTTP_ALLOW_UNAUTHENTICATED: 'true',
        },
        [],
      ),
      requireSessionBearer: true,
    };
    await expect(
      startHttpServer(withUnauthenticated, (sessionId) => createQverisServer(undefined, sessionId)),
    ).rejects.toThrow(/cannot be enabled/);
  });

  it('serves the Server Card unauthenticated with the right media type and CORS', async () => {
    // A token is set to prove the card is reachable WITHOUT credentials.
    await startServer({ QVERIS_MCP_HTTP_AUTH_TOKEN: 'tok' }, CARD_INFO);
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp/server-card`, {
      headers: { Accept: 'application/mcp-server-card+json' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/mcp-server-card+json');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    // Host-derived origin must not be cached cross-host (poisoning guard).
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('vary')).toContain('Host');
    const card = (await res.json()) as Record<string, unknown>;
    expect(card.name).toBe('io.github.QVerisAI/mcp');
    expect(card.version).toBe('9.9.9');
    expect((card.remotes as Array<{ url: string }>)[0].url).toBe(`http://127.0.0.1:${running!.port}/mcp`);
  });

  it('serves a hosted Server Card with a Bearer header template and no secret material', async () => {
    const hosted = {
      ...CARD_INFO,
      remoteHeaders: [bearerAuthHeaderInput({ variableDescription: 'QVeris API key.' })],
    };
    await startServer({ QVERIS_MCP_HTTP_AUTH_TOKEN: '<fixture-http-auth-token>' }, hosted);
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp/server-card`);
    expect(res.status).toBe(200);
    const body = await res.text();
    const card = JSON.parse(body) as {
      remotes: Array<{ headers?: Array<Record<string, unknown>> }>;
    };
    expect(card.remotes[0].headers?.[0]).toMatchObject({
      name: 'Authorization',
      isRequired: true,
      isSecret: true,
      value: 'Bearer {api_key}',
    });
    // The public card must never carry credential material — neither the
    // transport auth token nor a literal bearer value in any header value.
    expect(body).not.toContain('tok-secret');
    expect(body).not.toMatch(/"value":"Bearer (?!\{)/);
  });

  it('serves the MCP Catalog pointing at the Server Card', async () => {
    await startServer({}, CARD_INFO);
    const res = await fetch(`http://127.0.0.1:${running!.port}/.well-known/mcp/catalog.json`);
    expect(res.status).toBe(200);
    const catalog = (await res.json()) as { specVersion: string; entries: Array<Record<string, string>> };
    expect(catalog.specVersion).toBe('draft');
    expect(catalog.entries[0].mediaType).toBe('application/mcp-server-card+json');
    expect(catalog.entries[0].url).toBe(`http://127.0.0.1:${running!.port}/mcp/server-card`);
    expect(catalog.entries[0].identifier).toBe('urn:air:qveris.ai:mcp');
  });

  it('answers a CORS preflight for the Server Card', async () => {
    await startServer({}, CARD_INFO);
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp/server-card`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-methods')).toContain('GET');
    await res.text();
  });

  it('refuses to start when the HTTP path collides with a reserved endpoint', async () => {
    const config = resolveTransportConfig(
      { QVERIS_MCP_TRANSPORT: 'http', QVERIS_MCP_HTTP_PORT: '0', QVERIS_MCP_HTTP_PATH: '/health' },
      [],
    );
    await expect(
      startHttpServer(config, (sessionId) => createQverisServer(undefined, sessionId), CARD_INFO),
    ).rejects.toThrow(/reserved endpoint/);
  });

  it('does not serve discovery endpoints when no card info is provided', async () => {
    await startServer(); // no cardInfo
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp/server-card`, {
      headers: { Accept: 'application/mcp-server-card+json' },
    });
    expect(res.status).toBe(404);
    await res.text();
  });

  it('honors QVERIS_MCP_PUBLIC_URL in discovery URLs (behind a proxy)', async () => {
    await startServer({ QVERIS_MCP_PUBLIC_URL: 'https://mcp.example.com' }, CARD_INFO);
    const res = await fetch(`http://127.0.0.1:${running!.port}/mcp/server-card`);
    // A configured public origin is host-independent, so it's freely cacheable.
    expect(res.headers.get('cache-control')).toContain('public');
    const card = (await res.json()) as { remotes: Array<{ url: string }> };
    expect(card.remotes[0].url).toBe('https://mcp.example.com/mcp');
  });
});
