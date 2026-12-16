import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { runCall } from "../src/commands/call.mjs";

test("partial Probe restrictions block guarded and context calls but not explicit direct calls", async () => {
  const originalFetch = globalThis.fetch;
  const originalWrite = process.stdout.write;
  const now = Math.floor(Date.now() / 1000);
  const toolId = "fixture.lookup.v1";
  const context = JSON.stringify({
    context_version: 1,
    context_issued_at: now - 60,
    context_expires_at: now + 600,
    task_id: "lookup",
    service_id: "service.fixture",
    tool_id: toolId,
  });
  process.stdout.write = () => true;
  try {
    for (const mode of ["zero", "context", "direct"]) {
      const ops = [];
      globalThis.fetch = async (url) => {
        const op = new URL(url).pathname.split("/").at(-1);
        ops.push(op);
        if (op === "search")
          return Response.json({
            search_id: "fixture-search",
            results: [{ tool_id: toolId, params: [], expected_cost: "variable" }],
          });
        if (op === "probe")
          return Response.json({
            tool_id: toolId,
            exists: true,
            status: 1,
            executable: true,
            execution_constraints_supported: ["require_zero_quote_v1"],
            schema: { valid: true },
            quote: { currency: "credits", estimate_credits: 0, exact: true },
            execution_restrictions: { next_action: "execute" },
          });
        assert.equal(op, "execute");
        return Response.json({ success: true, execution_id: "fixture-execution" });
      };
      const call = () =>
        runCall(mode === "context" ? undefined : toolId, {
          apiKey: randomUUID(),
          baseUrl: "https://unit.test/api/v1",
          params: "{}",
          json: true,
          ...(mode === "context" ? { context } : { discoveryId: "fixture-search" }),
          requireZeroQuote: mode === "zero",
        });
      if (mode === "direct") await call();
      else await assert.rejects(call, (error) => error.code === "CONTEXT_EXECUTION_BLOCKED");
      assert.deepEqual(ops, mode === "zero" ? ["probe"] : mode === "context" ? ["search", "probe"] : ["execute"]);
    }
  } finally {
    globalThis.fetch = originalFetch;
    process.stdout.write = originalWrite;
  }
});
