import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  callTool,
  discoverTools,
  getCredits,
  getCreditsLedger,
  getExecutionByIdempotencyKey,
  getUsageHistory,
  inspectToolsByIds,
  probeTool,
  reconcileToolExecution,
  unwrapApiResponse,
} from "../src/client/api.mjs";
import { CliError } from "../src/errors/handler.mjs";

const PAID_CALL_POLICY = JSON.parse(
  readFileSync(new URL("../../../test-fixtures/paid-call-policy.json", import.meta.url), "utf8"),
);

function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => handler(new URL(url), options);
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = original;
    });
}

function jsonResponse(payload, init = {}) {
  return new Response(JSON.stringify(payload), {
    status: init.status || 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("API client maps discover, inspect, probe, call, credits, usage, and ledger endpoints", async () => {
  const requests = [];
  await withMockFetch(
    (url, options) => {
      assert.equal(options.redirect, "error");
      requests.push({
        method: options.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        body: options.body ? JSON.parse(options.body) : undefined,
        authorization: options.headers.Authorization,
      });
      return url.pathname.endsWith("/tools/execute")
        ? jsonResponse({ execution_id: "exec-1", ok: true })
        : jsonResponse({ ok: true, path: url.pathname });
    },
    async () => {
      await discoverTools({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        query: "weather",
        limit: 2,
        timeoutMs: 1000,
      });
      await inspectToolsByIds({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolIds: ["tool-1"],
        discoveryId: "search-1",
        timeoutMs: 1000,
      });
      await probeTool({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolId: "tool-1",
        parameters: { city: "London" },
        checks: ["schema", "quote"],
        timeoutMs: 1000,
      });
      await callTool({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolId: "tool-1",
        discoveryId: "search-1",
        parameters: { city: "London" },
        maxResponseSize: 123,
        model: "router-model-v1",
        timeoutMs: 1000,
      });
      await getCredits({ apiKey: "sk-test", baseUrl: "https://unit.test/api/v1", timeoutMs: 1000 });
      await getUsageHistory({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        query: { execution_id: "exec-1", summary: true },
        timeoutMs: 1000,
      });
      await getCreditsLedger({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        query: { direction: "consume", min_credits: 5 },
        timeoutMs: 1000,
      });
    },
  );

  assert.deepEqual(requests, [
    {
      method: "POST",
      path: "/api/v1/search",
      query: {},
      body: { query: "weather", limit: 2 },
      authorization: "Bearer sk-test",
    },
    {
      method: "POST",
      path: "/api/v1/tools/by-ids",
      query: {},
      body: { tool_ids: ["tool-1"], search_id: "search-1" },
      authorization: "Bearer sk-test",
    },
    {
      method: "POST",
      path: "/api/v1/tools/probe",
      query: { tool_id: "tool-1" },
      body: { parameters: { city: "London" }, checks: ["schema", "quote"], live_budget: "none" },
      authorization: "Bearer sk-test",
    },
    {
      method: "POST",
      path: "/api/v1/tools/execute",
      query: { tool_id: "tool-1" },
      body: {
        search_id: "search-1",
        parameters: { city: "London" },
        max_response_size: 123,
        model: "router-model-v1",
      },
      authorization: "Bearer sk-test",
    },
    {
      method: "GET",
      path: "/api/v1/auth/credits",
      query: {},
      body: undefined,
      authorization: "Bearer sk-test",
    },
    {
      method: "GET",
      path: "/api/v1/auth/usage/history/v2",
      query: { execution_id: "exec-1", summary: "true" },
      body: undefined,
      authorization: "Bearer sk-test",
    },
    {
      method: "GET",
      path: "/api/v1/auth/credits/ledger",
      query: { direction: "consume", min_credits: "5" },
      body: undefined,
      authorization: "Bearer sk-test",
    },
  ]);
});

test("Call idempotency key is sent once and reconciliation uses the original key read-only", async () => {
  const requests = [];
  await withMockFetch(
    (url, options) => {
      requests.push({ url, options });
      return jsonResponse({
        status: "success",
        message: "ok",
        data: {
          status: "completed",
          execution_id: "exec-1",
          execution_state: "completed",
          provider_request_dispatched: true,
          settlement_state: "settled",
          retry_disposition: "terminal",
          response: { execution_id: "exec-1", success: true },
        },
      });
    },
    async () => {
      await callTool({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolId: "tool-1",
        discoveryId: "search-1",
        parameters: {},
        idempotencyKey: "key-123",
      });
      await reconcileToolExecution({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        idempotencyKey: "key-123",
      });
    },
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.headers["Idempotency-Key"], "key-123");
  assert.equal(requests[0].options.method, "POST");
  assert.equal(requests[1].options.method, "GET");
  assert.equal(requests[1].url.pathname, "/api/v1/tools/executions/by-idempotency-key");
  assert.equal(requests[1].url.searchParams.get("key"), "key-123");
});

test("API client preserves read projection fallback but never resubmits a paid call", async () => {
  const discoverBodies = [];
  await withMockFetch(
    (_url, options) => {
      const body = JSON.parse(options.body);
      discoverBodies.push(body);
      if (discoverBodies.length === 1) {
        return jsonResponse(
          {
            detail: [
              { type: "extra_forbidden", loc: ["body", "view"] },
              { type: "extra_forbidden", loc: ["body", "lang"] },
            ],
          },
          { status: 422 },
        );
      }
      return jsonResponse({ search_id: "search-1", results: [] });
    },
    () =>
      discoverTools({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        query: "weather",
        view: "routing",
        lang: "en",
      }),
  );
  assert.deepEqual(discoverBodies, [
    { query: "weather", limit: 5, view: "routing", lang: "en" },
    { query: "weather", limit: 5 },
  ]);

  const callBodies = [];
  const callRedirectModes = [];
  const previous = PAID_CALL_POLICY.contract_fixtures.n_minus_1;
  await assert.rejects(
    withMockFetch(
      (_url, options) => {
        callBodies.push(JSON.parse(options.body));
        callRedirectModes.push(options.redirect);
        return jsonResponse(previous.body, { status: previous.status });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          discoveryId: "search-1",
          parameters: {},
          respondWith: "summary",
        }),
    ),
    (error) => error instanceof CliError && error.status === 422,
  );
  assert.deepEqual(callBodies, [
    {
      search_id: "search-1",
      parameters: {},
      max_response_size: 102400,
      respond_with: "summary",
    },
  ]);
  assert.equal(PAID_CALL_POLICY.paid_call.allow_redirect_replay, false);
  assert.deepEqual(callRedirectModes, ["error"]);
});

test("API client normalizes numeric-string balances without resubmitting a paid call", async () => {
  let requests = 0;
  const result = await withMockFetch(
    () => {
      requests += 1;
      return jsonResponse({
        execution_id: "exec-balance",
        success: true,
        result: { data: { ok: true } },
        remaining_credits: "992.5",
      });
    },
    () =>
      callTool({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolId: "weather-tool",
        discoveryId: "search-1",
        parameters: {},
      }),
  );

  assert.equal(result.remaining_credits, 992.5);
  assert.equal(requests, 1);
});

test("guarded CLI Call recognizes only consistent zero-quote execute rejections", async () => {
  const evidence = {
    success: false,
    error_code: "zero_quote_required",
    reason_code: "admission.zero_quote_required",
    dispatch: false,
    outcome_certainty: "not_executed",
    retryable: false,
    next_action: "review_quote",
    execution_id: "exec_fixture",
    result: { data: {} },
    execution_time: 0.01,
    remaining_credits: 12,
    error_message: "private upstream text",
  };
  for (const [changes, guarded, expected] of [
    [{}, true, "review_quote"],
    [{ remaining_credits: -5 }, true, "review_quote"],
    [{ remaining_credits: null }, true, "review_quote"],
    [{ execution_id: "id with space" }, true, "lookup_execution"],
    [{ execution_id: "x".repeat(129) }, true, "lookup_execution"],
    [{ execution_time: -1 }, true, "lookup_execution"],
    [{ remaining_credits: "150" }, true, "lookup_execution"],
    [{ dispatch: true }, true, "lookup_execution"],
    [{ result: { data: { value: 1 } } }, true, "lookup_execution"],
    [{ remaining_credits: {} }, true, "lookup_execution"],
    [{ execution_time: "bad" }, true, "lookup_execution"],
    [{}, false, "lookup_execution"],
  ]) {
    let requests = 0;
    await assert.rejects(
      withMockFetch(
        (url, options) => {
          requests++;
          assert.equal(url.pathname, "/api/v1/tools/execute");
          assert.equal(JSON.parse(options.body).require_zero_quote === true, guarded);
          return jsonResponse({ ...evidence, ...changes }, { status: 409 });
        },
        () =>
          callTool({
            apiKey: "sk-test",
            baseUrl: "https://unit.test/api/v1",
            toolId: "fixture",
            discoveryId: "fixture",
            parameters: {},
            requireZeroQuote: guarded,
          }),
      ),
      (error) => {
        assert.equal(error.action ?? (error.idempotencyKey ? "lookup_execution" : null), expected);
        if (expected === "review_quote") {
          assert.equal(error.dispatch, false);
          assert.equal(error.retryable, false);
          assert.ok(!JSON.stringify(error).includes("private upstream text"));
        } else if (guarded) {
          assert.ok(!JSON.stringify(error).includes("private upstream text"));
          assert.ok(!JSON.stringify(error).includes("remaining_credits"));
          assert.ok(!JSON.stringify(error).includes("execution_time"));
          assert.equal(error.dispatch, undefined);
        }
        return true;
      },
    );
    assert.equal(requests, 1);
  }
});

test("guarded CLI Call sends a top-level zero-quote requirement and recovers by the same idempotency key", async () => {
  const requests = [];
  const recoveredCall = { execution_id: "exec-recovered", success: true, result: { data: { city: "London" } } };
  const result = await withMockFetch(
    (url, options) => {
      requests.push({ method: options.method, url: url.toString(), headers: options.headers, body: options.body });
      if (options.method === "POST") return jsonResponse({ message: "gateway timeout" }, { status: 503 });
      return jsonResponse({ status: "success", data: { status: "completed", response: recoveredCall } });
    },
    () =>
      callTool({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        toolId: "weather-tool",
        discoveryId: "search-1",
        parameters: { city: "London" },
        requireZeroQuote: true,
        idempotencyKey: "stable-call-key",
      }),
  );

  assert.deepEqual(result, recoveredCall);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers["Idempotency-Key"], "stable-call-key");
  assert.deepEqual(JSON.parse(requests[0].body), {
    search_id: "search-1",
    parameters: { city: "London" },
    max_response_size: 102400,
    require_zero_quote: true,
  });
  assert.equal(requests[1].method, "GET");
  assert.equal(requests[1].url, "https://unit.test/api/v1/tools/executions/by-idempotency-key?key=stable-call-key");
});

test("uncertain CLI Call never resubmits when lookup is pending", async () => {
  const requests = [];
  await assert.rejects(
    withMockFetch(
      (url, options) => {
        requests.push({ method: options.method, url: url.toString() });
        if (options.method === "POST") return jsonResponse({ message: "gateway timeout" }, { status: 503 });
        return jsonResponse({ status: "success", data: { status: "pending" } });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          discoveryId: "search-1",
          parameters: {},
          idempotencyKey: "pending-call-key",
        }),
    ),
    (error) =>
      error.status === 503 && error.recovery.status === "pending" && error.idempotencyKey === "pending-call-key",
  );
  assert.deepEqual(
    requests.map((request) => request.method),
    ["POST", "GET"],
  );
});

test("CLI does not treat a malformed completed recovery as a successful Call", async () => {
  const requests = [];
  await assert.rejects(
    withMockFetch(
      (url, options) => {
        requests.push({ method: options.method, url: url.toString() });
        if (options.method === "POST") return jsonResponse({ message: "gateway timeout" }, { status: 503 });
        return jsonResponse({
          status: "success",
          data: { status: "completed", response: { success: true, result: { data: { ok: true } } } },
        });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          discoveryId: "search-1",
          parameters: {},
          idempotencyKey: "malformed-recovery-key",
        }),
    ),
    (error) =>
      error.status === 503 &&
      error.idempotencyKey === "malformed-recovery-key" &&
      error.recovery.status === "completed" &&
      error.recovery.response.success === true,
  );
  assert.deepEqual(
    requests.map(({ method }) => method),
    ["POST", "GET"],
  );
});

test("CLI Call exposes the key on HTTP 409 and does not auto-lookup or resubmit", async () => {
  const requests = [];
  await assert.rejects(
    withMockFetch(
      (url, options) => {
        requests.push({ method: options.method, url: url.toString(), headers: options.headers });
        return jsonResponse({ message: "idempotency key conflicts with an earlier request" }, { status: 409 });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          discoveryId: "search-1",
          parameters: { city: "Paris" },
          idempotencyKey: "reused-key",
        }),
    ),
    (error) => error.status === 409 && error.idempotencyKey === "reused-key",
  );
  assert.equal(requests.length, 1);
  assert.deepEqual(
    requests.map(({ method }) => method),
    ["POST"],
  );
});

test("CLI retains the key and checks it when the Execute response is malformed", async () => {
  const requests = [];
  await assert.rejects(
    withMockFetch(
      (url, options) => {
        requests.push({ method: options.method, url: url.toString(), headers: options.headers });
        if (options.method === "POST") return new Response("{invalid json", { status: 200 });
        return jsonResponse({ status: "success", data: { status: "pending" } });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          discoveryId: "search-1",
          parameters: {},
          idempotencyKey: "malformed-response-key",
        }),
    ),
    (error) =>
      error.status === 200 && error.idempotencyKey === "malformed-response-key" && error.recovery.status === "pending",
  );
  assert.deepEqual(
    requests.map(({ method }) => method),
    ["POST", "GET"],
  );
});

test("CLI idempotency lookup is a read-only GET using the exact key", async () => {
  const requests = [];
  const result = await withMockFetch(
    (url, options) => {
      requests.push({ method: options.method, url: url.toString() });
      return jsonResponse({ status: "success", data: { status: "pending" } });
    },
    () =>
      getExecutionByIdempotencyKey({
        apiKey: "sk-test",
        baseUrl: "https://unit.test/api/v1",
        key: "retained-key",
      }),
  );
  assert.deepEqual(result.data, { status: "pending" });
  assert.deepEqual(requests, [
    {
      method: "GET",
      url: "https://unit.test/api/v1/tools/executions/by-idempotency-key?key=retained-key",
    },
  ]);
});

test("API client does not downgrade invalid projections", async () => {
  let requests = 0;
  await assert.rejects(
    withMockFetch(
      () => {
        requests += 1;
        return jsonResponse({ details: [{ type: "value_error", loc: ["body", "respond_with"] }] }, { status: 422 });
      },
      () =>
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "weather-tool",
          parameters: {},
          respondWith: "fields:",
        }),
    ),
    (error) => error instanceof CliError && error.status === 422,
  );
  assert.equal(requests, 1);
});

test("API client gets async credentials for the configured resource", async () => {
  const contexts = [];
  const credentialProvider = {
    async getCredential(context) {
      contexts.push(context);
      return "short-lived-token";
    },
  };

  await withMockFetch(
    (_url, options) => {
      assert.equal(options.headers.Authorization, "Bearer short-lived-token");
      return jsonResponse({ ok: true });
    },
    () =>
      discoverTools({
        credentialProvider,
        baseUrl: "https://custom.example/api/v1/",
        query: "weather",
      }),
  );

  assert.deepEqual(contexts, [{ resource: "https://custom.example/api/v1", scopes: [] }]);
});

test("API request timeout starts after the credential resolves", async () => {
  const credentialProvider = {
    async getCredential() {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return "short-lived-token";
    },
  };

  await withMockFetch(
    (_url, options) => {
      assert.equal(options.signal.aborted, false);
      return jsonResponse({ ok: true });
    },
    () =>
      discoverTools({
        credentialProvider,
        query: "weather",
        timeoutMs: 1,
      }),
  );
});

test("OAuth credentials refresh once on 401 and business 403 is not retried", async () => {
  let credential = "<fixture-expired-access>";
  let refreshes = 0;
  const provider = {
    async getCredential() {
      return credential;
    },
    async refreshCredential() {
      refreshes += 1;
      credential = "fresh-access";
    },
  };
  let requests = 0;
  await withMockFetch(
    (_url, options) => {
      requests += 1;
      return options.headers.Authorization === "Bearer <fixture-expired-access>"
        ? jsonResponse({ message: "expired" }, { status: 401 })
        : jsonResponse({ ok: true });
    },
    () => discoverTools({ credentialProvider: provider, baseUrl: "https://unit.test/api/v1", query: "weather" }),
  );
  assert.equal(refreshes, 1);
  assert.equal(requests, 2);

  requests = 0;
  await assert.rejects(
    withMockFetch(
      () => {
        requests += 1;
        return jsonResponse({ message: "forbidden" }, { status: 403 });
      },
      () => discoverTools({ credentialProvider: provider, baseUrl: "https://unit.test/api/v1", query: "weather" }),
    ),
    /forbidden/,
  );
  assert.equal(requests, 1);
  assert.equal(refreshes, 1);

  let paidRequests = 0;
  await assert.rejects(
    withMockFetch(
      () => {
        paidRequests += 1;
        return jsonResponse({ message: "expired" }, { status: 401 });
      },
      () =>
        callTool({
          credentialProvider: provider,
          baseUrl: "https://unit.test/api/v1",
          toolId: "paid-tool",
          parameters: {},
        }),
    ),
    (error) => error instanceof CliError && error.code === "AUTH_INVALID_KEY",
  );
  assert.equal(paidRequests, 1);
  assert.equal(refreshes, 1);

  const oauthProvider = {
    authType: "oauth",
    async getCredential() {
      return "oauth-access";
    },
    async refreshCredential() {},
  };
  await assert.rejects(
    withMockFetch(
      () => jsonResponse({ message: "session expired" }, { status: 401 }),
      () => discoverTools({ credentialProvider: oauthProvider, baseUrl: "https://unit.test/api/v1", query: "weather" }),
    ),
    (error) => error instanceof CliError && error.code === "AUTH_OAUTH_FAILED" && /session expired/.test(error.message),
  );

  await assert.rejects(
    withMockFetch(
      () => jsonResponse({ message: "missing required scope" }, { status: 403 }),
      () => discoverTools({ credentialProvider: oauthProvider, baseUrl: "https://unit.test/api/v1", query: "weather" }),
    ),
    (error) =>
      error instanceof CliError && error.code === "PERMISSION_DENIED" && /missing required scope/.test(error.message),
  );
});

test("API client rejects ambiguous or invalid provider credentials without exposing values", async () => {
  await assert.rejects(
    discoverTools({
      apiKey: "sk-test",
      credentialProvider: { getCredential: async () => "short-lived-token" },
      query: "weather",
    }),
    /either apiKey or credentialProvider/,
  );

  const secret = "<fixture-secret>";
  await assert.rejects(
    discoverTools({
      credentialProvider: { getCredential: async () => `${secret}\nforged-header` },
      query: "weather",
    }),
    (err) => err instanceof CliError && /invalid credential/.test(err.message) && !err.message.includes(secret),
  );

  await assert.rejects(
    discoverTools({
      credentialProvider: {
        async getCredential() {
          throw new Error(`failed while handling ${secret}`);
        },
      },
      query: "weather",
    }),
    (err) =>
      err instanceof CliError && /failed to provide a credential/.test(err.message) && !err.message.includes(secret),
  );
});

test("API client preserves actionable CLI errors from credential providers", async () => {
  const providerError = new CliError("API_ERROR", "Rotated OAuth credentials could not be persisted");
  await assert.rejects(
    discoverTools({
      credentialProvider: {
        async getCredential() {
          throw providerError;
        },
      },
      baseUrl: "https://unit.test/api/v1",
      query: "weather",
    }),
    (error) => error === providerError,
  );
});

test("QVERIS_BASE_URL controls every API call and normalizes trailing slashes", async () => {
  const previous = process.env.QVERIS_BASE_URL;
  const paths = [];
  try {
    for (const baseUrl of ["https://api.qveris.cloud/api/v1/", "https://test.qveris.cn/api/v1///"]) {
      process.env.QVERIS_BASE_URL = baseUrl;
      await withMockFetch(
        (url) => {
          paths.push(url.toString());
          return url.pathname.endsWith("/tools/execute")
            ? jsonResponse({ execution_id: "exec-1", ok: true })
            : jsonResponse({ ok: true });
        },
        async () => {
          await discoverTools({ apiKey: "sk-test", query: "weather" });
          await inspectToolsByIds({ apiKey: "sk-test", toolIds: ["tool-1"] });
          await callTool({ apiKey: "sk-test", toolId: "tool-1", parameters: {} });
          await getCredits({ apiKey: "sk-test" });
          await getUsageHistory({ apiKey: "sk-test" });
          await getCreditsLedger({ apiKey: "sk-test" });
        },
      );
    }
  } finally {
    if (previous === undefined) delete process.env.QVERIS_BASE_URL;
    else process.env.QVERIS_BASE_URL = previous;
  }

  assert.equal(paths.length, 12);
  assert.equal(
    paths.slice(0, 6).every((url) => url.startsWith("https://api.qveris.cloud/api/v1/")),
    true,
  );
  assert.equal(
    paths.slice(6).every((url) => url.startsWith("https://test.qveris.cn/api/v1/")),
    true,
  );
});

test("API client converts HTTP failures into CLI errors", async () => {
  await withMockFetch(
    () => jsonResponse({ message: "bad key" }, { status: 401 }),
    async () => {
      await assert.rejects(
        discoverTools({ apiKey: "sk-test", baseUrl: "https://unit.test/api/v1", query: "x" }),
        (err) =>
          err instanceof CliError &&
          err.code === "AUTH_INVALID_KEY" &&
          err.hint === "Check your key at https://unit.test/account",
      );
    },
  );

  await withMockFetch(
    () => jsonResponse({ message: "not enough credits" }, { status: 402 }),
    async () => {
      await assert.rejects(
        callTool({
          apiKey: "sk-test",
          baseUrl: "https://unit.test/api/v1",
          toolId: "tool-1",
          discoveryId: "search-1",
          parameters: {},
        }),
        (err) =>
          err instanceof CliError &&
          err.code === "PAYMENT_OUTCOME_UNKNOWN" &&
          err.action === "lookup_execution" &&
          typeof err.idempotencyKey === "string",
      );
    },
  );
});

test("unwrapApiResponse accepts raw payloads and unwraps success envelopes", () => {
  assert.deepEqual(unwrapApiResponse({ items: [1] }), { items: [1] });
  assert.deepEqual(unwrapApiResponse({ status: "success", data: { items: [2] } }), { items: [2] });
  assert.throws(
    () => unwrapApiResponse({ status: "failure", message: "boom", data: null }),
    (err) => err instanceof CliError && err.code === "API_ERROR",
  );
});
