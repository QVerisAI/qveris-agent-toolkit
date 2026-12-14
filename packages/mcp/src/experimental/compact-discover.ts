/** Explicit opt-in projection; no execution authorization is inferred. */
type JsonObject = Record<string, unknown>;
const DEFERRED = new Set(['capabilities', 'categories', 'catalog_capabilities']);
const DESCRIPTOR_KEYS = new Set(['id', 'tag', 'name', 'type', 'description', 'slug', 'capability_id', 'en', 'zh']);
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
function knownDescriptor(value: unknown): boolean {
  if (value == null || typeof value === 'string') return true;
  if (Array.isArray(value)) return value.every(knownDescriptor);
  if (!object(value)) return false;
  return Object.entries(value).every(([key, child]) => DESCRIPTOR_KEYS.has(key) && knownDescriptor(child));
}
function envelope(value: JsonObject) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value };
}

/** Budget counts UTF-8 bytes of the serialized MCP result, including both channels. */
export function compactDiscover(full: JsonObject, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Array.isArray(full.results)) throw new Error('invalid_input');
  if ('compact_experiment' in full) throw new Error('reserved_field_conflict');
  const ids = full.results.map((item: unknown) => {
    if (!object(item) || typeof item.tool_id !== 'string' || !item.tool_id) throw new Error('missing_tool_id');
    if ('compact_experiment' in item) throw new Error('reserved_field_conflict');
    return item.tool_id;
  });
  if (new Set(ids).size !== ids.length) throw new Error('duplicate_tool_id');
  const originals = full.results as JsonObject[];

  function card(item: JsonObject, complete: boolean) {
    const retained: JsonObject = {};
    const omitted: string[] = [];
    for (const [key, value] of Object.entries(item)) {
      if (!complete && DEFERRED.has(key) && knownDescriptor(value)) omitted.push(key);
      else retained[key] = value;
    }
    const unknown = ['object_scope', 'granularity'];
    if (item.provider_name == null && item.provider_id == null) unknown.push('source');
    if (item.description == null && item.capability == null) unknown.push('task');
    if (!PARAMETER_FIELDS.some((key) => item[key] != null)) unknown.push('parameters');
    if (!PRICE_FIELDS.some((key) => item[key] != null)) unknown.push('price');
    if (item.execution_restrictions == null) unknown.push('authorization');
    if (item.verification == null && item.verification_status == null) unknown.push('evidence');
    return {
      ...retained,
      compact_experiment: {
        detail: complete ? 'full' : 'summary',
        omitted_fields: omitted,
        unknown,
        next_action: 'inspect',
        executable: false,
      },
    };
  }
  const results = originals.map((item) => card(item, false));
  const makeResult = () =>
    envelope({
      ...full,
      results,
      compact_experiment: { complete: false, next_action: 'inspect', execute_from_projection: false },
    });
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');
  // Never drop price, restrictions or evidence solely to fit the budget.
  if (size(makeResult()) > maxBytes) throw new Error('budget_too_small_for_safe_summaries');
  for (let i = 0; i < results.length; i++) {
    const summary = results[i];
    results[i] = card(originals[i], true);
    if (size(makeResult()) > maxBytes) results[i] = summary;
  }
  // If no whole candidate fits, restore whole deferred fields in candidate order.
  // Values are never truncated, and any still omitted field stays explicitly listed.
  for (let i = 0; i < results.length; i++) {
    for (const key of [...results[i].compact_experiment.omitted_fields]) {
      const previous = results[i];
      const omitted = previous.compact_experiment.omitted_fields.filter((field) => field !== key);
      results[i] = {
        ...previous,
        [key]: originals[i][key],
        compact_experiment: {
          ...previous.compact_experiment,
          detail: omitted.length === 0 ? 'full' : 'summary',
          omitted_fields: omitted,
        },
      };
      if (size(makeResult()) > maxBytes) results[i] = previous;
    }
  }
  return makeResult();
}
