import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  catalogExecutionGuidance,
  probeExecutionGuidance,
  withCatalogExecutionGuidance,
} from "../src/utils/execution-guidance.mjs";

test("preserves explicit corrective actions within blocked execution envelopes", () => {
  for (const [next, expected] of [
    ["confirm_budget", "confirm_budget"],
    ["recharge", "add_credits"],
    ["inspect", "inspect"],
  ]) {
    const probe = {
      executable: true,
      schema: { valid: true },
      quote: { currency: "credits", estimate_credits: 1, exact: false },
      execution_restrictions: {
        callable: false,
        next_action: next,
        blocked_actions: ["execute"],
        allowed_actions: ["discover", "inspect", "probe", next],
      },
      recovery: { next_action: next },
    };
    assert.equal(probeExecutionGuidance(probe, { requireQuote: true }).action, expected);
    assert.equal(
      probeExecutionGuidance(
        { ...probe, execution_restrictions: { ...probe.execution_restrictions, authentication: "required" } },
        { requireQuote: true },
      ).action,
      "stop_and_review_preflight",
    );
  }
});

test("distinguishes a missing legacy restriction envelope from a partial one", () => {
  const base = {
    executable: true,
    status: 1,
    schema: { valid: true },
    quote: { currency: "credits", estimate_credits: 0, exact: true },
  };
  assert.equal(probeExecutionGuidance(base, { requireQuote: true }).action, "review_and_call");
  assert.equal(
    probeExecutionGuidance({ ...base, execution_restrictions: { next_action: "execute" } }, { requireQuote: true })
      .reason,
    "conflicting_or_malformed_probe",
  );
});

test("explicit restrictions take priority over budget confirmation", () => {
  for (const restrictions of [
    { authentication: "required" },
    { callable: false },
    { blocked_actions: ["execute"] },
    { allowed_actions: ["inspect"] },
    { eligibility: "required" },
    { license: "required" },
    { authentication: "required", next_action: "confirm_budget" },
  ]) {
    const probe = {
      executable: true,
      schema: { valid: true },
      execution_restrictions: restrictions,
      quote: { currency: "credits", estimate_credits: 1, exact: false },
    };
    assert.equal(probeExecutionGuidance(probe, { requireQuote: true }).action, "stop_and_review_preflight");
  }
});

test("unverified parameters add conditional execution-time context without changing protection", () => {
  for (const extra of [
    {},
    { execution_restrictions: { callable: false, next_action: "confirm_budget" } },
    { reason: "insufficient_scope" },
    { reason: "region_restricted" },
    { execution_restrictions: { callable: false, blocked_actions: ["execute"], next_action: "execute" } },
  ]) {
    const base = { exists: true, executable: true, status: 1, schema: { valid: true }, ...extra };
    const before = probeExecutionGuidance(base);
    const after = probeExecutionGuidance({ ...base, schema: { valid: true, unverified_parameters: ["fixture"] } });
    assert.equal(after.action, before.action);
    assert.equal(after.reason, before.reason);
    assert.equal(after.automatic, false);
    assert.match(after.message, /structure.*unverified/i);
    assert.match(after.message, /declared.*resolution.*execution/i);
  }
  const base = { executable: true, schema: { valid: true } };
  for (const names of [undefined, null, [], [""], [4]]) {
    assert.deepEqual(
      probeExecutionGuidance({ ...base, schema: { valid: true, unverified_parameters: names } }),
      probeExecutionGuidance(base),
    );
  }
  const conflict = { executable: true, schema: { valid: true, violations: [{ type: "invalid" }] } };
  assert.deepEqual(
    probeExecutionGuidance({ ...conflict, schema: { ...conflict.schema, unverified_parameters: ["fixture"] } }),
    probeExecutionGuidance(conflict),
  );
  assert.equal(probeExecutionGuidance(conflict).action, "stop_and_review_preflight");
});

test("inexact and malformed quotes never make schema-valid preflight ready", () => {
  const base = { exists: true, status: 1, executable: true, schema: { valid: true } };
  for (const quote of [
    { currency: "credits", estimate_credits: 1, exact: false },
    { currency: "credits", exact: true },
  ]) {
    const advice = probeExecutionGuidance({ ...base, quote }, { requireQuote: true });
    assert.equal(advice.action, "confirm_budget");
    assert.equal(advice.automatic, false);
    assert.match(advice.message, /not a spending cap/i);
  }
  assert.equal(
    probeExecutionGuidance(
      { ...base, quote: { currency: "credits", estimate_credits: 1, exact: true } },
      { requireQuote: true },
    ).action,
    "review_and_call",
  );
  assert.equal(probeExecutionGuidance(base).action, "review_and_call");
  assert.equal(
    probeExecutionGuidance(
      { ...base, reason: "insufficient_scope", quote: { currency: "credits", estimate_credits: 1, exact: false } },
      { requireQuote: true },
    ).action,
    "request_qveris_execute_scope",
  );
  assert.equal(
    probeExecutionGuidance(
      {
        ...base,
        execution_restrictions: { callable: false, blocked_actions: ["execute"] },
        quote: { currency: "credits", estimate_credits: 1, exact: false },
      },
      { requireQuote: true },
    ).action,
    "stop_and_review_preflight",
  );
  for (const extra of [
    { executable: false },
    { status: 1002 },
    { reason: "unknown_failure" },
    { schema: { valid: true, violations: [{ type: "conflict" }] } },
  ]) {
    assert.equal(
      probeExecutionGuidance(
        { ...base, ...extra, quote: { currency: "credits", estimate_credits: 1, exact: false } },
        { requireQuote: true },
      ).action,
      "stop_and_review_preflight",
    );
  }
});

test("dynamic quotes are not hard limits and do not trigger repeated Probe advice", () => {
  const advice = probeExecutionGuidance(
    {
      executable: true,
      schema: { valid: true },
      quote: { exact: false, currency: "credits", estimate_credits: 1 },
      execution_restrictions: { callable: false, next_action: "confirm_budget" },
      recovery: { next_action: "confirm_budget" },
    },
    { requireQuote: true },
  );
  assert.equal(advice.action, "confirm_budget");
  assert.match(advice.message, /quote is not a spending cap/i);
  assert.match(advice.message, /server-enforced credit budget/i);
  assert.doesNotMatch(advice.message, /probe|retry/i);
});

test("reports explicit insufficient balance before generic budget confirmation", () => {
  const probe = {
    exists: true,
    executable: true,
    status: 1,
    schema: { valid: true },
    execution_restrictions: { callable: false, next_action: "recharge" },
    recovery: { next_action: "recharge" },
  };
  assert.equal(probeExecutionGuidance(probe).action, "add_credits");
});

const fixture = JSON.parse(readFileSync(new URL("../../../contracts/tool-access-guidance.v1.json", import.meta.url)));
const expected = {
  execute: "review_and_call",
  switch_provider: "select_allowed_provider",
  insufficient_scope: "request_qveris_execute_scope",
  oauth2_signin_required: "sign_in_to_provider",
  delegation_budget_not_supported: "change_delegation_or_select_provider",
  invalid_schema: "correct_parameters",
  unknown_quote: "confirm_budget",
};

test("does not forward execution advice conflicting with budget or authorization restrictions", () => {
  for (const restrictions of [
    { callable: false, blocked_actions: ["execute"] },
    { callable: true, next_action: "confirm_budget" },
    { callable: true, next_action: "authorize" },
    { callable: true, license: "required" },
    { callable: true, allowed_actions: ["discover", "inspect"] },
    { callable: true, authentication: "required" },
  ]) {
    const wire = {
      results: [
        { tool_id: "t", execution_restrictions: restrictions, execution_guidance: { action: "review_and_call" } },
      ],
    };
    const result = withCatalogExecutionGuidance(wire);
    assert.deepEqual(result.results[0].execution_restrictions, restrictions);
    assert.equal(result.results[0].execution_guidance.action, "stop_and_review_preflight");
    const noAdvice = { results: [{ tool_id: "t", execution_restrictions: restrictions }] };
    assert.deepEqual(withCatalogExecutionGuidance(noAdvice), noAdvice);
  }
});

test("public context removes contradictory executable advice", () => {
  const wire = {
    search_id: "pub_fixture",
    results: [{ tool_id: "t", execution_restrictions: {}, execution_guidance: { action: "review_and_call" } }],
  };
  const result = withCatalogExecutionGuidance(wire);
  assert.equal(result.execution_guidance.action, "connect_qveris_execution");
  assert.equal(result.results[0].execution_guidance.action, "connect_qveris_execution");
});

test("source contract reason alone requests a fresh inspection", () => {
  const result = probeExecutionGuidance({ schema: { valid: false }, reason: "parameter_contract_unavailable" });
  assert.equal(result.action, "inspect");
});

test("preflight execution advice cannot override required authorization or budget", () => {
  for (const restriction of [
    { authentication: "required" },
    { eligibility: "required" },
    { license: "required" },
    { blocked_actions: ["execute"] },
  ]) {
    const wire = {
      executable: true,
      schema: { valid: true },
      recovery: { next_action: "execute" },
      execution_restrictions: { callable: true, next_action: "execute", ...restriction },
    };
    assert.equal(probeExecutionGuidance(wire).action, "stop_and_review_preflight");
  }
  const budget = {
    executable: true,
    schema: { valid: true },
    recovery: { next_action: "execute" },
    execution_restrictions: { callable: true, next_action: "confirm_budget" },
  };
  assert.equal(probeExecutionGuidance(budget).action, "confirm_budget");
});

test("catalog hints remain intact without creating an Inspect and Probe chain", () => {
  for (const next_action of ["probe", "confirm_budget", "inspect"]) {
    const wire = {
      search_id: "s",
      results: [{ tool_id: "t", execution_restrictions: { callable: false, next_action } }],
    };
    assert.deepEqual(withCatalogExecutionGuidance(wire), wire);
  }
  assert.equal(
    catalogExecutionGuidance({ execution_restrictions: { license: "restricted" } }).action,
    "select_allowed_provider",
  );
});

test("preserves upstream authorization and budget guidance", () => {
  for (const action of ["authorize", "confirm_budget"]) {
    const wire = {
      results: [
        {
          tool_id: "t",
          execution_restrictions: { callable: false, next_action: action },
          execution_guidance: { action, reason: "fixture" },
        },
      ],
    };
    assert.deepEqual(withCatalogExecutionGuidance(wire), wire);
  }
});

test("both generations of public guidance identify the QVeris boundary and never offer public Call", () => {
  const { feature, context: _context, verification_status, ...restrictions } = fixture.public;
  for (const legacy of [false, true]) {
    const tool = {
      tool_id: fixture.tool_id,
      verification_status,
      execution_restrictions: legacy
        ? { callable: false, authentication: "required", next_action: "authorize" }
        : restrictions,
    };
    const wire = {
      search_id: "pub_example",
      contract_features: ["public-readonly-v1", ...(!legacy ? [feature] : [])],
      results: [tool],
    };
    const result = withCatalogExecutionGuidance(wire);
    assert.equal(result.execution_guidance.action, "connect_qveris_execution");
    assert.deepEqual(result.execution_guidance.allowed_actions, ["discover", "inspect"]);
    assert.match(result.execution_guidance.message, /qveris auth login.*qveris inspect <tool-id>/);
    assert.deepEqual(result.results[0], tool);
  }
});

for (const row of fixture.probe_cases) {
  test(`Website fixture: ${row.name}`, () => {
    const execution_restrictions = { ...row.catalog, callable: row.callable, next_action: row.next_action };
    if (!row.probe) {
      const advice = catalogExecutionGuidance({ execution_restrictions });
      assert.equal(advice?.action, undefined);
      assert.equal(execution_restrictions.next_action, row.next_action);
      return;
    }
    const denied = [
      "insufficient_scope",
      "oauth2_signin_required",
      "delegation_budget_not_supported",
      "tool_unavailable",
    ].includes(row.probe);
    const result = {
      executable: !denied,
      ...(denied && { reason: row.probe }),
      execution_restrictions,
      recovery: { next_action: row.next_action, safe_fixes: row.safe_fix ? [row.safe_fix] : [] },
      schema: { valid: row.probe !== "invalid_schema" },
      quote: { currency: "credits", exact: row.probe !== "unknown_quote", estimate_credits: 0 },
    };
    const advice = probeExecutionGuidance(result, { requireQuote: true });
    assert.equal(advice.action, expected[row.probe] ?? expected[row.next_action]);
    assert.equal(advice.automatic, false);
  });
}

test("contradictory and unknown actions stop without replay and transient failures suggest a bounded read", () => {
  const base = {
    executable: true,
    schema: { valid: true },
    quote: { currency: "credits", exact: true, estimate_credits: 0 },
  };
  assert.equal(probeExecutionGuidance(base).action, "review_and_call");
  for (const action of ["execute", "probe"]) {
    const quoteOnly = {
      ...base,
      schema: undefined,
      recovery: { next_action: action },
      execution_restrictions: { callable: action === "execute", next_action: action },
    };
    const advice = probeExecutionGuidance(quoteOnly);
    assert.equal(advice.action, action === "execute" ? "review_and_call" : "stop_and_review_preflight");
    if (action === "execute") assert.equal(advice.reason, "schema_not_checked");
  }
  for (const extra of [
    { status: 1002 },
    { schema: { valid: true, violations: [{ type: "missing_required" }] } },
    { execution_restrictions: { callable: true, blocked_actions: ["execute"] } },
    { recovery: { next_action: "future_action" } },
    { reason: "future_reason" },
    { executable: false, recovery: { next_action: "execute" } },
  ]) {
    assert.equal(probeExecutionGuidance({ ...base, ...extra }).action, "stop_and_review_preflight");
  }
  assert.equal(
    probeExecutionGuidance({
      executable: false,
      reason: "realtime_unavailable",
      execution_restrictions: { technical: "blocked" },
    }).action,
    "retry_probe_once_or_select_provider",
  );
  assert.equal(
    probeExecutionGuidance({
      executable: false,
      reason: "realtime_unavailable",
      execution_restrictions: { license: "restricted" },
    }).action,
    "select_allowed_provider",
  );
});
