import assert from "node:assert/strict";
import test from "node:test";

import { formatCallResult, formatDiscoverResult, formatInspectResult } from "../src/output/formatter.mjs";

test("formatters display normalized numeric-string balances", () => {
  const discover = formatDiscoverResult({
    search_id: "s-1",
    total: 1,
    results: [{ tool_id: "t-1", name: "Tool" }],
    remaining_credits: "42.5",
  });
  assert.match(discover, /42\.5 credits remaining/);

  const inspect = formatInspectResult({
    results: [{ tool_id: "t-1", name: "Tool" }],
    remaining_credits: "42.5",
  });
  assert.match(inspect, /42\.5 credits remaining/);

  const call = formatCallResult({ execution_id: "e-1", success: true, remaining_credits: "42.5" });
  assert.match(call, /42\.5 remaining/);
});

test("execution history is not presented as verification", () => {
  const output = formatInspectResult([{ tool_id: "sample", has_last_execution: true }]);
  assert.match(output, /History:/);
  assert.match(output, /has execution history/);
  assert.doesNotMatch(output, /Verified/);
  assert.doesNotMatch(formatInspectResult([{ tool_id: "sample", has_last_execution: false }]), /History:/);
});

function discoverResultWith(categories) {
  return {
    search_id: "s-1",
    total: 1,
    results: [
      {
        tool_id: "provider.tool.retrieve.v1.abc123",
        name: "Sample Tool",
        description: "A sample tool.",
        categories,
      },
    ],
  };
}

test("formatDiscoverResult renders object categories as names, not [object Object]", () => {
  const output = formatDiscoverResult(
    discoverResultWith([
      { slug: "finance", name: "finance", description: "" },
      { slug: "market_data", name: "Market Data", description: "Market Data related tools and APIs." },
      { slug: "slug-only", name: "", description: "" },
    ]),
  );
  assert.ok(!output.includes("[object Object]"));
  assert.ok(output.includes("tags: finance, Market Data, slug-only"));
});

test("formatDiscoverResult renders i18n object names via their string values", () => {
  const output = formatDiscoverResult(
    discoverResultWith([
      { slug: "fx", name: { en: "Foreign Exchange", zh: "外汇" } },
      { slug: "rates", name: { zh: "利率" } },
      { slug: "crypto-fallback", name: {} },
    ]),
  );
  assert.ok(!output.includes("[object Object]"));
  assert.ok(output.includes("tags: Foreign Exchange, 利率, crypto-fallback"));
});

test("formatDiscoverResult still renders string categories", () => {
  const output = formatDiscoverResult(discoverResultWith(["finance", "market-data"]));
  assert.ok(output.includes("tags: finance, market-data"));
});

test("formatDiscoverResult dedupes categories case-insensitively and skips empties", () => {
  const output = formatDiscoverResult(
    discoverResultWith(["Finance", { slug: "finance", name: "finance" }, "", null, "  "]),
  );
  assert.ok(output.includes("tags: Finance\n"));
});

test("formatDiscoverResult omits tags line when categories are missing or empty", () => {
  for (const categories of [undefined, [], "not-an-array"]) {
    const output = formatDiscoverResult(discoverResultWith(categories));
    assert.ok(!output.includes("tags:"));
  }
});

function discoverResultWithTool(tool) {
  return {
    search_id: "s-1",
    total: 1,
    results: [
      {
        tool_id: "provider.tool.retrieve.v1.abc123",
        name: "Sample Tool",
        description: "A sample tool.",
        ...tool,
      },
    ],
  };
}

test("formatDiscoverResult renders why_recommended as a why line", () => {
  const output = formatDiscoverResult(
    discoverResultWithTool({
      why_recommended: "Recommended because it matched both semantic and keyword relevance signals.",
    }),
  );
  assert.ok(output.includes("why: Recommended because it matched both semantic and keyword relevance signals."));
});

test("formatDiscoverResult truncates long why_recommended text", () => {
  const output = formatDiscoverResult(discoverResultWithTool({ why_recommended: "x".repeat(200) }));
  assert.ok(output.includes(`why: ${"x".repeat(160)}...`));
  assert.ok(!output.includes("x".repeat(161)));
});

test("formatDiscoverResult omits why line when why_recommended is missing or empty", () => {
  for (const why_recommended of [undefined, "", null]) {
    const output = formatDiscoverResult(discoverResultWithTool({ why_recommended }));
    assert.ok(!output.includes("why:"));
  }
});

test("formatInspectResult renders object categories as names", () => {
  const output = formatInspectResult([
    {
      tool_id: "provider.tool.retrieve.v1.abc123",
      name: "Sample Tool",
      categories: [{ slug: "market_data", name: "Market Data" }, "forex"],
    },
  ]);
  assert.ok(!output.includes("[object Object]"));
  assert.ok(output.includes("Categories: Market Data, forex"));
});

test("formatInspectResult renders capability lines with coverage tags", () => {
  const output = formatInspectResult([
    {
      tool_id: "provider.tool.retrieve.v1.abc123",
      name: "Sample Tool",
      capabilities: [
        {
          id: "MKT.BARS.ADJUSTED",
          tag: [
            { id: "US", name: "United States", type: "market" },
            { id: "CN", name: "Mainland China", type: "market" },
          ],
        },
        { id: "MKT.BARS.RAW" },
      ],
    },
  ]);
  assert.ok(output.includes("Capability: MKT.BARS.ADJUSTED (US, CN)"));
  assert.ok(output.includes("Capability: MKT.BARS.RAW"));
});

test("formatInspectResult caps capability tag list at 8 entries", () => {
  const tag = Array.from({ length: 11 }, (_, i) => ({ id: `M${i}` }));
  const output = formatInspectResult([{ tool_id: "t.v1", name: "Sample Tool", capabilities: [{ id: "CAP.X", tag }] }]);
  assert.ok(output.includes("Capability: CAP.X (M0, M1, M2, M3, M4, M5, M6, M7, +3 more)"));
});

test("formatInspectResult omits capability lines when missing or malformed", () => {
  for (const capabilities of [undefined, [], "nope", [null, {}, { id: "  " }]]) {
    const output = formatInspectResult([{ tool_id: "t.v1", name: "Sample Tool", capabilities }]);
    assert.ok(!output.includes("Capability:"));
  }
});

test("discover and inspect separate usage rate, unit quantity, and per-call minimum", () => {
  const tool = {
    tool_id: "fixture",
    expected_cost: "1 credits/result",
    billing_rule: {
      metering_mode: "custom_usage",
      billing_unit: "record",
      price: { amount_credits: 0.04, per: 10 },
      minimum_charge_credits: 1,
      description: "1 credits/result",
    },
  };
  for (const output of [formatDiscoverResult({ results: [tool] }), formatInspectResult([tool])]) {
    assert.match(output, /0\.04 credits \/ 10 record/);
    assert.match(output, /minimum 1 credits per call/);
    assert.match(output, /depends on usage/i);
    assert.doesNotMatch(output, /1 credits\/result/);
    assert.doesNotMatch(output, /credits\/result credits/);
  }
});

test("usage pricing with missing or invalid structured details remains explicitly uncertain", () => {
  const tool = {
    tool_id: "fixture",
    expected_cost: "1 credits/result",
    billing_rule: {
      metering_mode: "custom_usage",
      billing_unit: "page",
      price: { amount_credits: 0.04 },
      minimum_charge_credits: null,
    },
  };
  for (const output of [formatDiscoverResult({ results: [tool] }), formatInspectResult([tool])]) {
    assert.match(output, /rate unknown/i);
    assert.match(output, /minimum per call unknown/i);
    assert.match(output, /depends on usage/i);
    assert.doesNotMatch(output, /1 credits\/result/);
  }
});

test("legacy textual expected cost is not given a duplicate unit", () => {
  const output = formatInspectResult([{ tool_id: "fixture", expected_cost: "3.25 credits/result" }]);
  assert.match(output, /Est\. cost:\s+3\.25 credits\/result/);
  assert.doesNotMatch(output, /credits\/result credits/);
});

test("conflicting units and invalid minimum are not presented as a known rate", () => {
  const tool = {
    tool_id: "fixture",
    billing_rule: {
      metering_mode: "custom_usage",
      billing_unit: "page",
      price: { amount_credits: 0.2, per: 1, unit: "image" },
      minimum_charge_credits: -1,
    },
  };
  for (const output of [formatDiscoverResult({ results: [tool] }), formatInspectResult([tool])]) {
    assert.match(output, /rate unknown/i);
    assert.match(output, /minimum per call unknown/i);
    assert.doesNotMatch(output, /0\.2 credits \/ 1 page/);
  }
});

test("multi-dimensional usage pricing flags additional details and does not infer free execution", () => {
  const tool = {
    tool_id: "fixture",
    billing_rule: {
      metering_mode: "custom_usage",
      billing_unit: "page",
      billing_unit_label: {},
      price: { amount_credits: 0, per: 1 },
      minimum_charge_credits: 1,
      pricing_dimensions: [{ name: "image" }],
    },
  };
  for (const output of [formatDiscoverResult({ results: [tool] }), formatInspectResult([tool])]) {
    assert.match(output, /0 credits \/ 1 page/);
    assert.match(output, /minimum 1 credits per call/);
    assert.match(output, /additional pricing details may apply/);
    assert.match(output, /depends on usage/);
    assert.doesNotMatch(output, /\bfree\b/i);
  }
});

test("structured fixed per-call price and an unknown textual legacy estimate display correctly", () => {
  const fixed = {
    tool_id: "fixture",
    expected_cost: "4",
    billing_rule: { metering_mode: "call_count", billing_unit: "call", price: { amount_credits: 4, per: 1 } },
  };
  const snapshot = structuredClone(fixed);
  assert.match(formatInspectResult([fixed]), /4 credits \/ 1 call/);
  assert.doesNotMatch(formatInspectResult([fixed]), /Est\. cost:/);
  assert.deepEqual(fixed, snapshot);
  assert.match(
    formatInspectResult([{ tool_id: "fixture", expected_cost: "contact provider" }]),
    /Est\. cost:\s+contact provider/,
  );
  assert.doesNotMatch(
    formatInspectResult([{ tool_id: "fixture", expected_cost: "contact provider" }]),
    /provider credits/,
  );
});

test("formatInspectResult renders expected_cost as Est. cost row", () => {
  const output = formatInspectResult([{ tool_id: "t.v1", name: "Sample Tool", expected_cost: "24.2" }]);
  assert.ok(output.includes("Est. cost:  24.2 credits"));
});

test("formatInspectResult omits Est. cost row when expected_cost is absent or empty", () => {
  for (const expected_cost of [undefined, null, "", "   ", {}]) {
    const output = formatInspectResult([{ tool_id: "t.v1", name: "Sample Tool", expected_cost }]);
    assert.ok(!output.includes("Est. cost:"));
  }
});
