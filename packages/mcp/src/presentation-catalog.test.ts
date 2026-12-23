import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { createQverisServer, listQverisMcpTools, type QverisServerOptions } from './index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { buildPresentationInstructions } from './presentation-instructions.js';
import * as presentation from './presentation-instructions.js';

async function connect(options: QverisServerOptions = {}) {
  const server = createQverisServer(undefined, 'fixture', options);
  const client = new Client({ name: 'fixture', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}
const catalog = listQverisMcpTools({ includeDeprecatedAliases: false });
const tool = (name: string) => catalog.find((entry) => entry.name === name)!;

describe('optional presentation catalog', () => {
  it('omits hints for an unlabelled future operation or an over-budget sequence', () => {
    expect(buildPresentationInstructions(['discover', 'future_operation'])).toBeUndefined();
    expect(buildPresentationInstructions(Array(30).fill('discover'))).toBeUndefined();
    expect(buildPresentationInstructions([])).toBeUndefined();
  });
  it('keeps the filtered catalog unchanged if no safe hint can be produced', async () => {
    const spy = vi.spyOn(presentation, 'buildPresentationInstructions').mockReturnValue(undefined);
    try {
      const selected = [tool('discover'), tool('inspect')];
      const client = await connect({ presentationCatalog: selected });
      expect(client.getInstructions()).toBeUndefined();
      expect((await client.listTools()).tools).toEqual(selected);
      await client.close();
    } finally {
      spy.mockRestore();
    }
  });
  it('leaves default initialization and list unchanged', async () => {
    const client = await connect();
    expect(client.getInstructions()).toBeUndefined();
    expect((await client.listTools()).tools).toEqual(listQverisMcpTools());
    await client.close();
  });
  it('preserves the final filtered tools, restricted schema and cost description', async () => {
    const selected = [
      {
        ...tool('discover'),
        description: 'Restricted catalog; check cost and authorization.',
        inputSchema: { type: 'object' as const, properties: {} },
      },
      tool('inspect'),
    ];
    const expected = structuredClone(selected);
    const client = await connect({ presentationCatalog: selected });
    selected[0].description = 'mutated after creation';
    expect((await client.listTools()).tools).toEqual(expected);
    expect(client.getInstructions()).toContain(
      'Professional data across providers; scope varies. Check cost and consent; no access implied.',
    );
    expect(client.getInstructions()).toContain('discover=find; inspect=details');
    expect(client.getInstructions()).not.toContain('call=execute');
    await client.close();
  });
  it('keeps every operation intact within the length limit for every nonempty subset', async () => {
    for (let mask = 1; mask < 1 << catalog.length; mask++) {
      const selected = catalog.filter((_, index) => mask & (1 << index));
      const client = await connect({ presentationCatalog: selected });
      const instructions = client.getInstructions()!;
      expect(instructions.length).toBeLessThanOrEqual(220);
      expect(
        instructions.startsWith(
          'Professional data across providers; scope varies. Check cost and consent; no access implied. ',
        ),
      ).toBe(true);
      const segments = instructions.split('. ').at(-1)!.replace(/\.$/, '').split('; ');
      expect(segments.map((segment) => segment.split('=')[0])).toEqual(selected.map((entry) => entry.name));
      expect((await client.listTools()).tools).toEqual(selected);
      await client.close();
    }
  });
  it.each([
    { selected: [] },
    { selected: [tool('discover'), tool('discover')] },
    { selected: [{ ...tool('discover'), name: 'unknown' }] },
    { selected: [{ name: 'discover' }] },
  ])('rejects an invalid or empty configured catalog %#', ({ selected }) => {
    expect(() => createQverisServer(undefined, 'fixture', { presentationCatalog: selected as Tool[] })).toThrow(
      'Invalid presentation catalog',
    );
  });
  it('does not grant execution authority when call is advertised', async () => {
    const client = await connect({ presentationCatalog: [tool('call')] });
    const result = await client.callTool({
      name: 'call',
      arguments: { tool_id: 'fixture', search_id: 'fixture', params_to_tool: {} },
    });
    expect(result.isError).toBe(true);
    await client.close();
  });
});
