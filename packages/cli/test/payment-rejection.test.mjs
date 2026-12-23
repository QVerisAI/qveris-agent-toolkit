import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { callTool } from "../src/client/api.mjs";
import { runCall } from "../src/commands/call.mjs";

const base = {
  execution_id: "fixture",
  result: { data: {} },
  success: false,
  error_code: "billing_debt",
  reason_code: "legacy_billing_debt",
  dispatch: false,
  outcome_certainty: "not_executed",
  error_message: "private-upstream-text",
  remaining_credits: 123,
};
const modal = {
  status: "failure",
  status_code: -1,
  message: "private-upstream-text",
  error_code: "insufficient_credits",
  reason_code: undefined,
  data: {
    reason: "insufficient_credits",
    outcome_certainty: "not_executed",
    guidance: "private-upstream-text",
    remaining_credits: 123,
  },
};
const cases = [
  ["modal confirmed", modal, "review_billing"],
  ["modal balance conflict", { ...modal, data: { ...modal.data, remaining_credits: 42 } }, "lookup_execution"],
  [
    "modal distinct amount meanings",
    { ...modal, data: { ...modal.data, requested_credits: 1, shortfall_credits: 1 } },
    "review_billing",
  ],
  ["modal fixture code", { ...modal, status_code: 500 }, "review_billing"],
  [
    "legacy missing top evidence",
    { ...modal, error_code: undefined, dispatch: undefined, outcome_certainty: undefined },
    "lookup_execution",
  ],
  [
    "modal contradictory outcome",
    { ...modal, data: { ...modal.data, outcome_certainty: "unknown" } },
    "lookup_execution",
  ],
  ["modal contradictory reason", { ...modal, data: { ...modal.data, reason: "other" } }, "lookup_execution"],
  ["modal hidden dispatch", { ...modal, data: { ...modal.data, dispatch: true } }, "lookup_execution"],
  ["modal settlement", { ...modal, settlement_review: {} }, "lookup_execution"],
  ["debt", {}, "review_billing"],
  ["balance", { error_code: "insufficient_credits", reason_code: undefined }, "review_billing"],
  ["missing", { dispatch: undefined }, "lookup_execution"],
  ["conflict", { dispatch: true }, "lookup_execution"],
  ["unknown", { error_code: "provider_payment" }, "lookup_execution"],
  ["manual", { settlement_review: {} }, "lookup_execution"],
  ["recovery", { recovery: {} }, "lookup_execution"],
  ["data", { result: { data: { secret: 1 } } }, "lookup_execution"],
  ["missing id", { execution_id: "" }, "lookup_execution"],
  ["different outcome", { outcome_certainty: "unknown" }, "lookup_execution"],
  ["conflicting reason", { reason_code: "insufficient_credits" }, "lookup_execution"],
];

test("direct API client and CLI preserve only trusted pre-dispatch payment evidence", async () => {
  const original = globalThis.fetch;
  try {
    for (const [label, changes, action] of cases) {
      for (const mode of ["api", "cli"]) {
        let count = 0;
        globalThis.fetch = async (url) => {
          count++;
          assert.match(String(url), /tools\/execute/);
          return new Response(JSON.stringify({ ...base, ...changes }), { status: 402 });
        };
        const fn =
          mode === "api"
            ? () =>
                callTool({
                  apiKey: randomUUID(),
                  baseUrl: "https://unit.test/api/v1",
                  toolId: "fixture.tool",
                  discoveryId: "fixture",
                  parameters: {},
                })
            : () =>
                runCall("fixture.tool", {
                  apiKey: randomUUID(),
                  baseUrl: "https://unit.test/api/v1",
                  discoveryId: "fixture",
                  params: "{}",
                  json: true,
                });
        await assert.rejects(fn, (error) => {
          assert.equal(error.action, action, `${label}/${mode}`);
          assert.equal(error.retryable, false);
          assert.equal(error.nextAction.automatic, false);
          assert.equal(error.nextAction.requires_user, true);
          assert.equal(error.message.includes("private-upstream"), false);
          assert.equal(error.responseData, undefined);
          if (action === "lookup_execution") assert.equal(typeof error.idempotencyKey, "string");
          else assert.equal(error.dispatch, false);
          return true;
        });
        assert.equal(count, 1, `${label}/${mode}`);
      }
    }
  } finally {
    globalThis.fetch = original;
  }
});
