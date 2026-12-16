import { describe, expect, it } from 'vitest';
import { compactDiscover } from './compact-discover.js';

const fixture = {
  search_id: 'local',
  results: Array.from({ length: 5 }, (_, i) => ({
    tool_id: `item-${i}`,
    name: `Environmental records ${i}`,
    provider_name: `Source ${i}`,
    description: 'Temperature observations for selected locations. '.repeat(25),
    params: [
      {
        name: 'location',
        type: 'string',
        required: true,
        description: 'Explicit locations and constraints. '.repeat(40),
      },
    ],
    expected_cost: { estimate_credits: 2, exact: false },
    execution_restrictions: {
      callable: true,
      license: 'restricted',
      eligibility: 'restricted',
      next_action: 'execute',
      blocked_actions: ['execute'],
      warnings: ['restricted for this use'],
    },
    verification_status: 'unverified',
    verification: {
      status: 'unverified',
      checks: [
        { name: 'permissions', status: 'failed', reason: 'license restricted', evidence_digest: 'fixture' },
        { name: 'schema', status: 'passed', reason: 'verbose '.repeat(100) },
      ],
    },
  })),
};

describe('non-executable summary experiment', () => {
  it('returns summaries for all candidates with parameter shapes and blocking evidence', () => {
    const result = compactDiscover(fixture, 40_000);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(40_000);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(result.structuredContent.results).toHaveLength(5);
    for (const [index, candidate] of result.structuredContent.results.entries()) {
      expect(candidate.tool_id).toBe(fixture.results[index].tool_id);
      expect(candidate.summary).toMatchObject({
        kind: 'summary_not_original',
        executable: false,
        next_action: 'inspect',
        object_scope: 'unknown',
        granularity: 'unknown',
        task_truncated: true,
      });
      expect(candidate.summary.parameters).toMatchObject({
        params: [{ name: 'location', type: 'string', required: true }],
      });
      expect(candidate.summary.price).toEqual({ expected_cost: fixture.results[index].expected_cost });
      expect(candidate.summary.restrictions).toMatchObject({
        license: 'restricted',
        eligibility: 'restricted',
        blocked_actions: ['execute'],
        warnings: ['restricted for this use'],
      });
      expect(candidate.summary.restrictions).not.toHaveProperty('next_action');
      expect(candidate.summary.restrictions).not.toHaveProperty('callable');
      expect(candidate.summary.verification.checks).toContainEqual({
        name: 'permissions',
        status: 'failed',
        reason: 'license restricted',
        evidence_digest: 'fixture',
      });
      expect(candidate).not.toHaveProperty('params');
    }
  });
  it('preserves explicit unknowns and blocks output that cannot fit safety evidence', () => {
    const result = compactDiscover({ results: [{ tool_id: 'a' }] }, 10_000);
    expect(result.structuredContent.results[0].summary).toMatchObject({
      name: 'unknown',
      source: 'unknown',
      parameters: 'unknown',
      price: 'unknown',
      restrictions: 'unknown',
    });
    expect(() => compactDiscover(fixture, 20)).toThrow('budget_too_small_for_safe_summaries');
    expect(() => compactDiscover({ results: [{ tool_id: 'a' }, { tool_id: 'a' }] }, 10_000)).toThrow(
      'duplicate_tool_id',
    );
  });

  it('preserves field provenance, array constraints, unresolved parameters and explicit denial', () => {
    const candidate = {
      tool_id: 'one',
      value_source: 'catalog',
      resolution: 'daily',
      unverified_parameters: ['locations'],
      input_schema: {
        type: 'object',
        properties: {
          locations: {
            type: 'array',
            value_source: 'user',
            resolution: 'region',
            minItems: 1,
            items: { type: 'string', enum: ['a', 'b'] },
          },
        },
      },
      execution_restrictions: { callable: false, next_action: 'switch_provider', warnings: ['access denied'] },
      execution_guidance: { reason: 'catalog_execution_prohibited', message: 'Forbidden by license' },
    };
    const summary = compactDiscover({ results: [candidate] }, 30_000).structuredContent.results[0].summary;
    expect(summary).toMatchObject({
      value_source: 'catalog',
      resolution: 'daily',
      unverified_parameters: ['locations'],
      guidance_reason: 'catalog_execution_prohibited',
      guidance_message: 'Forbidden by license',
      restrictions: { callable: false, blocking_advice: 'switch_provider', warnings: ['access denied'] },
      parameters: {
        input_schema: {
          fields: [
            {
              name: 'locations',
              required: 'unknown',
              type: 'array',
              value_source: 'user',
              resolution: 'region',
              minItems: 1,
              items: { type: 'string', enum: ['a', 'b'] },
            },
          ],
        },
      },
    });
  });
});
