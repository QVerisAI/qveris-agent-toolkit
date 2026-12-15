# Changelog

All notable changes to `@qverisai/cli` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Send the server zero-quote guard for automatic free-only context, initialization, and authenticated public-continuation Calls.

- Reject malformed or mismatched preflight evidence and require an exact supported constraint version for guarded Calls.

- Do not recommend a Call from schema-valid preflight when the quote is estimated or malformed.

- Preserve discovery restrictions through inspection and stop context and init execution on unknown pricing or explicit restrictions; stop context execution on unavailable preflight or unapproved charges.

### Added

- Explain unverified parameters and conditional execution-time resolution without changing Probe restrictions.

- Add parameter guidance for a specific trusted local path-parameter failure while retaining settlement recovery.

### Fixed

- Reject unsupported exact-tool credit caps before execution and clarify budget guidance.

- Respect explicit preflight budget, credit and execution restrictions before a context Call.

- Preserve eligible direct Calls after pricing-only checks without claiming input validation. Recommend only missing steps.

- Preserve catalog hints without adding a repeated Inspect and Probe recommendation.

## [0.13.3] - 2026-11-12

### Fixed

- Explain public discovery continuation and current preflight blocks without repeating Probe or dispatching uncertain Calls.

## [0.13.2] - 2026-10-29

### Fixed

- Support an explicit OAuth issuer for custom API services while retaining issuer, resource and token endpoint validation.

## [0.13.1] - 2026-10-29

### Fixed

- Keep trial claim and recovery links on the selected custom API service instead of sending users to a different account site.

## [0.13.0] - 2026-10-29

### Added

- Add explicit `qveris auth trial --bounded` with secure possession storage before registration, actual issued terms, and read-first recovery of the original trial after uncertain responses.
- Provide a private human claim handoff without putting credentials in links. The bounded policy enforces quote admission; it does not lock final supplier prices.

### Fixed

- Preserve configured credentials if sign-in changes during preparation, and keep claimed, revoked or expired trials from creating replacement identities during recovery.

## [0.12.1] - 2026-10-28

### Fixed

- Show explicit read-only discovery and anonymous-trial options alongside OAuth and existing-key sign-in when credentials are missing, including doctor diagnostics. No identity is created automatically.


## [0.12.0] - 2026-10-27

### Fixed

- Classify login, identity, OAuth status, and doctor validation failures without blaming valid credentials for permission, credit, rate-limit, timeout, network, or service failures. Preserve JSON diagnostics, HTTP status, credential source, and established error exit codes.
- Clarify API key paste login versus OAuth Device Flow and report the active credential source and CLI version in diagnostics.

- Report successful Calls with pending settlement review as manual review required, preserving execution results without replaying the Call.


### Added

- Add explicit `--public-read-only` Discover and Inspect without credentials. Reject mixed identities, keep public selections separate from authenticated execution, and refresh inspection, schema and quote after login before an upgraded selection is called.

- Add Call idempotency keys and read-only recovery with `qveris execution lookup <key>` and `qveris reconcile-call --idempotency-key <key>`. Add `--require-zero-quote` for guarded execution after an exact zero-credit Probe; submitted Calls are never automatically replayed. ([#436])

- Added `qveris call --context <json|@file|->` as a tolerant-input, strict-execution consumer for copied v1 service/task contexts. It rejects sensitive or executable content, refreshes expired snapshots, ignores ordinary future fields with structured warnings, supports capability negotiation, and runs Inspect, Probe, or quote gates only when current execution policy requires them.

### Changed

- Report HTTP 403 responses as actionable permission failures instead of treating every 403 as an invalid API key.
- Return structured recovery metadata (`retryable`, `action`, `missing_fields`, `fallback_available`, and current candidates) for context failures; service-only contexts now return candidates without guessing a tool.
- Use deterministic exact-ID discovery for tool contexts, validate parameters with JSON type semantics (including integers), treat every ambiguous/non-free price signal as paid risk, reject unsupported `--max-credits` context calls instead of claiming a local quote is a hard cap, and bound context nesting during safe validation.
- Warn when side-effect or idempotency metadata is absent while retaining strict single-submit Call behavior; only explicit dangerous or non-idempotent signals require confirmation.
- Added bounded service-identity fallback, unknown-settlement Usage/Ledger reconciliation, and machine-readable `next_action` guidance.

## [0.11.3] - 2026-09-09

### Changed

- Preserve Provider-comparison prerequisites and require a fresh Call for current, latest, or date-sensitive requests while retaining the shortest safe direct path when Discover returns a sufficient contract. ([#362])

### Fixed

- Bind persisted Discover indexes and implicit discovery IDs to the exact API endpoint and authorization context that created them, preventing CLI session provenance from crossing accounts or deployments. ([#364])

## [0.11.2] - 2026-09-07

### Changed

- Updated the packaged Agent and scripting guidance to use the shortest safe Discover → Call path, selecting only capabilities whose current contract accepts every supplied field and has no unmet required inputs; Inspect and Probe remain conditional checks. ([#347])

## [0.11.1] - 2026-09-07

### Fixed

- Normalize finite numeric-string credit balances at the API boundary so preflight and human-readable output consistently display them; invalid balances become unavailable with a diagnostic and paid calls remain single-submit. ([#341])

## [0.11.0] - 2026-08-10

### Added

- Added `qveris call --model <name>` and model attribution to generated call snippets. ([#273])

## [0.10.0] - 2026-07-29

### Changed

- Paid `qveris call` requests are now strict single-submit: the CLI does not retry `429`/`503`, follow HTTP redirects, replay after OAuth refresh on `401`, or remove a rejected projection field and resubmit. Read commands retain bounded retry and OAuth refresh behavior. ([#273])

## [0.9.0] - 2026-07-23

### Added

- Added `qveris auth login/status/logout` using OAuth Device Authorization Grant, refresh-token rotation, revocation, and operating-system credential storage. Trusted headless hosts can explicitly opt into a user-only unencrypted config fallback. API key authentication remains fully compatible and takes precedence when configured. ([#250])
- Added opt-in server-side projections: `qveris discover --view routing [--lang zh|en]` and `qveris call --respond-with full|summary|fields:<JSONPath,...>`. Defaults remain unchanged; clients retry once without a projection only when a legacy service explicitly rejects that optional field as unknown. ([#256])
- Added `qveris probe` for zero-cost parameter validation and quotes without executing a capability. ([#259])

## [0.8.2] - 2026-07-18

### Changed

- Routed authenticated requests through an internal credential-provider boundary while preserving all existing API-key resolution and endpoint-selection behavior. ([#226])

## [0.8.1] - 2026-07-15

### Fixed

- Account and pricing recovery hints now follow the resolved API endpoint for the public sites and custom deployments instead of linking to an unrelated site. ([#221])

## [0.8.0] - 2026-07-14

### Changed

- Replaced legacy region and API-key-prefix routing with deterministic endpoint selection: `--base-url` overrides `QVERIS_BASE_URL`, which overrides the built-in default. Invalid URLs fail before network access, and public CLI output no longer exposes deployment-routing controls. ([#204])
- Raised `engines.node` to `>=18.2.0`, aligning every package on the toolkit's minimum-supported Node (the MCP server requires 18.2 for `closeAllConnections`). ([#161])

## [0.7.0] - 2026-07-09

### Added

- Rate-limited (`429`) and transient (`503`) responses are retried automatically: the CLI honors `Retry-After`, otherwise backs off exponentially with jitter, bounded by `QVERIS_MAX_RETRIES` (default 3; `0` disables). ([#144])
- `qveris doctor` / `qveris init` diagnostics: preflight checks (Node version, key, region, connectivity) with actionable hints and exact next commands. ([#131])
- Discover/inspect render `why_recommended`, standardized capability descriptors, `expected_cost`, and provider fields from the API. ([#102])

## [0.6.1] - 2026-07-06

### Fixed

- Accept object-shaped tool categories in discover/inspect results (legacy string tags still supported). ([#97])
- Hardened the MCP probe and call params/observability paths. ([#85])

## [0.6.0] - 2026-05-19

### Added

- `qveris init` — guided first-call wizard: auth → discover → inspect → call → usage/ledger reconciliation guidance. ([#32])
- `qveris mcp configure` / `qveris mcp validate` — generate and validate MCP client configs for Cursor, Claude Desktop, and others. ([#33])
- Generated OpenAPI contract types with drift CI, keeping the CLI aligned with the public API contract. ([#48])

### Fixed

- README examples aligned with actual CLI output. ([#35])

## [0.5.0] - 2026-05-06

### Added

- Billing transparency audit surfaces: `qveris usage` and `qveris ledger` with context-safe summaries. ([#18])
- Multi-region support (global/China) with key-prefix auto-detection and interactive region selection at login. ([#12], [#13])
- Canonical `discover` / `inspect` / `call` naming aligned across CLI and MCP. ([#14])

## [0.3.0] - 2026-04-08

### Added

- Gradient welcome/login banners. ([#10])

### Changed

- Batched ANSI spans in banner rendering; CLI install URL corrected across docs.

## [0.2.0] - 2026-04-04

### Added

- China region (`qveris.cn`) support. ([#9])

## [0.1.0] - 2026-04-04

### Added

- Initial release: `discover` / `inspect` / `call` from the terminal against the QVeris API.

[Unreleased]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.13.3...HEAD
[0.13.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.13.0...cli-v0.13.1
[0.13.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.12.1...cli-v0.13.0
[0.12.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.11.3...cli-v0.12.0
[0.11.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.11.2...cli-v0.11.3
[0.11.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.11.1...cli-v0.11.2
[0.11.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.11.0...cli-v0.11.1
[0.11.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.10.0...cli-v0.11.0
[0.10.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.9.0...cli-v0.10.0
[0.9.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.8.2...cli-v0.9.0
[0.8.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.8.1...cli-v0.8.2
[0.8.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.8.0...cli-v0.8.1
[0.8.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.7.0...cli-v0.8.0
[0.7.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.6.1...cli-v0.7.0
[0.6.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.6.0...cli-v0.6.1
[0.6.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.5.0...cli-v0.6.0
[0.5.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.3.0...cli-v0.5.0
[0.3.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.2.0...cli-v0.3.0
[0.2.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.1.0...cli-v0.2.0
[0.1.0]: https://github.com/QVerisAI/qveris-agent-toolkit/releases/tag/cli-v0.1.0
[#221]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/221
[#226]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/226
[#259]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/259
[#250]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/250
[#256]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/256
[#204]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/204
[#161]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/161
[#144]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/144
[#131]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/131
[#102]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/102
[#97]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/97
[#85]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/85
[#48]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/48
[#35]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/35
[#33]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/33
[#32]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/32
[#18]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/18
[#14]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/14
[#13]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/13
[#12]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/12
[#10]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/10
[#9]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/9
[#273]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/273
[#341]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/341
[#347]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/347
[#362]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/362
[#364]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/364
[0.13.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/cli-v0.13.2...cli-v0.13.3
