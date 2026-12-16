import {
  createAuthorizationContextCredentialProvider,
  resolveApiKey,
  resolveAuthorizationContextId,
} from "../client/auth.mjs";
import {
  callTool,
  discoverTools,
  getCreditsLedger,
  getUsageHistory,
  inspectToolsByIds,
  probeTool,
  resolveApiBaseUrl,
  unwrapApiResponse,
} from "../client/api.mjs";
import { resolveToolId, getSessionDiscoveryId, readSessionForContext, readSession } from "../session/session.mjs";
import { authorizationContextForPublicDiscovery } from "../auth/context.mjs";
import { isPublicDiscoveryContext } from "../client/public-discovery.mjs";
import { resolveParams } from "../utils/params.mjs";
import { formatCallResult } from "../output/formatter.mjs";
import { outputJson } from "../output/json.mjs";
import { createSpinner } from "../output/spinner.mjs";
import { generateSnippet } from "../output/codegen.mjs";
import { CliError } from "../errors/handler.mjs";
import { bold, dim, cyan } from "../output/colors.mjs";
import { buildContextDiscoveryQuery, resolveInstallContext } from "../utils/install-context.mjs";
import { analyzeParameterSchema, validateParameters } from "../utils/tool-contract.mjs";
import {
  catalogExecutionProhibited,
  hasInvalidProbeEvidence,
  probeExecutionGuidance,
} from "../utils/execution-guidance.mjs";
import { classifyPricing, validateQuote } from "../utils/pricing-policy.mjs";

// Smart max_response_size defaults:
//   --max-size N   → user explicit override (highest priority)
//   --json         → 20480 (agent/LLM scenario, matches MCP server)
//   non-TTY        → 20480 (piped/scripted, likely agent)
//   TTY            → 4096  (human terminal, auto-truncate large results)
const MAX_SIZE_TTY = 4096;
const MAX_SIZE_AGENT = 20480;

function resolveMaxSize(flags) {
  if (flags.maxSize !== undefined) {
    const parsed = parseInt(flags.maxSize, 10);
    if (isNaN(parsed)) throw new CliError("API_ERROR", "Invalid --max-size: must be an integer");
    return parsed;
  }
  if (flags.json) return MAX_SIZE_AGENT;
  if (!process.stdout.isTTY) return MAX_SIZE_AGENT;
  return MAX_SIZE_TTY;
}

export async function runCall(idOrIndex, flags) {
  assertContextBudgetSupported(flags.maxCredits);
  const installContext = flags.context ? resolveInstallContext(flags.context) : null;
  if (isPublicDiscoveryContext(flags.discoveryId)) throw new CliError("AUTH_PUBLIC_CONTEXT");
  let apiKey;
  try {
    apiKey = resolveApiKey(flags.apiKey);
  } catch (error) {
    if (
      !installContext &&
      !flags.discoveryId &&
      error?.code === "AUTH_MISSING_KEY" &&
      readSession()?.authorizationContext === authorizationContextForPublicDiscovery()
    ) {
      throw new CliError("AUTH_PUBLIC_CONTEXT");
    }
    throw error;
  }
  const timeoutMs = (parseInt(flags.timeout, 10) || 60) * 1000;
  const maxSize = resolveMaxSize(flags);
  const { baseUrl } = resolveApiBaseUrl({ baseUrlFlag: flags.baseUrl, preferOAuth: apiKey === undefined });

  if (installContext) {
    if (idOrIndex) {
      throw new CliError("CONTEXT_INVALID", "Do not combine a positional tool ID with --context");
    }
    if (flags.discoveryId) {
      throw new CliError("CONTEXT_INVALID", "Do not combine a stored --discovery-id with --context");
    }
    const parameters = resolveParams(flags.params || "{}");
    const authorizationContext = await resolveAuthorizationContextId({ apiKey });
    const contextCredentialProvider = createAuthorizationContextCredentialProvider({
      apiKey,
      authorizationContext,
    });
    const current = await resolveCurrentContextTool({
      apiKey,
      credentialProvider: contextCredentialProvider,
      baseUrl,
      context: installContext,
      parameters,
      timeoutMs,
      flags,
    });
    if (current.discoveryOnly) {
      return outputContextCandidates(current, flags);
    }
    return executeCall({
      apiKey,
      credentialProvider: contextCredentialProvider,
      baseUrl,
      toolId: current.toolId,
      discoveryId: current.discoveryId,
      parameters,
      maxSize,
      timeoutMs,
      flags,
      contextMeta: current.contextMeta,
    });
  }

  const numericIndex = /^\d+$/.test(idOrIndex);
  const usesSessionShortcut = numericIndex || !flags.discoveryId;
  let session = null;
  let credentialProvider;
  if (usesSessionShortcut) {
    const authorizationContext = await resolveAuthorizationContextId({ apiKey });
    credentialProvider = createAuthorizationContextCredentialProvider({ apiKey, authorizationContext });
    const resolvedSession = readSessionForContext({ baseUrl, authorizationContext });
    if (resolvedSession.status === "context_mismatch") {
      if (readSession()?.authorizationContext === authorizationContextForPublicDiscovery()) {
        throw new CliError("AUTH_PUBLIC_CONTEXT");
      }
      throw new CliError(
        "SESSION_EXPIRED",
        "Stored discovery belongs to another API endpoint or authorization context. Run 'qveris discover' again.",
      );
    }
    session = resolvedSession.session;
  }

  const resolved = resolveToolId(idOrIndex, { session });
  if (resolved.requiresAuthentication) throw new CliError("AUTH_PUBLIC_CONTEXT");
  if (numericIndex && !resolved.fromSession) {
    throw new CliError("SESSION_EXPIRED", "No matching discovery index. Run 'qveris discover' first.");
  }
  const toolId = resolved.toolId;
  let discoveryId = flags.discoveryId || null;

  if (!discoveryId && resolved.fromSession && resolved.discoveryId) {
    discoveryId = resolved.discoveryId;
  }
  if (!discoveryId) discoveryId = getSessionDiscoveryId({ session });
  if (isPublicDiscoveryContext(discoveryId)) throw new CliError("AUTH_PUBLIC_CONTEXT");
  if (!discoveryId && /^\d+$/.test(idOrIndex)) {
    throw new CliError("SESSION_EXPIRED", "No discovery ID. Run 'qveris discover' first or pass --discovery-id.");
  }

  const parameters = resolveParams(flags.params || "{}");

  if (flags.dryRun) {
    if (flags.json) {
      outputJson({
        dry_run: true,
        tool_id: toolId,
        discovery_id: discoveryId,
        parameters,
        max_response_size: maxSize,
        ...(flags.respondWith !== undefined && { respond_with: flags.respondWith }),
        ...(flags.model !== undefined && { model: flags.model }),
        ...(flags.requireZeroQuote && { require_zero_quote: true }),
        ...(flags.idempotencyKey !== undefined && { transport: { idempotency_key: flags.idempotencyKey } }),
      });
    } else {
      console.log(`\n  ${bold("Dry run")} -- would send:\n`);
      console.log(`  Tool:         ${cyan(toolId)}`);
      console.log(`  Discovery ID: ${dim(discoveryId)}`);
      console.log(`  Max size:     ${maxSize}`);
      if (flags.respondWith !== undefined) console.log(`  Respond with: ${flags.respondWith}`);
      if (flags.model !== undefined) console.log(`  Model:        ${flags.model}`);
      console.log(`  Parameters:`);
      console.log(
        JSON.stringify(parameters, null, 2)
          .split("\n")
          .map((l) => `    ${l}`)
          .join("\n"),
      );
    }
    return;
  }

  return executeCall({
    apiKey,
    credentialProvider,
    baseUrl,
    toolId,
    discoveryId,
    parameters,
    maxSize,
    timeoutMs,
    flags,
    publicUpgrade: session?.upgradedFromPublic === true,
  });
}

function normalizeToolList(response) {
  if (Array.isArray(response)) return response;
  const tools = response?.results ?? response?.tools;
  return Array.isArray(tools) ? tools : null;
}

function contextError(code, detail, metadata = {}) {
  const error = new CliError(code, detail);
  Object.assign(error, metadata);
  if (error.nextAction === undefined) {
    const safeReadRetry =
      error.retryable === true && ["rediscover", "inspect_again", "probe_again"].includes(error.action);
    error.nextAction = buildNextAction(error.action ?? "review_and_retry", {
      automatic: false,
      requiresUser: !safeReadRetry,
      missingFields: error.missingFields ?? [],
    });
  }
  return error;
}

function buildNextAction(action, { automatic = false, requiresUser = false, missingFields = [], reason } = {}) {
  return {
    action,
    automatic,
    requires_user: requiresUser,
    missing_fields: missingFields,
    ...(reason && { reason }),
  };
}

function candidatesFrom(tools) {
  return tools.slice(0, 10).map((tool) => ({
    tool_id: tool.tool_id,
    ...(tool.name && { name: tool.name }),
    ...(tool.provider_id && { provider_id: tool.provider_id }),
    ...(tool.provider_name && { provider_name: tool.provider_name }),
    ...(tool.expected_cost !== undefined && { expected_cost: tool.expected_cost }),
  }));
}

function decorateFailure(error, metadata = {}) {
  if (!(error instanceof Error)) return error;
  if (error.retryable === undefined) error.retryable = metadata.retryable ?? false;
  if (error.action === undefined) error.action = metadata.action ?? "review_and_retry";
  if (error.missingFields === undefined) error.missingFields = metadata.missingFields ?? [];
  if (error.fallbackAvailable === undefined) error.fallbackAvailable = metadata.fallbackAvailable ?? false;
  if (error.candidates === undefined && metadata.candidates) error.candidates = metadata.candidates;
  if (error.nextAction === undefined) {
    error.nextAction =
      metadata.nextAction ??
      buildNextAction(error.action, {
        automatic: false,
        requiresUser: !error.retryable,
        missingFields: error.missingFields,
      });
  }
  return error;
}

function boundaryActionFor(code) {
  return {
    AUTH_INVALID_KEY: "authenticate",
    AUTH_OAUTH_FAILED: "authenticate",
    PERMISSION_DENIED: "request_permission",
    CREDITS_INSUFFICIENT: "add_credits",
  }[code];
}

function executionIdFrom(value) {
  const direct = value?.execution_id;
  if (typeof direct === "string" && direct.trim()) return direct;
  const enveloped = value?.data?.execution_id;
  return typeof enveloped === "string" && enveloped.trim() ? enveloped : null;
}

function returnedCallRecovery(result) {
  const executionId = executionIdFrom(result);
  if (result?.settlement_review != null) {
    return {
      code: "SETTLEMENT_REVIEW_REQUIRED",
      retryable: false,
      action: "manual_settlement_review",
      missing_fields: [],
      fallback_available: false,
      candidates: [],
      next_action: buildNextAction("manual_settlement_review", {
        requiresUser: true,
        reason: result.settlement_review.reason_code ?? "settlement_review_required",
      }),
    };
  }
  const validSuccess = result?.success === true && executionId;
  if (validSuccess) return null;
  const action = executionId
    ? "reconcile_settlement"
    : result?.idempotency_key
      ? "lookup_execution"
      : "review_settlement";
  return {
    code: result?.success === false ? "PROVIDER_FAILURE" : "API_ERROR",
    retryable: false,
    action,
    missing_fields: [],
    fallback_available: false,
    candidates: [],
    ...(result?.recovery !== undefined && { lookup: result.recovery }),
    next_action: buildNextAction(action, {
      requiresUser: !executionId,
      reason: executionId
        ? result?.success === false
          ? "call_failed_after_submission"
          : "invalid_call_response"
        : result?.idempotency_key
          ? "call_outcome_may_be_unknown"
          : "execution_id_unavailable",
    }),
  };
}

function assertContextBudgetSupported(value) {
  if (value === undefined) return;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw contextError("CONTEXT_INVALID", "--max-credits must be a non-negative number", {
      action: "correct_budget_policy",
      missingFields: ["max_credits"],
    });
  }
  throw contextError(
    "CONTEXT_BUDGET_UNSUPPORTED",
    "--max-credits cannot be enforced for this exact-tool Call; use a server-enforced credit budget or a supported zero-quote guard",
    {
      action: "use_server_enforced_capability_budget",
    },
  );
}

function assertExecutionPolicy(tool, flags) {
  if (catalogExecutionProhibited(tool)) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current catalog reports an explicit execution restriction", {
      action: "select_allowed_provider",
    });
  }
  const warnings = [];
  const deniedRegions = String(flags.denyRegion ?? "")
    .split(",")
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  const region = typeof tool.region === "string" ? tool.region.toUpperCase() : "";
  if (deniedRegions.some((item) => region.split("|").includes(item))) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Tool is prohibited by the requested region policy", {
      action: "select_allowed_provider",
    });
  }
  if (tool.permission_required === true && tool.permission_granted !== true) {
    throw contextError("PERMISSION_DENIED", "Current discovery does not confirm the required permission", {
      action: "grant_permission_or_select_provider",
    });
  }
  if (tool.region_prohibited === true || tool.region_allowed === false) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current discovery reports a regional prohibition", {
      action: "select_allowed_provider",
    });
  }
  const hasSideEffectMetadata =
    typeof tool.dangerous_side_effects === "boolean" ||
    (typeof tool.side_effects === "string" && tool.side_effects.trim().length > 0);
  const dangerous =
    tool.dangerous_side_effects === true ||
    (typeof tool.side_effects === "string" && !["none", "read_only", "read-only"].includes(tool.side_effects));
  if (dangerous && !flags.allowSideEffects) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Dangerous side effects require explicit confirmation", {
      action: "rerun_with_allow_side_effects",
    });
  }
  if (tool.idempotent === false && !flags.allowNonIdempotent) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Non-idempotent execution requires explicit confirmation", {
      action: "rerun_with_allow_non_idempotent",
    });
  }
  if (!hasSideEffectMetadata) {
    warnings.push({ code: "SIDE_EFFECT_METADATA_ABSENT", action: "continued_without_explicit_risk_signal" });
  }
  if (typeof tool.idempotent !== "boolean") {
    warnings.push({ code: "IDEMPOTENCY_METADATA_ABSENT", action: "paid_call_remains_single_submit" });
  }
  return warnings;
}

async function discoverContextCandidates({ apiKey, credentialProvider, baseUrl, context, timeoutMs }) {
  return discoverTools({
    apiKey,
    credentialProvider,
    baseUrl,
    query: [context.taskId, context.serviceId].filter(Boolean).join(" "),
    limit: 100,
    timeoutMs,
  });
}

async function resolveCurrentContextTool({
  apiKey,
  credentialProvider,
  baseUrl,
  context,
  parameters,
  timeoutMs,
  flags,
}) {
  let discovery;
  try {
    discovery = await discoverTools({
      apiKey,
      credentialProvider,
      baseUrl,
      query: buildContextDiscoveryQuery(context),
      limit: 100,
      timeoutMs,
    });
  } catch (error) {
    if (
      error instanceof CliError &&
      ["AUTH_INVALID_KEY", "AUTH_OAUTH_FAILED", "PERMISSION_DENIED", "CREDITS_INSUFFICIENT"].includes(error.code)
    ) {
      throw decorateFailure(error, { action: boundaryActionFor(error.code) });
    }
    const wrapped = contextError("CONTEXT_REDISCOVERY_FAILED", "Current discovery failed before execution", {
      retryable: true,
      action: "rediscover",
    });
    wrapped.cause = error;
    throw wrapped;
  }

  if (typeof discovery?.search_id !== "string" || discovery.search_id.length === 0) {
    throw contextError("CONTEXT_REDISCOVERY_FAILED", "Current discovery did not return a usable search ID", {
      retryable: true,
      action: "rediscover",
    });
  }
  if (isPublicDiscoveryContext(discovery.search_id)) {
    throw contextError("AUTH_PUBLIC_CONTEXT", "Public discovery cannot authorize a context Call", {
      action: "authenticate",
    });
  }

  let discoveryTools = normalizeToolList(discovery);
  if (!discoveryTools) {
    throw contextError("CONTEXT_REDISCOVERY_FAILED", "Current discovery did not return a usable tool list", {
      retryable: true,
      action: "rediscover",
    });
  }
  const discovered = discoveryTools.filter((tool) => tool?.tool_id);
  let candidates = candidatesFrom(discovered);
  if (!context.toolId) {
    const action = candidates.length > 0 ? "select_tool" : "broaden_discovery";
    return {
      discoveryOnly: true,
      discoveryId: discovery.search_id,
      candidates,
      contextMeta: {
        status: "candidates_refreshed",
        stale_input: context.stale,
        warnings: context.warnings,
        action,
      },
    };
  }
  let selected = discovered.find((tool) => tool.tool_id === context.toolId);
  let fallbackFrom;
  let fallbackRediscovered = false;
  if (!selected) {
    let fallbackDiscovery = discovery;
    let fallbackTools = discovered;
    let sameService = fallbackTools.filter(
      (tool) => typeof tool.service_id === "string" && tool.service_id === context.serviceId,
    );
    if (context.serviceId && sameService.length === 0) {
      try {
        fallbackDiscovery = await discoverContextCandidates({
          apiKey,
          credentialProvider,
          baseUrl,
          context,
          timeoutMs,
        });
        const normalizedFallback = normalizeToolList(fallbackDiscovery);
        if (typeof fallbackDiscovery?.search_id !== "string" || !normalizedFallback) {
          throw new Error("malformed fallback discovery");
        }
        fallbackTools = normalizedFallback.filter((tool) => tool?.tool_id);
        sameService = fallbackTools.filter(
          (tool) => typeof tool.service_id === "string" && tool.service_id === context.serviceId,
        );
        fallbackRediscovered = true;
      } catch (error) {
        if (
          error instanceof CliError &&
          ["AUTH_INVALID_KEY", "AUTH_OAUTH_FAILED", "PERMISSION_DENIED", "CREDITS_INSUFFICIENT"].includes(error.code)
        ) {
          throw decorateFailure(error, { action: boundaryActionFor(error.code) });
        }
        const wrapped = contextError("CONTEXT_REDISCOVERY_FAILED", "Service fallback discovery failed", {
          retryable: true,
          action: "rediscover",
        });
        wrapped.cause = error;
        throw wrapped;
      }
    }
    if (sameService.length === 1) {
      selected = sameService[0];
      fallbackFrom = context.toolId;
      discovery = fallbackDiscovery;
    } else {
      candidates = candidatesFrom(fallbackTools);
      throw contextError(
        "CONTEXT_REDISCOVERY_FAILED",
        "The copied tool ID is not present in current discovery results",
        {
          retryable: false,
          action: candidates.length > 0 ? "select_fallback" : "broaden_discovery",
          fallbackAvailable: candidates.length > 0,
          candidates,
        },
      );
    }
  }

  if (
    typeof discovery.search_id !== "string" ||
    !discovery.search_id ||
    isPublicDiscoveryContext(discovery.search_id)
  ) {
    throw contextError("AUTH_PUBLIC_CONTEXT", "A current authenticated discovery is required for context Call", {
      action: "authenticate",
    });
  }
  const steps = fallbackFrom
    ? fallbackRediscovered
      ? ["discover", "rediscover_service", "fallback"]
      : ["discover", "fallback"]
    : ["discover"];
  const catalogEvidence = [selected];
  let schemaAnalysis = analyzeParameterSchema(selected.params);
  if (!schemaAnalysis.complete) {
    let inspection;
    try {
      inspection = await inspectToolsByIds({
        apiKey,
        credentialProvider,
        baseUrl,
        toolIds: [selected.tool_id],
        discoveryId: discovery.search_id,
        timeoutMs,
      });
    } catch (error) {
      if (
        error instanceof CliError &&
        ["AUTH_INVALID_KEY", "AUTH_OAUTH_FAILED", "PERMISSION_DENIED", "CREDITS_INSUFFICIENT"].includes(error.code)
      ) {
        throw decorateFailure(error, { action: boundaryActionFor(error.code) });
      }
      const wrapped = contextError("CONTEXT_INSPECT_FAILED", "Current inspection failed before execution", {
        retryable: true,
        action: "inspect_again",
      });
      wrapped.cause = error;
      throw wrapped;
    }
    const inspectedTools = normalizeToolList(inspection);
    if (inspection?.search_id != null && inspection.search_id !== discovery.search_id) {
      throw contextError("CONTEXT_INSPECT_FAILED", "Inspection belongs to another discovery context", {
        action: "inspect_again",
      });
    }
    if (!inspectedTools) {
      throw contextError("CONTEXT_INSPECT_FAILED", "Current inspection did not return a usable tool list", {
        retryable: true,
        action: "inspect_again",
      });
    }
    const inspected = inspectedTools.find((tool) => tool?.tool_id === selected.tool_id);
    if (!inspected) {
      throw contextError("CONTEXT_INSPECT_FAILED", "Current inspection did not confirm the copied tool", {
        retryable: true,
        action: "rediscover",
      });
    }
    catalogEvidence.push(inspected);
    selected = { ...selected, ...inspected };
    steps.push("inspect");
    schemaAnalysis = analyzeParameterSchema(selected.params);
  }

  if (schemaAnalysis.complete) {
    const validation = validateParameters(schemaAnalysis.definitions, parameters);
    if (!validation.valid) {
      throw contextError("CONTEXT_PROBE_FAILED", "Parameters do not satisfy the current tool schema", {
        action: "correct_parameters",
        missingFields: validation.missingFields,
        parameterErrors: { unknown: validation.unknown, invalid: validation.invalid },
      });
    }
  }

  const priceEvidence = catalogEvidence.map(classifyPricing);
  const pricing =
    priceEvidence.find((item) => item.requiresQuote) ??
    priceEvidence.find((item) => item.status === "free") ??
    classifyPricing(selected);
  const restrictions = catalogEvidence.map((item) => item.execution_restrictions).filter((item) => item != null);
  if (restrictions.some((item) => typeof item !== "object" || Array.isArray(item))) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current catalog restrictions are malformed", {
      action: "review_preflight",
    });
  }
  const actions = restrictions.map((item) => item.next_action);
  if (actions.includes("switch_provider") || catalogEvidence.some((item) => catalogExecutionProhibited(item))) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Catalog prohibits this selection", {
      action: "select_allowed_provider",
    });
  }
  if (
    actions.includes("authorize") ||
    restrictions.some(
      (item) => item.authentication === "required" || item.eligibility === "required" || item.license === "required",
    ) ||
    catalogEvidence.some((item) => item.permission_required === true && item.permission_granted !== true)
  ) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Resolve authorization before Call", { action: "authorize" });
  }
  if (actions.includes("recharge") || actions.includes("change_execution_context")) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Resolve the current execution context", {
      action: actions.includes("recharge") ? "add_credits" : "change_execution_context",
    });
  }
  if (actions.some((action) => action != null && !["execute", "probe", "confirm_budget"].includes(action))) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current catalog action requires review", {
      action: "review_preflight",
    });
  }
  if (
    restrictions.some((item) => {
      const resolvable = ["probe", "confirm_budget"].includes(item.next_action);
      return (
        (!resolvable &&
          (item.callable === false ||
            item.blocked_actions?.includes?.("execute") ||
            (Array.isArray(item.allowed_actions) && !item.allowed_actions.includes("execute")))) ||
        (item.allowed_actions != null && !Array.isArray(item.allowed_actions)) ||
        (item.blocked_actions != null && !Array.isArray(item.blocked_actions))
      );
    })
  ) {
    throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current catalog restrictions do not permit execution", {
      action: "review_preflight",
    });
  }
  const quoteRequired =
    flags.requireQuote ||
    pricing.requiresQuote ||
    actions.includes("confirm_budget") ||
    (pricing.status === "absent" && actions.includes("probe"));
  const checks = [];
  const requireSchema = !schemaAnalysis.complete || actions.includes("probe");
  if (requireSchema) checks.push("schema");
  if (quoteRequired) checks.push("quote");
  let probe;
  if (checks.length > 0) {
    try {
      probe = await probeTool({
        apiKey,
        credentialProvider,
        baseUrl,
        toolId: selected.tool_id,
        parameters,
        checks,
        liveBudget: "none",
        timeoutMs,
      });
    } catch (error) {
      if (
        error instanceof CliError &&
        ["AUTH_INVALID_KEY", "AUTH_OAUTH_FAILED", "PERMISSION_DENIED", "CREDITS_INSUFFICIENT"].includes(error.code)
      ) {
        throw decorateFailure(error, { action: boundaryActionFor(error.code) });
      }
      const wrapped = contextError("CONTEXT_PROBE_FAILED", "Required preflight failed before execution", {
        retryable: true,
        action: "probe_again",
      });
      wrapped.cause = error;
      throw wrapped;
    }
    steps.push("probe");
  }
  if (probe) {
    const restrictions = probe.execution_restrictions;
    const actions = [restrictions?.next_action, probe.recovery?.next_action];
    const advice = probeExecutionGuidance(probe, { requestedToolId: selected.tool_id });
    if (hasInvalidProbeEvidence(probe, selected.tool_id)) {
      if (probe.schema?.valid === false && probe.schema.violations != null && !Array.isArray(probe.schema.violations)) {
        throw contextError("CONTEXT_PROBE_FAILED", "Current preflight returned malformed schema evidence", {
          action: "review_preflight",
          missingFields: [],
        });
      }
      throw contextError(
        "CONTEXT_EXECUTION_BLOCKED",
        "Current preflight identity or restriction evidence is inconsistent",
        {
          action: "review_preflight",
        },
      );
    }
    if (
      [
        "select_allowed_provider",
        "request_qveris_execute_scope",
        "sign_in_to_provider",
        "change_delegation_or_select_provider",
      ].includes(advice.action) ||
      actions.includes("authorize") ||
      restrictions?.authentication === "required" ||
      restrictions?.eligibility === "required" ||
      restrictions?.license === "required"
    ) {
      throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current preflight does not permit execution", {
        action: advice.action === "review_and_call" ? "review_preflight" : advice.action,
      });
    }
    if (actions.includes("recharge")) {
      throw contextError("CREDITS_INSUFFICIENT", "Current preflight requires additional credits", {
        action: "add_credits",
      });
    }
    if (actions.includes("confirm_budget")) {
      throw contextError(
        "CONTEXT_QUOTE_REQUIRED",
        "Current preflight requires budget authorization. A quote is not a cap; for a hard limit use a server-enforced credit budget or a supported zero-quote guard",
        {
          action: "confirm_budget",
        },
      );
    }
    if (requireSchema && probe.schema?.valid !== true) {
      const violations = Array.isArray(probe.schema?.violations) ? probe.schema.violations : [];
      throw contextError("CONTEXT_PROBE_FAILED", "Current probe did not validate the supplied parameters", {
        action: "correct_parameters",
        missingFields: violations
          .map((item) => item?.param)
          .filter((param) => typeof param === "string" && param.length > 0),
      });
    }
    if (quoteRequired && !validateQuote(probe.quote).valid) {
      throw contextError("CONTEXT_QUOTE_REQUIRED", "Current pricing policy requires a usable quote", {
        retryable: true,
        action: "refresh_quote_or_change_budget_policy",
      });
    }
    if (
      probe.executable !== true ||
      (probe.status !== undefined && probe.status !== 1) ||
      probe.reason ||
      (schemaAnalysis.complete && probe.schema?.valid === false) ||
      (probe.schema?.violations != null &&
        (!Array.isArray(probe.schema.violations) || probe.schema.violations.length > 0)) ||
      actions.some((action) => action != null && action !== "execute")
    ) {
      throw contextError("CONTEXT_EXECUTION_BLOCKED", "Resolve current preflight restrictions before Call", {
        action: advice.action === "review_and_call" ? "review_preflight" : advice.action,
      });
    }
    if (probe.quote?.exact === false) {
      throw contextError("CONTEXT_QUOTE_REQUIRED", "Estimated charges are not a spending cap", {
        action: "confirm_budget",
      });
    }
    if (
      restrictions?.callable === false ||
      restrictions?.blocked_actions?.includes?.("execute") ||
      (Array.isArray(restrictions?.allowed_actions) && !restrictions.allowed_actions.includes("execute"))
    ) {
      throw contextError("CONTEXT_EXECUTION_BLOCKED", "Current preflight does not permit execution", {
        action: advice.action === "review_and_call" ? "review_preflight" : advice.action,
      });
    }
  }
  if (requireSchema && probe?.schema?.valid !== true) {
    const violations = Array.isArray(probe?.schema?.violations) ? probe.schema.violations : [];
    throw contextError("CONTEXT_PROBE_FAILED", "Current probe did not validate the supplied parameters", {
      action: "correct_parameters",
      missingFields: violations
        .map((item) => item?.param)
        .filter((param) => typeof param === "string" && param.length > 0),
    });
  }
  const quoteValidation = quoteRequired ? validateQuote(probe?.quote) : null;
  if (quoteValidation && !quoteValidation.valid) {
    throw contextError("CONTEXT_QUOTE_REQUIRED", "Current pricing policy requires a usable quote", {
      retryable: true,
      action: "refresh_quote_or_change_budget_policy",
    });
  }
  if (pricing.status === "absent" && !quoteRequired && !flags.dryRun && !flags.requireZeroQuote) {
    throw contextError("CONTEXT_QUOTE_REQUIRED", "Pricing is unknown. Review current pricing before executing", {
      action: "confirm_budget",
    });
  }
  const quoteCost = quoteValidation?.amount;
  if (quoteCost > 0 && !flags.dryRun) {
    throw contextError(
      "CONTEXT_QUOTE_REQUIRED",
      "The current context cannot prove authorization for this charge. Review the price and use a direct Call only with applicable authorization",
      {
        action: "review_cost_and_call_direct_with_authorization",
      },
    );
  }

  if (!flags.dryRun) {
    for (const evidence of catalogEvidence) assertExecutionPolicy(evidence, flags);
  }
  const executionWarnings = flags.dryRun ? [] : assertExecutionPolicy(selected, flags);

  const warnings = [...context.warnings, ...executionWarnings];
  if (!quoteRequired && pricing.status === "absent") {
    warnings.push({ code: "PRICE_UNKNOWN", action: "continued_by_policy" });
  }
  return {
    toolId: selected.tool_id,
    discoveryId: discovery.search_id,
    contextMeta: {
      status: "refreshed",
      stale_input: context.stale,
      warnings,
      validation_steps: steps,
      ...(fallbackFrom && { fallback: { from_tool_id: fallbackFrom, to_tool_id: selected.tool_id } }),
      price_status:
        quoteCost !== undefined ? (quoteValidation.exact ? "quoted_exact" : "quoted_estimate") : pricing.status,
    },
  };
}

function outputContextCandidates(current, flags) {
  const hasCandidates = current.candidates.length > 0;
  const action = hasCandidates ? "select_tool" : "broaden_discovery";
  const result = {
    status: "candidates",
    execution_skipped: true,
    discovery_id: current.discoveryId,
    candidates: current.candidates,
    context_handoff: current.contextMeta,
    next_action: buildNextAction(action, {
      requiresUser: hasCandidates,
      ...(!hasCandidates && { reason: "no_candidates" }),
    }),
  };
  if (flags.json) outputJson(result);
  else {
    console.log(`\n  ${bold("Current candidates")} (${current.discoveryId})`);
    for (const candidate of current.candidates) console.log(`  - ${candidate.tool_id}`);
    console.log(
      `\n  ${dim(hasCandidates ? "Select an exact tool_id before execution." : "No current candidates; broaden discovery.")}\n`,
    );
  }
  return result;
}

async function executeCall({
  apiKey,
  credentialProvider,
  baseUrl,
  toolId,
  discoveryId,
  parameters,
  maxSize,
  timeoutMs,
  flags,
  contextMeta,
  publicUpgrade = false,
}) {
  if (flags.dryRun) {
    if (flags.json) {
      outputJson({
        dry_run: true,
        tool_id: toolId,
        discovery_id: discoveryId,
        parameters,
        max_response_size: maxSize,
        ...(flags.respondWith !== undefined && { respond_with: flags.respondWith }),
        ...(flags.model !== undefined && { model: flags.model }),
        ...(flags.idempotencyKey !== undefined && { transport: { idempotency_key: flags.idempotencyKey } }),
        ...(contextMeta && { context_handoff: contextMeta }),
      });
    } else {
      console.log(`\n  ${bold("Dry run")} -- would send:\n`);
      console.log(`  Tool:         ${cyan(toolId)}`);
      console.log(`  Discovery ID: ${dim(discoveryId)}`);
      console.log(`  Max size:     ${maxSize}`);
      if (flags.respondWith !== undefined) console.log(`  Respond with: ${flags.respondWith}`);
      if (flags.model !== undefined) console.log(`  Model:        ${flags.model}`);
      console.log(`  Parameters:`);
      console.log(
        JSON.stringify(parameters, null, 2)
          .split("\n")
          .map((l) => `    ${l}`)
          .join("\n"),
      );
    }
    return;
  }

  if (!flags.json && contextMeta?.warnings?.length) {
    for (const warning of contextMeta.warnings) {
      console.error(`  Warning [${warning.code}]: ${warning.action}`);
    }
  }
  const spinner = flags.json ? { stop() {} } : createSpinner("Calling tool...");
  const enforceZeroQuote = flags.requireZeroQuote === true || contextMeta != null || publicUpgrade;

  let executeStarted = false;
  try {
    if (publicUpgrade) {
      const inspection = await inspectToolsByIds({
        apiKey,
        credentialProvider,
        baseUrl,
        toolIds: [toolId],
        discoveryId,
        timeoutMs,
      });
      const selected = normalizeToolList(inspection)?.find((tool) => tool.tool_id === toolId);
      if (!selected)
        throw new CliError("AUTH_PUBLIC_CONTEXT", "Authenticated Inspect did not confirm the selected tool");
      assertExecutionPolicy(selected, flags);
    }
    if (publicUpgrade || flags.requireZeroQuote) {
      // A single current Probe covers both upgrade and the optional exact-zero guard.
      const quote = await probeTool({
        apiKey,
        credentialProvider,
        baseUrl,
        toolId,
        parameters,
        checks: ["schema", "quote"],
        liveBudget: "none",
        timeoutMs,
      });
      const advice = probeExecutionGuidance(quote, { requireQuote: true, requestedToolId: toolId });
      if (advice.action !== "review_and_call" || quote.schema?.valid !== true) {
        const action = advice.action === "review_and_call" ? "correct_parameters" : advice.action;
        throw contextError(
          advice.action === "confirm_budget" ? "CONTEXT_QUOTE_REQUIRED" : "CONTEXT_EXECUTION_BLOCKED",
          advice.action === "review_and_call" ? "Current Probe did not validate the inputs" : advice.message,
          { action, nextAction: buildNextAction(action, { requiresUser: true, reason: advice.reason }) },
        );
      }
      if (
        (flags.requireZeroQuote || publicUpgrade) &&
        (!Array.isArray(quote.execution_constraints_supported) ||
          !quote.execution_constraints_supported.every((value) => typeof value === "string") ||
          !quote.execution_constraints_supported.includes("require_zero_quote_v1") ||
          quote.quote?.exact !== true ||
          quote.quote.estimate_credits !== 0)
      ) {
        throw new CliError(
          "API_ERROR",
          "Zero-quote Call blocked: executable schema, require_zero_quote_v1 support, and exact zero-credit quote were not confirmed.",
        );
      }
    }
    executeStarted = true;
    const result = await callTool({
      apiKey,
      credentialProvider,
      baseUrl,
      toolId,
      discoveryId,
      parameters,
      maxResponseSize: maxSize,
      respondWith: flags.respondWith,
      model: flags.model,
      requireZeroQuote: enforceZeroQuote,
      idempotencyKey: flags.idempotencyKey,
      timeoutMs,
    });

    spinner.stop();

    const recovery = returnedCallRecovery(result);
    const parameterGuidance =
      !enforceZeroQuote &&
      result?.success === false &&
      result?.error_code === "QVERIS_LOCAL_EMPTY_PATH_PARAMETER" &&
      typeof result.execution_id === "string" &&
      result.execution_id.trim().length > 0 &&
      result.settlement_review == null &&
      result.next_action == null &&
      result.recovery == null
        ? "Check the current request parameters against the current contract; do not copy example values."
        : undefined;
    if (flags.json) {
      outputJson({
        ...result,
        ...(contextMeta && { context_handoff: contextMeta }),
        ...(recovery && { recovery }),
        ...(parameterGuidance && { parameter_guidance: parameterGuidance }),
        next_action: recovery?.next_action ?? buildNextAction("none"),
      });
    } else {
      console.log(formatCallResult(result));
      if (recovery) console.error(`  Action: ${recovery.action}`);
      if (parameterGuidance) console.error(`  Guidance: ${parameterGuidance}`);
      if (result?.idempotency_key) {
        console.error(`  Recovery key: ${result.idempotency_key}`);
        console.error(`  Run: qveris execution lookup ${result.idempotency_key}`);
      }
    }

    if (recovery) process.exitCode = process.exitCode || 1;

    if (flags.codegen && result.success) {
      const snippet = generateSnippet(flags.codegen, {
        baseUrl,
        toolId,
        discoveryId,
        parameters,
        maxResponseSize: maxSize,
        respondWith: flags.respondWith,
        model: flags.model,
      });
      console.log(`\n  ${dim("--- Code snippet (" + flags.codegen + ") ---")}\n`);
      console.log(snippet);
      console.log();
    }
  } catch (err) {
    spinner.stop();
    if (!executeStarted) {
      throw decorateFailure(err, { action: boundaryActionFor(err?.code) ?? "review_preflight" });
    }
    if (["PAYMENT_REVIEW_REQUIRED", "PAYMENT_OUTCOME_UNKNOWN", "ZERO_QUOTE_REVIEW_REQUIRED"].includes(err?.code)) {
      throw decorateFailure(err, { fallbackAvailable: false });
    }
    if (err?.idempotencyKey) {
      err.action = "lookup_execution";
      err.nextAction = buildNextAction("lookup_execution", {
        requiresUser: true,
        reason: err.status === 409 ? "idempotency_key_conflict" : "call_outcome_may_be_unknown",
      });
    }
    if (err?.status === 409 && err?.idempotencyKey) {
      err.retryable = false;
      err.action = "lookup_execution";
      err.fallbackAvailable = false;
      throw decorateFailure(err, { fallbackAvailable: false });
    }
    const executionId = executionIdFrom(err?.responseData);
    if (executionId) {
      const settlement = await reconcileSettlement({
        apiKey,
        credentialProvider,
        baseUrl,
        executionId,
        timeoutMs,
      });
      const settlementFinal = settlement.status === "final";
      const status = settlementFinal ? "settlement_final" : "unknown_settlement";
      const action = settlementFinal ? "review_settlement" : "wait_and_reconcile";
      const reason = settlementFinal ? "settlement_final" : "settlement_not_final";
      const nextAction = buildNextAction(action, {
        automatic: false,
        requiresUser: false,
        reason,
      });
      if (flags.json) {
        const result = {
          success: false,
          status,
          execution_id: executionId,
          ...(err.idempotencyKey && { idempotency_key: err.idempotencyKey }),
          ...(contextMeta && { context_handoff: contextMeta }),
          settlement,
          next_action: nextAction,
        };
        outputJson(result);
        process.exitCode = process.exitCode || err.exitCode || 1;
        return result;
      }
      err.action = action;
      err.nextAction = nextAction;
      err.settlement = settlement;
      throw decorateFailure(err, { fallbackAvailable: false });
    }
    const boundaryAction = boundaryActionFor(err?.code);
    if (boundaryAction) {
      throw decorateFailure(err, {
        retryable: false,
        action: boundaryAction,
        fallbackAvailable: false,
      });
    }
    const rejectedCall = err?.code === "API_ERROR" && err?.status >= 400 && err.status < 500 && err.status !== 408;
    if (rejectedCall && !(err.status === 409 && err.idempotencyKey)) {
      const validationFailure = err.status === 400 || err.status === 422;
      const action = validationFailure ? "correct_parameters" : "review_request";
      err.retryable = false;
      err.action = action;
      err.fallbackAvailable = false;
      err.nextAction = buildNextAction(action, {
        requiresUser: true,
        reason: validationFailure ? "invalid_call_request" : "call_rejected",
      });
      throw decorateFailure(err);
    }
    err.retryable = false;
    const recoveryAction = err.idempotencyKey ? "lookup_execution" : "review_settlement";
    err.action = recoveryAction;
    err.fallbackAvailable = false;
    err.nextAction = buildNextAction(recoveryAction, {
      requiresUser: true,
      reason: err.idempotencyKey
        ? err.status === 409
          ? "idempotency_key_conflict"
          : "call_outcome_may_be_unknown"
        : "execution_id_unavailable",
    });
    throw decorateFailure(err);
  }
}

async function reconcileSettlement({ apiKey, credentialProvider, baseUrl, executionId, timeoutMs }) {
  const result = { status: "unknown", usage_checked: false, ledger_checked: false };
  try {
    const usage = unwrapApiResponse(
      await getUsageHistory({
        apiKey,
        credentialProvider,
        baseUrl,
        query: { execution_id: executionId, page: 1, page_size: 20 },
        timeoutMs,
      }),
    );
    result.usage_checked = true;
    result.usage = Array.isArray(usage?.items) ? usage.items.filter((item) => item?.execution_id === executionId) : [];
  } catch (error) {
    result.usage_error = error?.code ?? "AUDIT_UNAVAILABLE";
  }
  try {
    const ledger = unwrapApiResponse(
      await getCreditsLedger({
        apiKey,
        credentialProvider,
        baseUrl,
        query: { page: 1, page_size: 100 },
        timeoutMs,
      }),
    );
    result.ledger_checked = true;
    result.ledger = Array.isArray(ledger?.items)
      ? ledger.items.filter((item) => item?.execution_id === executionId)
      : [];
  } catch (error) {
    result.ledger_error = error?.code ?? "AUDIT_UNAVAILABLE";
  }
  const usageFinal = result.usage?.some((item) =>
    ["charged", "included", "failed_not_charged", "failed_charged_review"].includes(item?.charge_outcome),
  );
  if ((result.ledger?.length ?? 0) > 0 || usageFinal) result.status = "final";
  return result;
}
