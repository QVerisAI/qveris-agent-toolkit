/** Explicit non-executable summary; Inspect is required for the original contract. */
type JsonObject = Record<string, unknown>;
const PARAMS = [
  'params',
  'parameters',
  'input_schema',
  'parameters_schema',
  'query_params',
  'body_params',
  'requestBody',
];
const PRICES = ['expected_cost', 'billing_rule', 'cost'];
function object(v: unknown): v is JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function envelope(v: JsonObject) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(v) }], structuredContent: v };
}

function fieldConstraints(value: unknown): JsonObject {
  if (!object(value)) return { type: 'unknown' };
  const result: JsonObject = { type: value.type ?? 'unknown' };
  for (const key of ['enum', 'value_source', 'resolution', 'minItems', 'maxItems', 'items', 'unverified_parameters']) {
    if (key in value) result[key] = value[key];
  }
  return result;
}

function parameterSummary(item: JsonObject) {
  const out: JsonObject = {};
  for (const key of PARAMS) {
    const value = item[key];
    if (value == null) continue;
    if (Array.isArray(value)) {
      out[key] = value.map((p: unknown) =>
        object(p)
          ? {
              name: p.name ?? 'unknown',
              ...fieldConstraints(p),
              required: p.required ?? 'unknown',
            }
          : { status: 'unknown' },
      );
    } else if (object(value) && object(value.properties)) {
      const required =
        Array.isArray(value.required) && value.required.every((entry) => typeof entry === 'string')
          ? value.required
          : undefined;
      out[key] = {
        fields: Object.entries(value.properties).map(([name, p]) => ({
          name,
          ...fieldConstraints(p),
          required: required ? required.includes(name) : 'unknown',
        })),
      };
    } else out[key] = { status: 'unknown' };
  }
  return Object.keys(out).length ? out : 'unknown';
}

function restrictionsSummary(v: unknown) {
  if (!object(v)) return 'unknown';
  // Execute suggestions and positive admission are not execution authorization.
  const { next_action, allowed_actions: _allowed, callable: _callable, ...facts } = v;
  return {
    ...facts,
    ...(v.callable === false ? { callable: false } : {}),
    ...(typeof next_action === 'string' && next_action !== 'execute' ? { blocking_advice: next_action } : {}),
  };
}

function verificationSummary(item: JsonObject) {
  if (!object(item.verification)) return { status: item.verification_status ?? 'unknown', checks: 'unknown' };
  const v = item.verification;
  const checks = Array.isArray(v.checks)
    ? v.checks.map((check: unknown) => {
        if (!object(check)) return { status: 'unknown' };
        const status = check.status ?? 'unknown';
        return {
          name: check.name ?? 'unknown',
          status,
          ...(['failed', 'stale', 'restricted', 'missing'].includes(String(status)) && check.reason != null
            ? { reason: check.reason }
            : {}),
          ...(check.evidence_digest != null ? { evidence_digest: check.evidence_digest } : {}),
        };
      })
    : 'unknown';
  return {
    status: item.verification_status ?? v.status ?? 'unknown',
    checks,
    ...(v.policy_version != null ? { policy_version: v.policy_version } : {}),
    ...(v.quality_issues != null ? { quality_issues: v.quality_issues } : {}),
  };
}

/** Budget counts UTF-8 bytes of the serialized result including both MCP channels. */
export function compactDiscover(full: JsonObject, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Array.isArray(full.results)) throw new Error('invalid_input');
  const ids = new Set<string>();
  const results = full.results.map((item: unknown) => {
    if (!object(item) || typeof item.tool_id !== 'string' || !item.tool_id) throw new Error('missing_tool_id');
    if (ids.has(item.tool_id)) throw new Error('duplicate_tool_id');
    ids.add(item.tool_id);
    const price: JsonObject = {};
    for (const key of PRICES) if (item[key] != null) price[key] = item[key];
    const description = typeof item.description === 'string' ? Array.from(item.description) : [];
    const summary = {
      kind: 'summary_not_original',
      executable: false,
      next_action: 'inspect',
      name: item.name ?? item.tool_name ?? 'unknown',
      source: item.provider_name ?? item.provider_id ?? 'unknown',
      task: description.length ? description.slice(0, 240).join('') : (item.capability ?? 'unknown'),
      task_truncated: description.length > 240,
      object_scope: item.object_scope ?? 'unknown',
      granularity: item.granularity ?? 'unknown',
      ...(item.value_source !== undefined ? { value_source: item.value_source } : {}),
      ...(item.resolution !== undefined ? { resolution: item.resolution } : {}),
      ...(item.unverified_parameters !== undefined ? { unverified_parameters: item.unverified_parameters } : {}),
      parameters: parameterSummary(item),
      price: Object.keys(price).length ? price : 'unknown',
      restrictions: restrictionsSummary(item.execution_restrictions),
      ...(object(item.execution_guidance) && item.execution_guidance.reason != null
        ? { guidance_reason: item.execution_guidance.reason }
        : {}),
      ...(object(item.execution_guidance) &&
      item.execution_guidance.reason === 'catalog_execution_prohibited' &&
      item.execution_guidance.message != null
        ? { guidance_message: item.execution_guidance.message }
        : {}),
      verification: verificationSummary(item),
      omitted: 'Original details, full parameter constraints and omitted fields require Inspect.',
    };
    return { tool_id: item.tool_id, summary };
  });
  const result = envelope({
    ...(typeof full.search_id === 'string' ? { search_id: full.search_id } : {}),
    ...(full.contract_warnings != null ? { contract_warnings: full.contract_warnings } : {}),
    ...(full.contract_features != null ? { contract_features: full.contract_features } : {}),
    ...(full.unverified_parameters !== undefined ? { unverified_parameters: full.unverified_parameters } : {}),
    results,
    compact_experiment: { next_action: 'inspect', executable: false },
  });
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > maxBytes)
    throw new Error('budget_too_small_for_safe_summaries');
  return result;
}
