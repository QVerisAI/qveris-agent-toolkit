import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it, vi } from 'vitest';
import { QverisClient } from './api/client.js';
import { createQverisServer } from './index.js';

afterEach(() => vi.unstubAllGlobals());

it.each([{ search_id: 'synthetic-search' }, { execution_id: 'synthetic-execution' }])(
  'returns consistent permission errors on both MCP result channels: %j',
  async (args) => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'OAuth access token is missing required scope: usage_history' }), {
        status: 403,
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const api = new QverisClient({ apiKey: '<fixture-api-key>', baseUrl: 'http://127.0.0.1:1/api/v1', maxRetries: 0 });
    const server = createQverisServer(api, 'fixture-session');
    const peer = new Client({ name: 'fixture', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([peer.connect(clientTransport), server.connect(serverTransport)]);
    let responseFrame: unknown;
    const forward = clientTransport.onmessage;
    clientTransport.onmessage = (message, extra) => {
      if ('result' in message) responseFrame = message;
      forward?.(message, extra);
    };
    try {
      const result = await peer.callTool({ name: 'usage_history', arguments: args });
      const text = JSON.parse((result.content as Array<{ text: string }>)[0].text);
      expect(result.isError).toBe(true);
      expect(text).toMatchObject({ status: 403, next_action: { action: 'request_permission' } });
      expect(result.structuredContent).toEqual(text);
      expect(responseFrame).toMatchObject({ result: { isError: true, structuredContent: text } });
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      await peer.close();
    }
  },
);
