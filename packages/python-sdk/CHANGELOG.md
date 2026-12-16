# Changelog

All notable changes to the `qveris` Python SDK are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Clarify structured external data discovery guidance for agent integrations.

## [0.9.1] - 2026-11-12

### Fixed

- Preserve additive Probe action and reason strings instead of rejecting otherwise valid responses.

## [0.9.0] - 2026-10-27

### Added

- Add `PublicDiscoveryClient` and explicit `public_read_only=True` construction for credential-free Discover/Inspect. Reject mixed credentials, use a stateless cookie policy, and require fresh authenticated context before calling a previously selected public tool.

- Expose typed zero-quote settlement review details and preserve the explicit zero-quote Call guard. Guarded SDK Calls require strict single-submit compatibility; no automatic preflight or retry is added.

- Support caller-supplied `idempotency_key` on Calls and typed read-only `reconcile_call(key)` lookup for the original execution and settlement state. Keyed Calls require strict compatibility mode and remain single-submit. ([#436])

- Expose typed Probe one-of alternatives (`required_any_of`) and unsatisfied parameter groups (`missing_field_groups`), while retaining compatibility with older responses.

## [0.8.0] - 2026-10-04

### Fixed

- Declare email validation support required to import the bundled generated models in a clean installation.
- Restore Python 3.8 compatibility for client imports and request diagnostics.
- Reject empty Probe check lists in all framework schemas and the shared workflow.
- Expose the additive catalog `updated_at` field.
- Bound in-memory delegation token caches, evict expired credentials, and prevent exchanges started before clearing the cache from restoring old entries.

### Added

- Typed Capability Detail and paid Capability Query methods for the published public API; Query is never retried or replayed automatically.
- Opt-in Probe tools for framework adapters, preserving the default three-tool interface.
- Public SDK exceptions now expose a stable machine-readable `next_action` recovery contract, including settlement reconciliation guidance for uncertain Call outcomes.

### Changed

- Update adapter minimums to Pydantic AI 2.46.0, Agents SDK 0.22.3, and LangChain Core 0.3.86.

### Upgrade notes

- Enable the new adapter Probe tool with `include_probe=True`; existing applications keep their three-tool interface by default.
- Install CrewAI and the Agents adapter in separate environments when using their current releases; their provider SDK major requirements differ. For repository native CrewAI tests, use the `crewai` extra with the `test` group instead of the `dev` extra.
- Capability Query can spend credits and is never retried automatically. `max_credits` is a ceiling, not a reserved quote; review usage and settlement after an uncertain outcome.

## [0.7.3] - 2026-09-09

### Changed

- Preserve Provider-comparison prerequisites and require fresh Calls for current, latest, or date-sensitive data in the built-in Agent workflow, tool descriptions, examples, and packaged guidance. ([#362])

## [0.7.2] - 2026-09-07

### Fixed

- Reject incompatible Discover candidates in runnable and documented examples when supplied values violate the current parameter type or enum contract.

## [0.7.1] - 2026-09-07

### Changed

- Updated the built-in Agent prompt, tool descriptions, and runnable examples to prefer Discover → Call when the current contract is sufficient, keep Inspect conditional, and reject candidates with unsupported or unmet required inputs. ([#347])
- Refreshed the bundled generated models and API reference from the current public OpenAPI source without adding a new high-level client workflow. ([#301], [#315], [#319])

## [0.7.0] - 2026-08-10

### Added

- Added `AgentDelegationCredentialProvider` for RFC 8693 exchanges by registered confidential Agent Runtimes, with fail-closed audience/scope binding, constraint narrowing, memory-only caching, and no refresh-token support. ([#228])
- Added optional `model` attribution to `call()` and all framework adapters. ([#273])

## [0.6.0] - 2026-07-29

### Added

- Added credential-safe typed exceptions, immutable per-operation `RequestMetadata`, operation-aware `CredentialContext`, read/call timeout settings, and supported injection of a shared HTTP client or owned transport/connection limits. ([#273])

### Changed

- Paid `call()` operations are strict single-submit by default: they no longer retry `429`/`503`, follow HTTP redirects, or automatically replay after a legacy projection rejection. The deprecated `compatibility_mode="legacy_optional_fields"` opt-in preserves the old projection fallback when explicitly required. Read operations continue to use bounded `max_retries`. ([#273])

### Security

- Removed raw `httpx` request, response, transport exception, credential-provider exception, signed URL, and unredacted response-body data from public error/debug paths. Invalid JSON, failure envelopes, and schema-invalid success responses now cross the same credential-safe `QverisContractError` boundary. ([#273])

## [0.5.0] - 2026-07-23

### Added

- Added `view` / `lang` discover arguments and `respond_with` call projection support, including compact routing-card model fields. Defaults remain full; an explicit legacy `422 extra_forbidden` response triggers one retry without only the rejected optional field. ([#256])
- Added `QverisClient.probe()` with typed zero-cost schema, quote, coverage, and sample results. ([#259])

## [0.4.0] - 2026-07-18

### Added

- Native AutoGen, LlamaIndex, and Pydantic AI adapters, optional dependency extras, conformance tests, and runnable agent examples. ([#235])
- Added an async `CredentialProvider` protocol and `ApiKeyCredentialProvider`. Existing `QverisConfig.api_key` behavior remains compatible, while applications can supply short-lived bearer credentials without changing endpoint selection. ([#226])

### Changed

- Expanded the Python SDK framework-integration guide with a support matrix, dependency boundaries, current agent APIs, lifecycle requirements, and all six supported adapters. ([#235])
- Updated the LangChain/LangGraph example to use `langchain.agents.create_agent`, corrected CrewAI cleanup guidance, and quoted extras in shell install commands. ([#235])
- API reference pages are now generated from the public Python surface, with drift checks keeping the English and Chinese references aligned. ([#233])

### Fixed

- Framework adapters now share canonical tool schemas and Pydantic-safe JSON serialization; LlamaIndex rejects its unsafe synchronous wrapper with async guidance instead of creating a fresh event loop around the persistent client. ([#235])

## [0.3.2] - 2026-07-15

### Changed

- Releases now use PyPI Trusted Publishing with short-lived GitHub OIDC credentials and attestations for both wheel and source distributions. Package APIs and runtime behavior are unchanged. ([#222])

## [0.3.1] - 2026-07-14

### Fixed

- API endpoint overrides are normalized and validated as safe HTTP(S) URLs. Explicit `base_url` continues to override `QVERIS_BASE_URL`, and API keys never select the endpoint. ([#204])
- LangChain adapter: `search_id` is now optional in `qveris_call` and omitted from the request when absent — consistent with the OpenAI-Agents, CrewAI, and Vercel-AI adapters (the earlier consistency fix missed this adapter; caught by the new cross-adapter conformance suite). ([#157])

## [0.3.0] - 2026-07-09

### Added

- Framework adapters as optional extras: LangChain (`qveris[langchain]`), OpenAI Agents SDK (`qveris[openai-agents]`), and CrewAI (`qveris[crewai]`) — each exposes the discover/inspect/call workflow as native tools for that framework. ([#132], [#133], [#135])
- Per-session credit budget guard for the agent: `Agent(budget_credits=...)`. ([#130])
- Optional OpenTelemetry tracing (`qveris[otel]`): one span per discover/inspect/call with `qveris.*` attributes (tool_id, search_id, execution_id, elapsed_time_ms, credits); dependency-free no-op when opentelemetry is absent, and tracer faults never break a call. ([#141])
- Rate-limited (`429`) and transient (`503`) responses are retried automatically: honors `Retry-After` (measured against the response `Date` per RFC 9110), otherwise exponential backoff with jitter, bounded by `QverisConfig.max_retries` / `QVERIS_MAX_RETRIES` (default 3; `0` disables); `client.rate_limit_retries` surfaces backoff as pressure. ([#142])
- `ToolInfo` declares `capabilities`, `expected_cost`, `why_recommended`, and provider fields; explainable-routing example. ([#102], [#128])

### Fixed

- `QverisConfig(api_key=...)` explicit constructor values override environment variables again under pydantic 2.11+/2.12, without exposing the generic `API_KEY` / `BASE_URL` env names. ([#138])

### Removed

- `provider_logo_url` from type declarations (dropped from the public spec). ([#105])

## [0.2.1] - 2026-07-06

### Fixed

- Accept object-shaped tool categories in discover/inspect results (legacy string tags still supported); type widening recorded per review. ([#97])

## [0.2.0] - 2026-05-21

### Added

- First release of the typed client surface: `discover` / `inspect` / `call` / `usage` / `ledger` with pydantic v2 models for capabilities, billing, execution, and audit. ([#34])
- Generated OpenAPI contract models with drift CI. ([#48])
- `Agent` runtime: LLM tool loop over the QVeris workflow with streaming events.

[Unreleased]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.9.1...HEAD
[0.9.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.8.0...python-sdk-v0.9.0
[0.8.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.7.3...python-sdk-v0.8.0
[0.7.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.7.2...python-sdk-v0.7.3
[0.7.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.7.1...python-sdk-v0.7.2
[0.7.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.7.0...python-sdk-v0.7.1
[0.7.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.6.0...python-sdk-v0.7.0
[0.6.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.5.0...python-sdk-v0.6.0
[0.5.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.4.0...python-sdk-v0.5.0
[0.4.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.3.2...python-sdk-v0.4.0
[0.3.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.3.1...python-sdk-v0.3.2
[0.3.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.3.0...python-sdk-v0.3.1
[0.3.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.2.1...python-sdk-v0.3.0
[0.2.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.2.0...python-sdk-v0.2.1
[0.2.0]: https://github.com/QVerisAI/qveris-agent-toolkit/releases/tag/python-sdk-v0.2.0
[#222]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/222
[#235]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/235
[#233]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/233
[#204]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/204
[#226]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/226
[#157]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/157
[#142]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/142
[#141]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/141
[#138]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/138
[#135]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/135
[#133]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/133
[#132]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/132
[#130]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/130
[#128]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/128
[#105]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/105
[#102]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/102
[#97]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/97
[#48]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/48
[#34]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/34
[#259]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/259
[#256]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/256
[#273]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/273
[#301]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/301
[#315]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/315
[#319]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/319
[#347]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/347
[#362]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/362
[0.9.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/python-sdk-v0.9.0...python-sdk-v0.9.1
