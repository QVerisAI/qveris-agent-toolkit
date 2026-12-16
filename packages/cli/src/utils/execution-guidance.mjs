import { isPublicDiscoveryContext } from "../client/public-discovery.mjs";

const DENIED = new Set(["tool_unavailable", "tool_disabled", "region_restricted"]);
const AUTH_ACTIONS = new Map([
  [
    "insufficient_scope",
    [
      "request_qveris_execute_scope",
      "Use a QVeris credential with execution scope; provider sign-in will not fix this.",
    ],
  ],
  [
    "oauth2_signin_required",
    [
      "sign_in_to_provider",
      "This tool requires provider sign-in. This CLI does not initiate it; continue in a QVeris client that supports that provider connection or select another capability.",
    ],
  ],
  [
    "delegation_budget_not_supported",
    [
      "change_delegation_or_select_provider",
      "Use an authorized credential with a supported budget policy or choose another capability; signing in again does not fix this budget.",
    ],
  ],
]);

function guidance(action, reason, message, extra = {}) {
  return { action, reason, message, automatic: false, ...extra };
}

export function publicExecutionGuidance(response, explicit = false) {
  if (
    !explicit &&
    !isPublicDiscoveryContext(response?.search_id) &&
    !response?.contract_features?.includes?.("public-readonly-v1")
  )
    return null;
  return guidance(
    "connect_qveris_execution",
    "public_readonly",
    "This QVeris public session supports only Discover and Inspect. This is not a provider login requirement. On the same endpoint, use qveris auth login or a privately configured key, then run qveris inspect <tool-id> without --public-read-only or a public discovery ID. Keep the selected tool and inputs; review any required quote before Call.",
    { allowed_actions: ["discover", "inspect"] },
  );
}

export function catalogExecutionProhibited(tool, { ignoreTechnical = false } = {}) {
  const r = tool?.execution_restrictions;
  return (
    r?.eligibility === "restricted" ||
    r?.license === "restricted" ||
    r?.commercial_use === "prohibited" ||
    r?.region_status === "blocked" ||
    r?.authentication === "blocked" ||
    (!ignoreTechnical && r?.technical === "blocked")
  );
}

export function catalogExecutionGuidance(tool) {
  const r = tool?.execution_restrictions;
  if (catalogExecutionProhibited(tool) || r?.next_action === "switch_provider")
    return guidance(
      "select_allowed_provider",
      "catalog_execution_prohibited",
      "The catalog reports an explicit execution restriction. Do not Call this selection.",
    );
  const executableAdvice = ["execute", "call", "review_and_call"].includes(tool?.execution_guidance?.action);
  const conflicts =
    r?.callable === false ||
    r?.blocked_actions?.includes?.("execute") ||
    (Array.isArray(r?.allowed_actions) && !r.allowed_actions.includes("execute")) ||
    r?.authentication === "required" ||
    ["confirm_budget", "authorize", "recharge", "change_execution_context"].includes(r?.next_action) ||
    r?.eligibility === "required" ||
    r?.license === "required";
  if (executableAdvice && conflicts)
    return guidance(
      "stop_and_review_preflight",
      "conflicting_catalog_guidance",
      "The execution advice conflicts with current restrictions. Resolve the restriction before any Call.",
    );
  return null;
}

export function hasInvalidExecutionEvidence(evidence, requestedToolId) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return true;
  const r = evidence.execution_restrictions;
  return (
    (evidence.tool_id != null &&
      (typeof evidence.tool_id !== "string" ||
        !evidence.tool_id.trim() ||
        (requestedToolId !== undefined && evidence.tool_id !== requestedToolId))) ||
    (r != null && (typeof r !== "object" || Array.isArray(r))) ||
    (r?.allowed_actions != null &&
      (!Array.isArray(r.allowed_actions) || r.allowed_actions.some((action) => typeof action !== "string"))) ||
    (r?.blocked_actions != null &&
      (!Array.isArray(r.blocked_actions) || r.blocked_actions.some((action) => typeof action !== "string"))) ||
    (evidence.schema?.violations != null && !Array.isArray(evidence.schema.violations)) ||
    (evidence.execution_constraints_supported != null &&
      (!Array.isArray(evidence.execution_constraints_supported) ||
        evidence.execution_constraints_supported.some((value) => typeof value !== "string")))
  );
}

export function hasInvalidProbeEvidence(probe, requestedToolId) {
  const restrictions = probe?.execution_restrictions;
  return (
    hasInvalidExecutionEvidence(probe, requestedToolId) ||
    (restrictions !== undefined &&
      (restrictions === null ||
        typeof restrictions !== "object" ||
        Array.isArray(restrictions) ||
        typeof restrictions.callable !== "boolean"))
  );
}

export function probeExecutionGuidance(probe, { requireQuote = false, requestedToolId } = {}) {
  const advice = probeExecutionGuidanceWithoutResolutionNote(probe, { requireQuote, requestedToolId });
  const schema = probe?.schema;
  const names = schema?.unverified_parameters;
  if (
    schema?.valid === true &&
    (schema.violations == null || (Array.isArray(schema.violations) && schema.violations.length === 0)) &&
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((name) => typeof name === "string" && name.trim())
  ) {
    return {
      ...advice,
      message: `${advice.message} Structure validation only; the listed parameters remain unverified. Any declared object resolution must complete during execution.`,
    };
  }
  return advice;
}

function probeExecutionGuidanceWithoutResolutionNote(probe, { requireQuote = false, requestedToolId } = {}) {
  const r = probe?.execution_restrictions;
  const reason = probe?.reason;
  const auth = AUTH_ACTIONS.get(reason);
  if (
    probe?.exists === false ||
    DENIED.has(reason) ||
    catalogExecutionProhibited(probe, { ignoreTechnical: reason === "realtime_unavailable" })
  ) {
    return guidance(
      "select_allowed_provider",
      DENIED.has(reason) ? reason : "execution_prohibited",
      "Current execution is unavailable or prohibited for this selection. Do not Call it.",
    );
  }
  if (auth) return guidance(auth[0], reason, auth[1]);
  if (reason === "realtime_unavailable")
    return guidance(
      "retry_probe_once_or_select_provider",
      reason,
      "The tool is temporarily unavailable. Retry the read-only Probe at most once or choose another capability.",
    );
  if (hasInvalidProbeEvidence(probe, requestedToolId))
    return guidance(
      "stop_and_review_preflight",
      "conflicting_or_malformed_probe",
      "Current preflight identity or restriction evidence is inconsistent. Do not Call until it is resolved.",
    );
  if (
    probe?.schema?.valid === false &&
    (["inspect", "refresh_contract"].includes(probe?.recovery?.next_action) ||
      [
        "parameter_contract_unavailable",
        "invalid_capability",
        "parameter_contract_conflict",
        "dictionary_contract_conflict",
        "dictionary_contract_invalid",
        "dictionary_contract_unsupported",
      ].includes(reason) ||
      (Array.isArray(probe.schema.violations) &&
        probe.schema.violations.some((v) =>
          [
            "parameter_contract_unavailable",
            "invalid_capability",
            "parameter_contract_conflict",
            "dictionary_contract_conflict",
            "dictionary_contract_invalid",
            "dictionary_contract_unsupported",
          ].includes(v?.type),
        )))
  )
    return guidance(
      "inspect",
      "contract_refresh_required",
      "Inspect the current contract. Do not guess input values or execute.",
    );
  if (probe?.schema?.valid === false)
    return guidance("correct_parameters", "invalid_parameters", "Correct the current inputs before a new Probe.");
  const actions = [r?.next_action, probe?.recovery?.next_action].filter((value) => value !== undefined);
  const next = r?.next_action;
  const corrective =
    r?.callable === false &&
    ["confirm_budget", "recharge", "inspect", "refresh_contract"].includes(next) &&
    (probe?.recovery?.next_action == null || probe.recovery.next_action === next) &&
    (!Array.isArray(r.allowed_actions) || r.allowed_actions.includes(next === "refresh_contract" ? "inspect" : next)) &&
    !r.blocked_actions?.includes?.(next === "refresh_contract" ? "inspect" : next);
  if (
    r?.authentication === "required" ||
    r?.eligibility === "required" ||
    r?.license === "required" ||
    actions.includes("authorize") ||
    (!corrective &&
      (r?.blocked_actions?.includes?.("execute") ||
        (Array.isArray(r?.allowed_actions) && !r.allowed_actions.includes("execute")))) ||
    (!corrective &&
      !actions.includes("recharge") &&
      ((r?.callable === false && r?.next_action !== "confirm_budget") || probe?.executable === false))
  )
    return guidance(
      "stop_and_review_preflight",
      "execution_restriction_requires_review",
      "Resolve the current execution or authorization restriction before reviewing the budget or making a Call.",
    );
  if (corrective && (next === "inspect" || next === "refresh_contract"))
    return guidance("inspect", "contract_refresh_required", "Inspect the current contract before making a Call.");
  if (actions.includes("recharge"))
    return guidance(
      "add_credits",
      "insufficient_credits",
      "The current preflight requires additional credits before Call.",
    );
  if (actions.includes("switch_provider"))
    return guidance(
      "select_allowed_provider",
      "execution_not_admitted",
      "Current guidance recommends another provider. Do not Call this selection.",
    );
  const quote = probe?.quote;
  const usableQuote =
    quote?.currency === "credits" &&
    typeof quote.estimate_credits === "number" &&
    Number.isFinite(quote.estimate_credits) &&
    quote.estimate_credits >= 0 &&
    typeof quote.exact === "boolean";
  if (actions.includes("confirm_budget"))
    return guidance(
      "confirm_budget",
      "quote_or_budget_confirmation_required",
      "A quote is not a spending cap. If a hard limit applies, stop and use a server-enforced credit budget or a supported zero-quote guard; otherwise review current costs and authorization.",
    );
  const conflicting =
    probe?.executable === false ||
    (probe?.status !== undefined && probe.status !== 1) ||
    Boolean(reason) ||
    (probe?.schema?.violations != null &&
      (!Array.isArray(probe.schema.violations) || probe.schema.violations.length > 0)) ||
    r?.callable === false ||
    r?.blocked_actions?.includes?.("execute") ||
    r?.authentication === "required" ||
    r?.eligibility === "required" ||
    r?.license === "required" ||
    (Array.isArray(r?.allowed_actions) && !r.allowed_actions.includes("execute")) ||
    actions.some((action) => action !== "execute");
  if ((requireQuote && !usableQuote) || (quote != null && (!usableQuote || quote.exact === false))) {
    if (conflicting)
      return guidance(
        "stop_and_review_preflight",
        "execution_guidance_unresolved",
        "Current preflight did not confirm execution. Review the latest evidence or select another capability; do not loop through Inspect, Probe or login.",
      );
    return guidance(
      "confirm_budget",
      "quote_or_budget_confirmation_required",
      "A quote is not a spending cap. If a hard limit applies, stop and use a server-enforced credit budget or a supported zero-quote guard; otherwise review current costs and authorization.",
    );
  }
  if (
    probe?.schema == null &&
    probe?.executable === true &&
    !reason &&
    (probe.status === undefined || probe.status === 1) &&
    !conflicting &&
    usableQuote &&
    quote?.exact === true &&
    r?.callable === true &&
    r.next_action === "execute"
  )
    return guidance(
      "review_and_call",
      "schema_not_checked",
      "Price only; inputs were not checked. If you know the current inputs and cost is authorized, Call directly. Probe schema only if needed.",
    );
  if (
    probe?.executable === true &&
    (probe.status === undefined || probe.status === 1) &&
    probe.schema?.valid === true &&
    !probe.schema.violations?.length &&
    !conflicting &&
    !reason
  )
    return guidance(
      "review_and_call",
      "execution_preflight_ready",
      "Call once only after the current input and cost requirements are met.",
    );
  return guidance(
    "stop_and_review_preflight",
    "execution_guidance_unresolved",
    "Current preflight did not confirm execution. Review the latest evidence or select another capability; do not loop through Inspect, Probe or login.",
  );
}

export function withCatalogExecutionGuidance(response, publicReadOnly) {
  const publicGuidance = publicExecutionGuidance(response, publicReadOnly);
  if (!Array.isArray(response?.results)) return response;
  return {
    ...response,
    ...(publicGuidance && { execution_guidance: publicGuidance }),
    results: response.results.map((tool) => {
      const advice =
        !publicGuidance || tool?.execution_restrictions?.next_action === "switch_provider"
          ? catalogExecutionGuidance(tool)
          : null;
      const publicConflict =
        publicGuidance && ["execute", "call", "review_and_call"].includes(tool?.execution_guidance?.action);
      return advice
        ? { ...tool, execution_guidance: advice }
        : publicConflict
          ? { ...tool, execution_guidance: publicGuidance }
          : tool;
    }),
  };
}
