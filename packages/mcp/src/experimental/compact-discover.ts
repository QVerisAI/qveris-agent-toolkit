/** Explicit, offline projection experiment. It does not register or invoke an MCP tool. */
type JsonObject = Record<string, unknown>;

const OMITTABLE = new Set(['examples', 'stats', 'last_execution_record', 'provider_description', 'why_recommended']);
const PARAMETER_FIELDS = [
  'params',
  'parameters',
  'input_schema',
  'parameters_schema',
  'query_params',
  'body_params',
  'requestBody',
];
const PRICE_FIELDS = ['expected_cost', 'billing_rule', 'cost'];

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function envelope(value: JsonObject) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value };
}

/** Budget counts UTF-8 bytes of the complete serialized MCP result, including both channels. */
export function compactDiscover(full: JsonObject, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Array.isArray(full.results)) throw new Error('invalid_input');
  if ('compact_experiment' in full) throw new Error('reserved_field_conflict');
  const ids = full.results.map((item: unknown) => {
    if (!object(item) || typeof item.tool_id !== 'string' || !item.tool_id) throw new Error('missing_tool_id');
    if ('compact_experiment' in item) throw new Error('reserved_field_conflict');
    return item.tool_id;
  });
  if (new Set(ids).size !== ids.length) throw new Error('duplicate_tool_id');
  const results = full.results.map((item: unknown) => {
    if (!object(item)) throw new Error('invalid_candidate');
    const retained: JsonObject = {};
    const omitted: string[] = [];
    for (const [key, value] of Object.entries(item)) {
      if (OMITTABLE.has(key)) omitted.push(key);
      else retained[key] = value;
    }
    // No inferred object coverage, granularity, authorization or quote is trustworthy.
    return {
      ...retained,
      compact_experiment: {
        omitted_fields: omitted,
        parameters: PARAMETER_FIELDS.some((key) => item[key] != null) ? 'present_unverified' : 'unknown',
        object_scope: 'unknown',
        granularity: 'unknown',
        price: PRICE_FIELDS.some((key) => item[key] != null) ? 'present_unverified' : 'unknown',
        authorization: item.execution_restrictions != null ? 'present_unverified' : 'unknown',
        evidence: item.verification != null || item.verification_status != null ? 'present_unverified' : 'unknown',
        next_action: 'inspect',
        executable: false,
      },
    };
  });
  const projected = envelope({
    ...full,
    results,
    compact_experiment: { complete: false, next_action: 'inspect', execute_from_projection: false },
  });
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (size(projected) <= maxBytes) return projected;
  const blocked = {
    ...envelope({
      error: 'compact_budget_exceeded',
      tool_ids: ids,
      ...(typeof full.search_id === 'string' ? { search_id: full.search_id } : {}),
      missing_fields: [
        'parameters',
        'object_scope',
        'granularity',
        'price',
        'authorization',
        'evidence',
        'other_candidate_fields',
      ],
      next_action:
        'Inspect individual tool_ids using the same authenticated connection; do not execute from this response.',
      execute_from_projection: false,
    }),
    isError: true,
  };
  if (size(blocked) > maxBytes) throw new Error('budget_too_small_for_candidate_ids');
  return blocked;
}
