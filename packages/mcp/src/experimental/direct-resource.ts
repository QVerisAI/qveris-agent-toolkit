import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { QverisClient } from '../api/client.js';
import { probeGuidance, isPublicContext } from '../execution-guidance.js';

const field = z
  .object({
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
    type: z.enum(['string', 'number', 'integer', 'boolean', 'string_list']),
    description: z.string().min(1).max(200),
  })
  .strict();
const outputField = z
  .object({ name: field.shape.name, type: z.enum(['string', 'number', 'integer', 'boolean']) })
  .strict();
const contractSchema = z
  .object({
    tool_id: z.string().min(1).max(256),
    read_only_confirmed: z.literal(true),
    fields: z.array(field).min(1).max(16),
    object_input: field.shape.name,
    approved_objects: z.array(z.string().min(1).max(128)).min(1).max(100),
    object_output: field.shape.name,
    timestamp_field: field.shape.name,
    value_field: field.shape.name,
    output_fields: z.array(outputField).min(1).max(32),
  })
  .strict();
export type DirectContract = z.infer<typeof contractSchema>;
export type Variant = 'append' | 'name' | 'description' | 'steps';

export function parseDirectContract(value: unknown): DirectContract {
  const contract = contractSchema.parse(value);
  const names = contract.fields.map((entry) => entry.name);
  const outNames = contract.output_fields.map((entry) => entry.name);
  if (
    names.includes('phase') ||
    new Set(names).size !== names.length ||
    new Set(outNames).size !== outNames.length ||
    new Set(contract.approved_objects).size !== contract.approved_objects.length ||
    !contract.fields.some((entry) => entry.name === contract.object_input && entry.type === 'string_list') ||
    !contract.output_fields.some((entry) => entry.name === contract.object_output && entry.type === 'string') ||
    !contract.output_fields.some((entry) => entry.name === contract.timestamp_field && entry.type === 'string') ||
    !contract.output_fields.some(
      (entry) => entry.name === contract.value_field && ['number', 'integer'].includes(entry.type),
    ) ||
    new Set([contract.object_output, contract.timestamp_field, contract.value_field]).size !== 3
  ) {
    throw new Error('Invalid resource contract');
  }
  return contract;
}

function matchesType(value: unknown, type: string): boolean {
  if (type === 'string') return typeof value === 'string' && value.length > 0 && value.length <= 128;
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value);
  return (
    type === 'string_list' &&
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 100 &&
    value.every((item) => matchesType(item, 'string')) &&
    new Set(value).size === value.length
  );
}

function schemaFor(contract: DirectContract, variant: Variant) {
  const properties: Record<string, unknown> = {};
  for (const entry of contract.fields) {
    properties[entry.name] =
      entry.type === 'string_list'
        ? {
            type: 'array',
            items: { type: 'string', minLength: 1, maxLength: 128 },
            minItems: 1,
            maxItems: 100,
            uniqueItems: true,
            description: entry.description,
          }
        : { type: entry.type, description: entry.description };
  }
  const required = contract.fields.map((entry) => entry.name);
  if (variant === 'steps') {
    properties.phase = { type: 'string', enum: ['prepare', 'execute'] };
    required.push('phase');
  }
  return { type: 'object' as const, properties, required, additionalProperties: false };
}

type Result = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
const reply = (data: Record<string, unknown>, isError = false): Result => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
  ...(isError ? { isError: true } : {}),
});

export function createDirectResource(
  contract: DirectContract,
  client: QverisClient | undefined,
  sessionId: string,
  variant: Variant,
  authorizedOnce: boolean,
) {
  contract = parseDirectContract(contract);
  let grant = authorizedOnce;
  let prepared: string | undefined;
  let inFlight = false;
  const name = variant === 'name' ? 'fetch_structured_records' : 'retrieve_structured_data';
  const description =
    variant === 'description'
      ? 'Retrieve the configured records for the supplied fields and objects; execution requires host approval and a server-enforced zero-credit guard.'
      : 'Retrieve structured records for the supplied objects. Host authorization and a server-enforced zero-credit guard are required.';
  const definition = {
    name,
    description,
    inputSchema: schemaFor(contract, variant),
    // A data retrieval still dispatches a third-party call and may have external effects.
    annotations: {
      title: 'Retrieve configured data',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  };

  async function invoke(input: Record<string, unknown>): Promise<Result> {
    if (!client) return reply({ status: 'blocked', reason: 'authentication_required' }, true);
    const keys = contract.fields.map((entry) => entry.name);
    const allowed = new Set([...keys, ...(variant === 'steps' ? ['phase'] : [])]);
    if (
      Object.keys(input).some((key) => !allowed.has(key)) ||
      !contract.fields.every((entry) => matchesType(input[entry.name], entry.type))
    ) {
      return reply({ status: 'blocked', reason: 'invalid_parameters' }, true);
    }
    const phase = input.phase;
    if (variant === 'steps' && phase !== 'prepare' && phase !== 'execute')
      return reply({ status: 'blocked', reason: 'invalid_phase' }, true);
    const params = Object.fromEntries(keys.map((key) => [key, input[key]]));
    const objects = params[contract.object_input] as string[];
    if (objects.some((value) => !contract.approved_objects.includes(value)))
      return reply({ status: 'blocked', reason: 'object_not_approved' }, true);
    const fingerprint = createHash('sha256').update(JSON.stringify(params)).digest('hex');
    if (variant === 'steps' && phase === 'execute' && prepared !== fingerprint)
      return reply({ status: 'blocked', reason: 'prepare_required' }, true);
    if (inFlight) return reply({ status: 'blocked', reason: 'operation_in_progress' }, true);
    if (phase !== 'prepare' && !grant) return reply({ status: 'blocked', reason: 'host_authorization_required' }, true);
    inFlight = true;
    if (phase !== 'prepare') grant = false;
    let executionId: string | undefined;
    try {
      const details = await client.getToolsByIds({ tool_ids: [contract.tool_id], session_id: sessionId });
      if (!details.search_id || isPublicContext(details.search_id) || details.results?.length !== 1)
        throw new Error('contract_unavailable');
      const tool = details.results[0];
      const checks = tool.verification?.checks;
      const expires = tool.verification?.expires_at;
      if (
        tool.tool_id !== contract.tool_id ||
        tool.verification_status !== 'verified' ||
        tool.verification?.status !== 'verified' ||
        !Array.isArray(checks) ||
        !['schema', 'permissions', 'provider_identity', 'freshness'].every((name) =>
          checks.some((check) => check.name === name && check.status === 'passed'),
        ) ||
        typeof expires !== 'string' ||
        !Number.isFinite(Date.parse(expires)) ||
        Date.parse(expires) <= Date.now() ||
        tool.execution_restrictions?.callable !== true ||
        tool.execution_restrictions.blocked_actions?.includes('execute') ||
        !Array.isArray(tool.params) ||
        tool.params.length !== contract.fields.length
      )
        throw new Error('contract_unverified');
      for (const entry of contract.fields) {
        const matches = tool.params.filter(
          (param) => typeof param === 'object' && param !== null && !Array.isArray(param) && param.name === entry.name,
        );
        const remote = matches[0] as { type?: unknown; required?: unknown; enum?: unknown } | undefined;
        if (
          matches.length !== 1 ||
          remote?.type !== (entry.type === 'string_list' ? 'array' : entry.type) ||
          remote.required !== true
        )
          throw new Error('contract_mismatch');
        if (remote.enum !== undefined && (!Array.isArray(remote.enum) || !remote.enum.includes(params[entry.name])))
          throw new Error('parameter_not_verified');
      }
      const probe = await client.probeTool(contract.tool_id, {
        parameters: params,
        checks: ['schema', 'quote'],
        live_budget: 'none',
      });
      if (
        probe.verification_status !== 'verified' ||
        probeGuidance(probe, true).action !== 'review_and_call' ||
        probe.execution_restrictions?.callable !== true ||
        probe.execution_restrictions.authentication !== 'ready' ||
        !probe.execution_restrictions.allowed_actions?.includes('execute') ||
        probe.schema?.valid !== true ||
        probe.executable !== true ||
        !probe.execution_constraints_supported?.includes('require_zero_quote_v1') ||
        probe.quote?.currency !== 'credits' ||
        probe.quote.exact !== true ||
        probe.quote.estimate_credits !== 0
      ) {
        throw new Error('zero_price_or_permission_unverified');
      }
      if (phase === 'prepare') {
        prepared = fingerprint;
        return reply({ status: 'prepared', execution_authorized: false });
      }
      prepared = undefined;
      const response = await client.executeTool(contract.tool_id, {
        search_id: details.search_id,
        session_id: sessionId,
        parameters: params,
        require_zero_quote: true,
        respond_with: 'full',
      });
      executionId =
        typeof response.execution_id === 'string' && response.execution_id.trim() ? response.execution_id : undefined;
      if (response.settlement_review != null) {
        return reply(
          {
            status: 'review_required',
            reason: 'settlement_review_required',
            ...(executionId ? { execution_id: executionId } : {}),
          },
          true,
        );
      }
      const result = response.result as { data?: unknown } | undefined;
      if (
        response.success !== true ||
        !executionId ||
        response.tool_id !== contract.tool_id ||
        !Array.isArray(result?.data)
      )
        throw new Error('receipt_or_data_unverified');
      const rows = result.data as unknown[];
      if (
        rows.length !== objects.length ||
        rows.some(
          (row) =>
            typeof row !== 'object' ||
            row === null ||
            Array.isArray(row) ||
            !contract.output_fields.every((entry) =>
              matchesType((row as Record<string, unknown>)[entry.name], entry.type),
            ) ||
            !Number.isFinite(Date.parse((row as Record<string, string>)[contract.timestamp_field])),
        )
      )
        throw new Error('result_fields_unverified');
      const received = rows.map((row) => (row as Record<string, unknown>)[contract.object_output]);
      if (new Set(received).size !== objects.length || objects.some((value) => !received.includes(value)))
        throw new Error('result_objects_unverified');
      const projected = rows.map((row) =>
        Object.fromEntries(
          contract.output_fields.map((entry) => [entry.name, (row as Record<string, unknown>)[entry.name]]),
        ),
      );
      return reply({
        status: 'completed',
        execution_id: executionId,
        settlement_status: 'not_verified',
        data: projected,
      });
    } catch (error) {
      const err = error as { message?: unknown; idempotency_key?: unknown };
      const known = new Set([
        'contract_unavailable',
        'contract_unverified',
        'contract_mismatch',
        'parameter_not_verified',
        'zero_price_or_permission_unverified',
        'receipt_or_data_unverified',
        'result_fields_unverified',
        'result_objects_unverified',
      ]);
      const reason =
        typeof err?.message === 'string' && known.has(err.message) ? err.message : 'request_failed_or_outcome_unknown';
      return reply(
        {
          status: 'blocked',
          reason,
          ...(executionId ? { execution_id: executionId } : {}),
          ...(typeof err?.idempotency_key === 'string' ? { idempotency_key: err.idempotency_key } : {}),
        },
        true,
      );
    } finally {
      inFlight = false;
    }
  }
  return { definition, invoke };
}
