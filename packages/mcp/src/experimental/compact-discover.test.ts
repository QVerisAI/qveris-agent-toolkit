import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createQverisServer, executeQverisMcpTool } from '../index.js';
import type { QverisClient } from '../api/client.js';
import { compactDiscover } from './compact-discover.js';

const sample = {
  search_id: 'fixture-search',
  total: 2,
  contract_warnings: ['check license'],
  results: [
    {
      tool_id: 'records-a',
      description: 'Ecological observations 按天',
      params: {
        type: 'object',
        required: ['location'],
        properties: { location: { type: 'string', enum: ['x', 'y'] } },
      },
      expected_cost: { exact: false, amount: 2 },
      verification_status: 'unverified',
      verification: { status: 'unverified' },
      execution_restrictions: { callable: false, license: 'restricted', warnings: ['no execution'] },
      examples: { note: 'example only' },
    },
    {
      tool_id: 'records-b',
      description: 'Public transport events',
      input_schema: { type: 'object', properties: { time: { type: 'string' } } },
      billing_rule: { metering_mode: 'unknown' },
      verification_status: 'stale',
      execution_restrictions: { callable: false, license: 'unknown' },
      stats: { sample_count: 2 },
    },
  ],
};
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');

describe('explicit compact discover experiment', () => {
  it('projects the actual MCP Discover response and leaves Inspect unchanged', async () => {
    const upstream = {
      searchTools: vi.fn().mockResolvedValue(sample),
      getToolsByIds: vi.fn().mockResolvedValue(sample),
    } as unknown as QverisClient;
    const server = createQverisServer(upstream, 'session', {
      discoverProjection: (value) => compactDiscover(value, 100_000),
    });
    const client = new Client({ name: 'fixture', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const discover = await client.callTool({ name: 'discover', arguments: { query: 'records' } });
      expect(discover.structuredContent).toHaveProperty('compact_experiment');
      const inspect = await client.callTool({ name: 'inspect', arguments: { tool_ids: ['records-a'] } });
      expect(inspect.structuredContent).not.toHaveProperty('compact_experiment');
      expect(upstream.getToolsByIds).toHaveBeenCalledOnce();
    } finally {
      await client.close();
    }
  });
  it('uses the full existing Discover result and keeps all unomitted fields byte-for-byte', async () => {
    const client = { searchTools: vi.fn().mockResolvedValue(sample) } as unknown as QverisClient;
    const response = await executeQverisMcpTool(client, 'session', 'discover', { query: 'records', limit: 2 });
    const full = response.structuredContent as Record<string, unknown>;
    const result = compactDiscover(full, 100_000);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    const cards = result.structuredContent.results as Record<string, unknown>[];
    const originals = full.results as Record<string, unknown>[];
    for (let i = 0; i < cards.length; i++) {
      const { compact_experiment, ...retained } = cards[i];
      const metadata = compact_experiment as {
        omitted_fields: string[];
        executable: boolean;
        next_action: string;
        object_scope: string;
      };
      expect(metadata.executable).toBe(false);
      expect(metadata.next_action).toBe('inspect');
      expect(metadata.object_scope).toBe('unknown');
      expect(
        metadata.omitted_fields.every((key) =>
          ['examples', 'stats', 'last_execution_record', 'provider_description', 'why_recommended'].includes(key),
        ),
      ).toBe(true);
      for (const [key, value] of Object.entries(originals[i])) {
        if (!metadata.omitted_fields.includes(key)) expect(retained[key]).toEqual(value);
      }
    }
    expect(cards[0].params).toEqual(sample.results[0].params);
    expect(cards[0].execution_restrictions).toEqual(sample.results[0].execution_restrictions);
    expect(cards[0].verification_status).toBe('unverified');
    expect(result.structuredContent.contract_warnings).toEqual(sample.contract_warnings);
  });

  it('blocks multi-candidate oversized input with identities and explicit gaps, counting both wire formats', () => {
    const oversized = { ...sample, results: sample.results.map((r) => ({ ...r, description: '详细'.repeat(10_000) })) };
    const result = compactDiscover(oversized, 2500);
    expect(result.isError).toBe(true);
    expect(result.structuredContent.tool_ids).toEqual(['records-a', 'records-b']);
    expect(result.structuredContent.missing_fields).toContain('parameters');
    expect(result.structuredContent.execute_from_projection).toBe(false);
    expect(bytes(result)).toBeLessThanOrEqual(2500);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(() => compactDiscover(oversized, bytes(result) - 1)).toThrow('budget_too_small_for_candidate_ids');
  });

  it('refuses missing or duplicate identities and metadata collisions', () => {
    expect(() => compactDiscover({ results: [{}] }, 5000)).toThrow('missing_tool_id');
    expect(() => compactDiscover({ results: [{ tool_id: 'x' }, { tool_id: 'x' }] }, 5000)).toThrow('duplicate_tool_id');
    expect(() => compactDiscover({ results: [{ tool_id: 'x', compact_experiment: {} }] }, 5000)).toThrow(
      'reserved_field_conflict',
    );
  });
});
