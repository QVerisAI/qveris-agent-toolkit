# Experimental configured-resource server

This separate stdio entrypoint keeps the standard tools and can add one configured retrieval tool. The normal server and its defaults are unchanged. This is an experimental host, not a general production adapter.

The resource contract is supplied by the host. It must be independently checked against a current resource contract and the operator's authorized object scope; the fixture is synthetic and is not an authorization or a live resource. The implementation requires matching current parameter metadata and verified checks for schema, authentication, permissions, provider identity, and freshness. It verifies the requested objects, response receipt, object keys, timestamp, and required data fields. A host-provided read-only assertion is not proof of upstream side-effect behavior; the added tool retains conservative Call annotations.

A stale or unverified catalog endorsement, or an additional optional parameter, no longer prevents a read-only Probe when the remaining checks permit it. The experimental action still blocks dispatch unless its existing catalog evidence and parameter-contract admission requirements are met; Probe alone does not establish all independent authorization and result-contract evidence.

Build and run the offline fixture without network access:

```sh
npm run build
node examples/direct-resource-smoke.mjs
node examples/direct-resource-smoke.mjs --unlimited
```

The second command simulates a client approval; it is not a human approval or a paid service call. `control` exposes the original tools. `append` adds one tool; `name` changes its name only, `description` changes its description only, and `steps` requires a prepare request followed by a matching execute request. These options are passed to `dist/experimental/direct-entry.js` as `--variant`; the resource file is passed as `--contract`.

The default direct mode needs an explicit host `--authorize-once` grant, an exact zero-credit Probe with the server-advertised `require_zero_quote_v1` guard, and a separate per-request client confirmation. A client that does not support the confirmation form, declines, or fails to confirm is blocked. The grant is consumed on an execution attempt, including a failed preflight, and does not survive as a durable cross-process limit. A quote and guard for user credits do not establish the supplier's internal cost.

The distinct `--authorize-unlimited-once` mode is an approval-flow exercise. It requires an MCP client that supports form elicitation and explicitly accepts the form; missing, cancelled or declined approval is blocked. It checks the fixed unit price, exact quote, contract, and quote again after approval. Because there is **no server-enforced nonzero price constraint**, it always stops before dispatch even if approval and the recheck succeed. A matching quote is not a price lock and must not be used for real scoring. Generic Call and its legacy alias are blocked in the experimental host in all modes, while their definitions and the other standard tools remain present.

For a separately approved test environment, the operator must supply an independently verified resource contract and protected credentials, set an explicit `QVERIS_BASE_URL`, and start the entrypoint with `--authorize-unlimited-once --approved-test-origin <exact-https-origin>`. The origin must exactly match the configured URL and have a `test` or `staging` hostname label. The label is only a local guard; the operator must independently verify that the endpoint is the intended test service. Do not supply the synthetic fixture as a live contract. This entrypoint can exercise approval but cannot dispatch an uncapped call; actual scoring remains blocked until the server has an enforceable price constraint and the client approval route is independently verified.
