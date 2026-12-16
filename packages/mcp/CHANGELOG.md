# Changelog

All notable changes to `@qverisai/mcp` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Reject preflight responses for a different tool in the opt-in direct-resource host, including the post-approval quote recheck.


### Added

- Add an opt-in local experimental entrypoint for configured, bounded data retrieval with explicit host authorization and server-enforced zero-credit admission.

- Keep uncapped approval exercises from dispatching a call until an enforceable server-side price constraint is available.
- Explain unverified parameters and conditional execution-time resolution without changing Probe restrictions.

- Add parameter guidance for a specific trusted local path-parameter failure while retaining settlement recovery.

### Fixed

- Reject unsupported exact-tool credit caps before confirmation or execution and clarify budget guidance.

- Report explicit preflight recharge requirements as insufficient credits.

- Preserve eligible direct Calls after pricing-only checks without claiming input validation. Recommend only missing steps.

- Recommend inspecting the current contract for recognized contract conflicts instead of treating them as user parameter errors.

- Preserve catalog hints without adding a repeated Inspect and Probe recommendation.

- Return API errors consistently in text and structured MCP result channels.

## [0.15.1] - 2026-11-12

### Fixed

- Explain public-to-authenticated continuation and distinguish Probe runtime restrictions from catalog evidence.

- Count Unicode model identifier characters consistently with the advertised schema.

- Validate optional Call model identifiers before dispatch: use at most 128 characters without whitespace or control characters, or omit the field when the identifier is unknown.

## [0.15.0] - 2026-10-23

### Fixed

- Finish accepted HTTP tool operations before shutting down sessions, including operations whose clients disconnected; stop accepting new requests as shutdown begins.

- Report successful Calls with pending settlement review as manual review required, preserving execution results without replaying the Call.

- Expose the additive catalog `updated_at` field, matching the SDK contract surfaces.

### Added

- Expose typed zero-quote settlement review details and preserve an explicitly supplied false zero-quote guard in the Call request.

- Add host-controlled Call idempotency keys, read-only `lookup_execution`, and host-side `reconcileToolExecution(key)`. Add `require_zero_quote` for guarded execution after an exact zero-credit Probe; submitted Calls remain single-submit. ([#436])

- Expose typed Probe one-of alternatives (`required_any_of`) and unsatisfied parameter groups (`missing_field_groups`), while retaining compatibility with older responses.

- MCP success/error payloads now include machine-readable `next_action` guidance for authentication, required parameters, billing, retries, and unknown Call settlement.

## [0.14.6] - 2026-10-21

### Fixed

- Bound the number of nested tool-input elements before argument schema validation in hosted MCP servers, and expose the limit through `createQverisServer` options.
- Upgrade the MCP TypeScript SDK to the patched 1.32 line.

## [0.14.5] - 2026-09-10

### Changed

- Added an embedding option for hosted deployments to omit deprecated aliases from `tools/list` while retaining local compatibility and server-side resolution for stale callers. This keeps the canonical six-tool surface focused for new remote clients.

## [0.14.4] - 2026-09-09

### Changed

- Added a logo to the MCP Registry listing and switched the hosted endpoint from a manual API-key prompt to OAuth discovery. Updated requirements, quick starts, and VS Code setup instructions in all three locales, including the API-key fallback and separate China endpoint configuration.
- Preserve Provider-comparison prerequisites and require fresh Calls for current, latest, or date-sensitive data in MCP tool descriptions and runnable guidance. ([#362])

### Fixed

- Reject incompatible Discover candidates in the runnable Agent loop when supplied values violate the current parameter type or enum contract.

## [0.14.3] - 2026-09-07

### Changed

- Updated MCP tool descriptions and the runnable Agent loop to use Discover → Call when the returned contract is sufficient, reserve Inspect and Probe for explicit validation needs, and avoid implying semantic route memory in the stateless server. Candidate selection now rejects contracts with unsupported or unmet required inputs. ([#347])

## [0.14.2] - 2026-09-07

### Fixed

- Normalize finite numeric-string credit balances before MCP output validation, preserve documented `null` balances across credit-bearing response types, and degrade invalid balances to unavailable without discarding completed capability results. The canonical `call` tool and deprecated `execute_tool` alias now publish the same `number | null` contract while paid calls remain single-submit. ([#341])

## [0.14.1] - 2026-09-04

### Added

- Added complete MCP tool annotations (`title`, read-only, destructive, idempotent, and open-world hints) for every canonical tool and deprecated alias. The `call` family is conservatively marked as non-idempotent, destructive, and open-world. ([#316])

### Fixed

- Deprecated aliases now reuse their canonical tool's `outputSchema` as well as its input schema and safety annotations, preventing protocol metadata drift.

## [0.14.0] - 2026-08-10

### Added

- Added optional `model` attribution to the canonical `call` tool. ([#273])

## [0.13.0] - 2026-07-29

### Changed

- Paid `call` / `execute_tool` requests are now strict single-submit: the MCP client does not retry `429`/`503`, follow HTTP redirects, or remove a rejected projection field and resubmit. Read tools retain bounded retry behavior. ([#273])

### Security

- Constrained the Model Context Protocol SDK to its Node.js 18-compatible 1.29.x line and added a fixed `fast-uri` dependency floor to exclude the published URI host-confusion vulnerability.

## [0.12.0] - 2026-07-23

### Added

- Added optional `view` / `lang` inputs to `discover` and `respond_with` to `call`, with typed routing/summary response support. Defaults remain full; an explicit legacy `422 extra_forbidden` response triggers one retry without only the rejected optional field. ([#256])
- Added the canonical `probe` tool with typed zero-cost schema/quote results and an MCP `outputSchema`. ([#259])

## [0.11.0] - 2026-07-18

### Added

- Server Card auth metadata for hosted deployments ([#236]): `ServerCardRemote` supports the schema's `headers`/`variables` inputs, `ServerCardInfo.remoteHeaders` threads them through `startHttpServer`, and `bearerAuthHeaderInput()` builds an `Authorization: Bearer {api_key}` template whose variable is required + secret. `buildServerCard` rejects literal secret material in the card. Generated cards are validated in CI against the upstream Server Card schema vendored at a pinned commit (`schemas/README.md`); a separate non-blocking step probes the public `$schema` URL so "card invalid" and "upstream URL unavailable" never mix.
- The deprecated alias tools (`search_tools`, `get_tools_by_ids`, `execute_tool`) now declare the same `outputSchema` as their canonical counterparts, so MCP SDK clients validate alias results instead of silently skipping validation. Correction to the 0.9.0 notes: through 0.10.0 only the five canonical tools declared `outputSchema`, although alias calls always returned `structuredContent`. ([#237])

## [0.10.0] - 2026-07-14

### Changed

- Replaced legacy region and API-key-prefix routing with deterministic endpoint selection: `QVERIS_BASE_URL` overrides the built-in default, and endpoint overrides are validated before use. The official MCP Registry manifest now declares only `QVERIS_API_KEY` and the optional `QVERIS_BASE_URL`. ([#204])
- Upgraded the Vitest and coverage toolchain to audited Node.js 18-compatible releases and pinned the Vite 6 security floor used by tests. Published runtime dependencies are unchanged. ([#211])

## [0.9.0] - 2026-07-13

### Added

- An embedding API for independently operated Streamable HTTP services: asynchronous per-session server factories can require a caller bearer, receive it only during session construction, and rely on fingerprint binding to reject later credential changes. Credential validation and client policy stay outside the toolkit. ([#201])
- Fuller MCP spec surface ([#158]):
  - **Output schemas + structured content** — every tool declares `outputSchema` (loose, additive-friendly) and returns `structuredContent` alongside the JSON text, so clients consume typed results instead of re-parsing strings.
  - **Elicitation billing consent** — with `QVERIS_MCP_CONFIRM_CALLS=true` and an elicitation-capable client, a charged `call` asks the user to confirm first; declining cancels the call before any credits are spent. Off by default (headless agents unaffected); clients without elicitation proceed as before.
  - **Resources** — `qveris://server-card` (SEP-2127 card, also without a remote in stdio mode) and the `qveris://capability/{tool_id}` template serving full capability metadata, so users can browse/attach capability docs without a tool call.

### Changed

- Tool results and resource reads serialize as compact JSON instead of pretty-printed — indentation was ~35% of a `qveris_discover` payload in tokens, with no information loss. Matches the HTTP discovery endpoints, which were already compact. ([#120])

## [0.8.0] - 2026-07-09

### Added

- Streamable HTTP transport for remote MCP alongside the stdio default: per-session servers keyed by `Mcp-Session-Id`, optional inbound bearer auth (fail-closed on non-loopback binds), DNS-rebinding protection, request-body cap, and idle-session eviction. ([#139])
- Server Card (`GET {path}/server-card`) and MCP Catalog (`GET /.well-known/mcp/catalog.json`) discovery documents, so registries and crawlers can learn about the server without connecting. ([#140])
- Rate-limited (`429`) and transient (`503`) API responses are retried automatically: honors `Retry-After`, otherwise exponential backoff with jitter, bounded by `config.maxRetries` / `QVERIS_MAX_RETRIES` (default 3; `0` disables); `rateLimitRetryCount` exposes the backoff. ([#145])

### Changed

- Requires Node.js >= 18.2 (was >= 18.0): prompt HTTP-server shutdown uses `closeAllConnections`, added in 18.2. ([#139])

## [0.7.5] - 2026-07-07

### Fixed

- The server starts without `QVERIS_API_KEY`: MCP clients and registry scanners can list tools before credentials are configured; tool calls return an actionable error until a key is set. ([#126])

## [0.7.4] - 2026-07-07

### Fixed

- `mcpName` casing (`io.github.QVerisAI/mcp`) required by the official MCP Registry ownership validation. ([#122])

## [0.7.3] - 2026-07-06

### Added

- `ToolInfo` declares `capabilities`, `expected_cost`, `why_recommended`, and `provider_id`, matching current Discover/Inspect responses. ([#102])
- `mcpName` and MCP registry metadata (`server.json`, Smithery, Glama) for directory listings. ([#117])

### Removed

- `provider_logo_url` from type declarations (dropped from the public spec). ([#105])

## [0.7.2] - 2026-07-06

### Fixed

- Accept object-shaped tool categories in discover/inspect results (legacy string tags still supported). ([#97])
- Hardened MCP probe and call params/observability paths. ([#85])

## [0.7.1] - 2026-06-13

### Fixed

- Hardened process-entrypoint detection, including npm bin symlinks.

## [0.7.0] - 2026-05-21

### Added

- Generated OpenAPI contract types with drift CI. ([#48])
- Canonical qveris tool names standardized across surfaces. ([#31])

## [0.6.0] - 2026-05-06

### Added

- Context-safe `usage_history` and `credits_ledger` audit tools. ([#18])

## [0.5.0] - 2026-04-09

### Changed

- Tools renamed to `discover` / `inspect` / `call`; the previous names remain as deprecated aliases. ([#14])
- Multi-region (global/China) support improvements. ([#13])

## [0.4.0] - 2026-04-04

### Added

- China region (`qveris.cn`) support. ([#9])

### Changed

- Monorepo restructure. ([#8])

## [0.3.0] / [0.2.0] - 2026-04-04

- Version bumps / republish; no functional changes.

## [0.1.2] - 2026-04-04

### Fixed

- Handle empty/non-JSON success responses gracefully; `params_to_tool` documented as an object.

[Unreleased]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.15.1...HEAD
[0.15.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.14.6...mcp-v0.15.0
[0.14.4]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.14.3...mcp-v0.14.4
[0.14.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.14.2...mcp-v0.14.3
[0.14.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.14.1...mcp-v0.14.2
[0.14.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.14.0...mcp-v0.14.1
[0.14.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.13.0...mcp-v0.14.0
[0.13.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.12.0...mcp-v0.13.0
[0.12.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.11.0...mcp-v0.12.0
[0.11.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.10.0...mcp-v0.11.0
[0.10.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.9.0...mcp-v0.10.0
[0.9.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.8.0...mcp-v0.9.0
[0.8.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.5...mcp-v0.8.0
[0.7.5]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.4...mcp-v0.7.5
[0.7.4]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.3...mcp-v0.7.4
[0.7.3]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.2...mcp-v0.7.3
[0.7.2]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.1...mcp-v0.7.2
[0.7.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.7.0...mcp-v0.7.1
[0.7.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.6.0...mcp-v0.7.0
[0.6.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.5.0...mcp-v0.6.0
[0.5.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.4.0...mcp-v0.5.0
[0.4.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.3.0...mcp-v0.4.0
[0.3.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.2.0...mcp-v0.3.0
[0.2.0]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.1.2...mcp-v0.2.0
[0.1.2]: https://github.com/QVerisAI/qveris-agent-toolkit/releases/tag/mcp-v0.1.2
[#201]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/201
[#204]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/204
[#211]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/211
[#236]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/236
[#237]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/237
[#158]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/158
[#145]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/145
[#120]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/120
[#140]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/140
[#139]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/139
[#126]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/126
[#273]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/273
[#122]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/122
[#117]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/117
[#105]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/105
[#102]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/102
[#97]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/97
[#85]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/85
[#48]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/48
[#31]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/31
[#18]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/18
[#14]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/14
[#13]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/13
[#9]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/9
[#8]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/8
[#259]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/259
[#256]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/256
[#341]: https://github.com/QVerisAI/qveris-agent-toolkit/issues/341
[#347]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/347
[#362]: https://github.com/QVerisAI/qveris-agent-toolkit/pull/362
[0.15.1]: https://github.com/QVerisAI/qveris-agent-toolkit/compare/mcp-v0.15.0...mcp-v0.15.1
