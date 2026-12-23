# Changelog

All notable changes to `@qverisai/sdk` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Expose optional Probe schema evidence in `unverified_parameters`. Runtime eligibility alone does not certify input validation.

### Fixed

- Reject unsupported top-level Call credit limits, snake-case `require_zero_quote` and non-boolean `requireZeroQuote` before sending a request. Use the supported boolean `requireZeroQuote` option for the zero-credit guard.

## [0.10.1] - 2026-11-12

### Fixed

- Keep additive Probe action and reason codes visible to applications.

## [0.10.0] - 2026-10-27

### Added

- Add explicit public read-only discovery with `Qveris.publicReadOnly()` and typed `publicReadOnly: true` construction. Reject mixed credentials, omit cookies, keep public contexts out of authenticated calls, and expose a catalog-only result and method surface.

- Expose typed zero-quote settlement review details and preserve the explicit zero-quote Call guard. Guarded SDK Calls require strict single-submit compatibility; no automatic preflight or retry is added.

- Support caller-supplied `idempotencyKey` on Calls and typed read-only `reconcileCall(key)` lookup for the original execution and settlement state. Keyed Calls require strict compatibility mode and remain single-submit. ([#436])

- Expose typed Probe one-of alternatives (`required_any_of`) and unsatisfied parameter groups (`missing_field_groups`), while retaining compatibility with older responses.

## [0.9.0] - 2026-10-04

### Fixed

- Reject each invalid CAP Query selector and empty adapter Probe check lists before submitting.
- Require AI SDK 5–7 and Zod 3.25.76 or 4 for the optional adapter; test packed consumer compatibility rather than advertising incompatible AI SDK 4.
- Expose the additive catalog `updated_at` field.
- Bound in-memory delegation token caches, evict expired credentials, and prevent exchanges started before clearing the cache from restoring old entries.

### Added

- Typed Capability Detail and paid Capability Query methods for the published public API; Query is never retried or replayed automatically.
- Opt-in Probe tools for framework adapters, preserving the default three-tool interface.
- Public API errors now expose a stable machine-readable `next_action` recovery contract without requiring callers to interpret internal contract metadata.

### Upgrade notes

- The optional AI adapter supports AI SDK 5–7 and Zod 3.25.76 or 4. Update AI SDK 4 applications before using this adapter; the core SDK remains independent of these peers.
- Enable the new adapter Probe tool with `includeProbe: true`; existing applications keep their three-tool interface by default.
- Capability Query can spend credits and is never retried automatically. `max_credits` is a ceiling, not a reserved quote; review usage and settlement after an uncertain outcome.

## [0.8.4] - 2026-09-09

### Changed

- Preserve Provider-comparison prerequisites and require fresh Calls for current, latest, or date-sensitive data in adapter descriptions, examples, and packaged guidance. ([#362])

## [0.8.3] - 2026-09-07

### Fixed

- Reject incompatible Discover candidates in runnable and documented examples when supplied values violate the current parameter type or enum contract.

## [0.8.2] - 2026-09-07

### Changed

- Updated the Vercel AI adapter descriptions, typed-client examples, and packaged guidance to prefer Discover → Call when the current contract is sufficient, keep Inspect conditional, and select only capabilities that accept all supplied fields without missing required inputs. ([#347])

## [0.8.1] - 2026-09-07

### Fixed

- Normalize finite numeric-string credit balances at the response boundary, preserve `null` as unavailable, and align all credit-bearing response types with the OpenAPI `number | null` contract without replaying paid calls. ([#341])

## [0.8.0] - 2026-08-10

### Added

- Added `AgentDelegationCredentialProvider` for RFC 8693 exchanges by registered confidential Agent Runtimes, with fail-closed audience/scope binding, constraint narrowing, memory-only caching, and no refresh-token support. ([#228])
- Added optional `model` attribution to `call()` and the Vercel AI SDK adapter. ([#273])

## [0.7.0] - 2026-07-29

### Changed

- Paid `call()` operations are strict single-submit by default and no longer retry `429`/`503`, follow HTTP redirects, or automatically remove a rejected projection field and replay. The deprecated `compatibilityMode: "legacyOptionalFields"` opt-in preserves the legacy projection replay when explicitly required. ([#273])

## [0.6.0] - 2026-07-23

### Added

- Added `view` / `lang` discover options and `respondWith` call projection support, including typed routing cards and summary/field result shapes. Defaults remain full; an explicit legacy `422 extra_forbidden` response triggers one retry without only the rejected optional field. ([#256])
- Added `Qveris.probe()` with typed schema, quote, coverage, and sample results. ([#259])

## [0.5.0] - 2026-07-18

### Added

- Added an async-capable `CredentialProvider` contract and `ApiKeyCredentialProvider`. Existing `apiKey` configuration remains the default-compatible path, while applications can supply short-lived bearer credentials without changing endpoint selection. ([#226])

### Changed

- API reference pages are now generated from the public TypeScript surface, with drift checks keeping the English and Chinese references aligned. ([#233])

## [0.4.0] - 2026-07-14

### Changed

- Changed the public endpoint configuration contract to deterministic selection: explicit `baseUrl` overrides `QVERIS_BASE_URL`, which overrides the built-in default. API keys and legacy region settings no longer reroute requests, and endpoint overrides are validated before use. ([#204])
- Upgraded the Vitest and coverage toolchain to audited Node.js 18-compatible releases and pinned the Vite 6 security floor used by tests. Published runtime dependencies are unchanged. ([#211])
- Raised `engines.node` to `>=18.2.0`, aligning every package on the toolkit's minimum-supported Node (the MCP server requires 18.2 for `closeAllConnections`). ([#161])

## [0.3.0] - 2026-07-09

### Added

- Vercel AI SDK adapter: `getQverisTools(qveris)` from `@qverisai/sdk/ai` returns `qveris_discover` / `qveris_inspect` / `qveris_call` tools for `generateText`/`streamText` (`ai` and `zod` as optional peer dependencies). ([#134])
- Rate-limited (`429`) and transient (`503`) responses are retried automatically: honors `Retry-After`, otherwise exponential backoff with jitter, bounded by the `maxRetries` config option (default 3; `0` disables); `rateLimitRetryCount` exposes the backoff. ([#143])

## [0.2.0] - 2026-07-06

### Added

- First release of the typed QVeris REST client: `discover` / `inspect` / `call` / `credits` / `usage` / `ledger`, zero dependencies (native fetch, Node 18+). ([#106])
- Wire semantics aligned with the Python SDK and MCP server: success-envelope unwrapping, region auto-detection from the key prefix, structured `QverisApiError` with observability context.
- Response types cover category objects, capability descriptors, `why_recommended`, and `expected_cost`.

### Note

- `0.1.x` under this npm name was an early MCP-focused SDK, superseded by `@qverisai/mcp`.

[Unreleased]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.10.1...HEAD
[0.10.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.9.0...js-sdk-v0.10.0
[0.9.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.8.4...js-sdk-v0.9.0
[0.8.4]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.8.3...js-sdk-v0.8.4
[0.8.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.8.2...js-sdk-v0.8.3
[0.8.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.8.1...js-sdk-v0.8.2
[0.8.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.8.0...js-sdk-v0.8.1
[0.8.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.7.0...js-sdk-v0.8.0
[0.7.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.6.0...js-sdk-v0.7.0
[0.6.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.5.0...js-sdk-v0.6.0
[0.5.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.4.0...js-sdk-v0.5.0
[0.4.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.3.0...js-sdk-v0.4.0
[0.3.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.2.0...js-sdk-v0.3.0
[0.2.0]: https://github.com/QVerisAI/qveris-agent-toolkit/releases/tag/js-sdk-v0.2.0
[#204]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/204
[#226]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/226
[#233]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/233
[#211]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/211
[#161]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/161
[#143]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/143
[#134]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/134
[#106]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/106
[#259]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/259
[#256]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/256
[#273]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/273
[#341]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/341
[#347]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/347
[#362]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/362
[0.10.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/js-sdk-v0.10.0...js-sdk-v0.10.1
