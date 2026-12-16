import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { QverisClient } from '../api/client.js';
import type { BillingRule, ExecutionRestrictions, ProbeResponse } from '../types.js';
import { probeGuidance, isPublicContext, prohibited } from '../execution-guidance.js';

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
const approvedObject = z
  .string()
  .min(1)
  .max(128)
  .refine((value) =>
    Array.from(value).every((character) => {
      const code = character.codePointAt(0) ?? 0;
      return (
        code > 31 &&
        !(code >= 127 && code <= 159) &&
        !(code >= 0x202a && code <= 0x202e) &&
        !(code >= 0x2066 && code <= 0x2069)
      );
    }),
  );
const contractSchema = z
  .object({
    tool_id: z.string().min(1).max(256),
    resource_label: approvedObject,
    read_only_confirmed: z.literal(true),
    fields: z.array(field).min(1).max(16),
    object_input: field.shape.name,
    approved_objects: z.array(approvedObject).min(1).max(100),
    object_output: field.shape.name,
    timestamp_field: field.shape.name,
    value_field: field.shape.name,
    output_fields: z.array(outputField).min(1).max(32),
  })
  .strict();
export type DirectContract = z.infer<typeof contractSchema>;
export type Variant = 'append' | 'name' | 'description' | 'steps';
export type DirectMode = 'guarded-zero' | 'approved-unlimited';
export type DirectApproval = (info: {
  mode: DirectMode;
  resourceLabel: string;
  parameters: Record<string, unknown>;
  unitPrice: number;
  totalPrice: number;
}) => Promise<boolean>;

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

// Legacy preflight may omit tool_id; an explicit echo must identify this resource.
function probeMatchesTool(probe: ProbeResponse, toolId: string): boolean {
  const echoedToolId = (probe as ProbeResponse & { tool_id?: unknown }).tool_id;
  return echoedToolId == null || echoedToolId === toolId;
}

function licenseKnown(restrictions: ExecutionRestrictions | undefined): boolean {
  return (
    restrictions?.callable === true &&
    restrictions.authentication === 'ready' &&
    restrictions.eligibility === 'not_required' &&
    ['not_required', 'approved'].includes(restrictions.license) &&
    restrictions.commercial_use === 'allowed' &&
    restrictions.region_status === 'ready' &&
    restrictions.technical === 'ready' &&
    restrictions.allowed_actions?.includes('execute') === true &&
    !restrictions.blocked_actions?.includes('execute')
  );
}

function fixedUnitPrice(billing: BillingRule | undefined, total: number): number | undefined {
  const price = billing?.price;
  if (
    billing?.metering_mode !== 'call_count' ||
    billing.billing_unit !== 'call' ||
    typeof billing.snapshot_version !== 'string' ||
    !billing.snapshot_version ||
    !Array.isArray(billing.price_breakdown) ||
    billing.price_breakdown.length !== 0 ||
    !Array.isArray(billing.pricing_dimensions) ||
    billing.pricing_dimensions.length !== 0 ||
    billing.minimum_charge_credits !== 0 ||
    price?.per !== 1 ||
    typeof price.amount_credits !== 'number' ||
    !Number.isFinite(price.amount_credits) ||
    !Number.isSafeInteger(price.amount_credits * 1_000_000) ||
    price.amount_credits < 0 ||
    price.amount_credits !== total
  )
    return undefined;
  return price.amount_credits;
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
  mode: DirectMode = 'guarded-zero',
) {
  contract = parseDirectContract(contract);
  let grant = authorizedOnce;
  let prepared: string | undefined;
  let inFlight = false;
  const name = variant === 'name' ? 'fetch_structured_records' : 'retrieve_structured_data';
  const description =
    mode === 'approved-unlimited'
      ? variant === 'description'
        ? 'Exercise price approval for configured records and objects. Execution is blocked until the server can enforce the approved price.'
        : 'Exercise client approval for configured structured data. Execution is blocked without a server-enforced price constraint.'
      : variant === 'description'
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

  async function invoke(input: Record<string, unknown>, approve?: DirectApproval): Promise<Result> {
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
    let dispatchKey: string | undefined;
    try {
      const details = await client.getToolsByIds({ tool_ids: [contract.tool_id], session_id: sessionId });
      if (!details.search_id || isPublicContext(details.search_id) || details.results?.length !== 1)
        throw new Error('contract_unavailable');
      const tool = details.results[0];
      const checks = tool.verification?.checks;
      const requiredChecks = tool.verification?.required_checks;
      const expires = tool.verification?.expires_at;
      const catalogEvidenceCurrent =
        tool.verification_status === 'verified' &&
        tool.verification?.status === 'verified' &&
        Array.isArray(checks) &&
        Array.isArray(requiredChecks) &&
        ['schema', 'authentication', 'permissions', 'provider_identity', 'freshness'].every((name) =>
          requiredChecks.includes(name),
        ) &&
        requiredChecks.every(
          (name) =>
            checks.filter((check) => check.name === name).length === 1 &&
            checks.some((check) => check.name === name && check.status === 'passed'),
        ) &&
        typeof expires === 'string' &&
        Number.isFinite(Date.parse(expires)) &&
        Date.parse(expires) > Date.now();
      if (
        tool.tool_id !== contract.tool_id ||
        tool.execution_restrictions?.callable !== true ||
        prohibited(tool.execution_restrictions) ||
        tool.execution_restrictions.next_action === 'switch_provider' ||
        tool.execution_restrictions.blocked_actions?.includes('execute') ||
        !Array.isArray(tool.params)
      )
        throw new Error('contract_unverified');
      const remoteNames = new Set<string>();
      let legacyContractAdmission = tool.params.length === contract.fields.length;
      for (const param of tool.params) {
        if (!param || typeof param !== 'object' || Array.isArray(param)) throw new Error('contract_mismatch');
        const entry = param as { name?: unknown; required?: unknown };
        if (typeof entry.name !== 'string' || remoteNames.has(entry.name) || typeof entry.required !== 'boolean')
          throw new Error('contract_mismatch');
        remoteNames.add(entry.name);
        if (!entry.required) legacyContractAdmission = false;
        if (entry.required && !keys.includes(entry.name)) throw new Error('contract_mismatch');
      }
      for (const entry of contract.fields) {
        const matches = tool.params.filter(
          (param) => typeof param === 'object' && param !== null && !Array.isArray(param) && param.name === entry.name,
        );
        const remote = matches[0] as
          { type?: unknown; required?: unknown; enum?: unknown; items?: unknown } | undefined;
        if (
          matches.length !== 1 ||
          remote?.type !== (entry.type === 'string_list' ? 'array' : entry.type) ||
          typeof remote.required !== 'boolean'
        )
          throw new Error('contract_mismatch');
        if (remote.enum !== undefined && (!Array.isArray(remote.enum) || !remote.enum.includes(params[entry.name])))
          throw new Error('parameter_not_verified');
        if (mode === 'approved-unlimited' && entry.name === contract.object_input) {
          const items = remote.items as { type?: unknown; enum?: unknown } | undefined;
          if (
            !items ||
            items.type !== 'string' ||
            !Array.isArray(items.enum) ||
            !items.enum.every((value) => typeof value === 'string') ||
            objects.some((value) => !(items.enum as string[]).includes(value))
          )
            throw new Error('authorization_scope_unverified');
        }
      }
      const probe = await client.probeTool(contract.tool_id, {
        parameters: params,
        checks: ['schema', 'quote'],
        live_budget: 'none',
      });
      // A stale catalog endorsement must not prevent this read-only preflight.
      // It still cannot authorize dispatch without independent evidence for all
      // of the facts previously carried by that endorsement.
      if (!catalogEvidenceCurrent || !legacyContractAdmission) {
        return reply(
          {
            status: 'blocked',
            reason: 'contract_unverified',
            probe_response_received: true,
            execution_authorized: false,
            evidence_gaps: [
              ...(!catalogEvidenceCurrent ? ['catalog_evidence_not_current'] : []),
              ...(!legacyContractAdmission ? ['optional_parameter_contract_not_admitted'] : []),
            ],
            next_action: 'review_contract_and_permissions',
          },
          true,
        );
      }
      if (
        probe.verification_status !== 'verified' ||
        !probeMatchesTool(probe, contract.tool_id) ||
        probeGuidance(probe, true).action !== 'review_and_call' ||
        probe.execution_restrictions?.callable !== true ||
        probe.execution_restrictions.authentication !== 'ready' ||
        !probe.execution_restrictions.allowed_actions?.includes('execute') ||
        probe.schema?.valid !== true ||
        probe.executable !== true ||
        probe.quote?.currency !== 'credits' ||
        probe.quote.exact !== true ||
        typeof probe.quote.estimate_credits !== 'number' ||
        !Number.isFinite(probe.quote.estimate_credits) ||
        probe.quote.estimate_credits < 0 ||
        (mode === 'guarded-zero' &&
          (!probe.execution_constraints_supported?.includes('require_zero_quote_v1') ||
            probe.quote.estimate_credits !== 0))
      ) {
        throw new Error('zero_price_or_permission_unverified');
      }
      let unitPrice: number | undefined;
      if (mode === 'approved-unlimited') {
        if (!licenseKnown(tool.execution_restrictions) || !licenseKnown(probe.execution_restrictions)) {
          throw new Error('permission_or_license_unverified');
        }
        unitPrice = fixedUnitPrice(tool.billing_rule, probe.quote.estimate_credits);
        if (unitPrice === undefined) throw new Error('unit_price_unverified');
      }
      if (phase === 'prepare') {
        prepared = fingerprint;
        return reply({ status: 'prepared', execution_authorized: false });
      }
      prepared = undefined;
      const callSearchId = details.search_id;
      if (mode === 'approved-unlimited') {
        if (unitPrice === undefined) throw new Error('unit_price_unverified');
        if (JSON.stringify(params).length > 3000) throw new Error('approval_payload_too_large');
        const approvedContract = JSON.stringify([
          tool.params,
          tool.verification_status,
          tool.verification,
          tool.execution_restrictions,
          tool.billing_rule,
        ]);
        const approvedQuote = JSON.stringify(probe.quote);
        if (
          !approve ||
          !(await approve({
            mode,
            resourceLabel: contract.resource_label,
            parameters: structuredClone(params),
            unitPrice,
            totalPrice: probe.quote.estimate_credits,
          }))
        ) {
          throw new Error('client_approval_required');
        }
        const fresh = await client.getToolsByIds({ tool_ids: [contract.tool_id], session_id: sessionId });
        const freshTool = fresh.results?.[0];
        if (
          !fresh.search_id ||
          isPublicContext(fresh.search_id) ||
          fresh.results?.length !== 1 ||
          typeof expires !== 'string' ||
          Date.parse(expires) <= Date.now() ||
          freshTool?.tool_id !== tool.tool_id ||
          JSON.stringify([
            freshTool.params,
            freshTool.verification_status,
            freshTool.verification,
            freshTool.execution_restrictions,
            freshTool.billing_rule,
          ]) !== approvedContract
        ) {
          throw new Error('contract_or_price_changed');
        }
        const recheck = await client.probeTool(contract.tool_id, {
          parameters: params,
          checks: ['schema', 'quote'],
          live_budget: 'none',
        });
        if (
          recheck.verification_status !== 'verified' ||
          !probeMatchesTool(recheck, contract.tool_id) ||
          probeGuidance(recheck, true).action !== 'review_and_call' ||
          !licenseKnown(recheck.execution_restrictions) ||
          recheck.schema?.valid !== true ||
          recheck.executable !== true ||
          recheck.quote?.currency !== 'credits' ||
          recheck.quote.exact !== true ||
          JSON.stringify(recheck.quote) !== approvedQuote
        ) {
          throw new Error('contract_or_price_changed');
        }
        // Matching quotes do not bind the amount at dispatch. Until the
        // server supports a verified price constraint, this mode is only
        // suitable for exercising the approval flow, never for execution.
        throw new Error('server_enforced_price_required');
      }
      if (JSON.stringify(params).length > 3000) throw new Error('approval_payload_too_large');
      if (
        !approve ||
        !(await approve({
          mode,
          resourceLabel: contract.resource_label,
          parameters: structuredClone(params),
          unitPrice: 0,
          totalPrice: 0,
        }))
      ) {
        throw new Error('client_approval_required');
      }
      if (typeof expires !== 'string' || !Number.isFinite(Date.parse(expires)) || Date.parse(expires) <= Date.now()) {
        throw new Error('catalog_evidence_not_current');
      }
      dispatchKey = randomUUID();
      const response = await client.executeTool(
        contract.tool_id,
        {
          search_id: callSearchId,
          session_id: sessionId,
          parameters: params,
          ...(mode === 'guarded-zero' ? { require_zero_quote: true } : {}),
          respond_with: 'full',
        },
        { idempotencyKey: dispatchKey },
      );
      executionId =
        typeof response.execution_id === 'string' && response.execution_id.trim() ? response.execution_id : undefined;
      if (response.settlement_review != null) {
        return reply(
          {
            status: 'review_required',
            reason: 'settlement_review_required',
            ...(executionId ? { execution_id: executionId } : {}),
            idempotency_key: dispatchKey,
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
      const err = error as { message?: unknown; idempotency_key?: unknown; details?: { execution_id?: unknown } };
      const errorExecutionId = err?.details?.execution_id;
      if (!executionId && typeof errorExecutionId === 'string' && errorExecutionId.length > 0) {
        executionId = errorExecutionId;
      }
      const known = new Set([
        'contract_unavailable',
        'contract_unverified',
        'catalog_evidence_not_current',
        'contract_mismatch',
        'parameter_not_verified',
        'zero_price_or_permission_unverified',
        'unit_price_unverified',
        'permission_or_license_unverified',
        'authorization_scope_unverified',
        'client_approval_required',
        'approval_payload_too_large',
        'contract_or_price_changed',
        'server_enforced_price_required',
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
          ...(dispatchKey ? { idempotency_key: dispatchKey } : {}),
        },
        true,
      );
    } finally {
      inFlight = false;
    }
  }
  return { definition, invoke };
}
