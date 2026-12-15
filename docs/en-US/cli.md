# QVeris CLI

The official command-line tool for QVeris professional data and tool access. Discover services, inspect supported scope when needed, and call them directly from your terminal or agent framework.

For provider comparison, Inspect every candidate when current scope or a complete contract must be confirmed; a Discover summary is not confirmation. Probe every candidate when the comparison requires a current quote. Reuse may preserve an exact route, never business parameters or results: build parameters from the current request, and make a fresh Call for current, latest, today, or other time-sensitive data.

`@qverisai/cli` v0.13.3 is the latest tested release candidate; verify registry availability before installation. It includes OAuth Device Flow sessions, zero-cost parameter/quote probes, opt-in discovery and call projections, and Call model attribution while preserving API key compatibility.

**Why CLI?** CLI runs as a subprocess with structured output and on-demand discovery. It does not preload the full service catalog. Instructions, commands, and results still consume context tokens; QVeris MCP also exposes a compact tool surface.

## Installation

### One-liner (recommended)

```bash
curl -fsSL https://qveris.ai/cli/install | bash
```

The script checks Node.js 18+, installs `@qverisai/cli` globally, and adds it to your PATH.

### npm

```bash
npm install -g @qverisai/cli
```

### npx (no install)

```bash
npx @qverisai/cli discover "weather API"
```

### Requirements

- Node.js 18+
- No mandatory runtime dependencies; optional OS credential storage uses `@napi-rs/keyring`

---

## Quick Start

Use OAuth Device Flow without copying a key. If `QVERIS_API_KEY` is already configured, skip login.

```bash
qveris auth login
qveris discover "weather forecast API" --json
```

For a custom API service whose OAuth authorization server has a different origin, use the explicit `--issuer` option for `qveris auth login` alongside the custom `--base-url`. Use the issuer documented by that service. The API endpoint and resource stay bound to the selected API service; issuer and endpoint validation remain enforced. Requires CLI 0.13.3 or later.

This first example only discovers capabilities. `qveris login` remains the API-key path and prompts for masked key input; it is different from OAuth login. For an Agent without credentials, explicitly use the existing anonymous registration API described in [Authentication and trial lifecycle](/auth.md). Do not register a trial during diagnostics or discovery.

Call is a separate cost decision: choose a current result, build real parameters from its contract, and review its billing rule. Inspect missing contract detail and Probe when validation or a current quote is needed. See [Getting started](getting-started.md) before submitting a paid Call. `qveris init` is an optional guided Call workflow.

---

## Explicit public read-only discovery

Requires CLI **0.13.3 or later**; verify that the version is available from the package registry before using these examples. The default OAuth/API-key commands above remain authenticated.

Use a separate credential-free environment and CLI profile. `--public-read-only` rejects a configured key, OAuth session or trial credential instead of silently dropping it; an invalid key never falls back to public access.

```bash
qveris discover "web search" --public-read-only --limit 1 --json --base-url https://qveris.ai/api/v1
# If Discover returned a result, inspect its first selection:
qveris inspect 1 --public-read-only --json --base-url https://qveris.ai/api/v1
```

Only Discover and Inspect are allowed. Public reads create no account, key, trial credits or execution authority; results use a `pub_` context and exclude account-specific prices/balances. Do not combine this mode with identity/session proofs. On 401, report the authentication requirement; on 429, honor Retry-After and the bounded read retry policy. Never switch identities or register a trial to evade a limit.

To continue with Call, deliberately authenticate, preserve the selected tool/input intent, and run authenticated Inspect without the old public search_id. The CLI refreshes a selected public-session index when inspecting after login. Review the fresh contract, permissions and any necessary quote, then explicitly approve cost before Call. No extra Discover is mandatory solely for authentication upgrade. The [REST guide](/docs/rest-api) defines public input limits and errors.

## Explicit anonymous trial

For an Agent that has explicit trial permission and no existing credentials, use CLI **0.13.3 or later**. Verify that the version is published and the intended endpoint supports bounded trials before using it:

```bash
qveris auth trial --bounded
qveris auth status
```

The command privately saves a possession token **before** requesting a session, then explicitly activates one trial and securely stores its one-time API key. It reports the actual issued allowance and expiry; neither is a permanent promotional guarantee. It preserves configured API-key/OAuth credentials, including credentials added during preparation. Reading guides, Discover, doctor and installation never activate a trial.

This trial uses bounded quote admission: with original allowance G, confirmed consumption D and fresh quote q, the server requires q≤G, D<G and D+q<2G, permits one unresolved execution, and rejects unsupported pricing. This is not a hard final supplier-cost cap. Review the selected tool, inputs and authorized cost before Call. The ordinary REST/MCP/SDK paths enforce the issued policy; the explicit trial quote/execute adapter additionally requires its signed quote confirmation. Anonymous trials exclude the model gateway.

Rerun the same command to recover its saved original operation after a lost registration response. Never delete its journal or register a new identity to evade uncertainty, expiry or credit limits. If the server activated the trial but the one-time key was lost, recovery returns `TRIAL_KEY_RECOVERY_REQUIRED` rather than asking the server to reveal it again. Explicit `--export` in a private terminal can recover the saved key/proof, or the possession token alone when issuance is unknown. Never paste exported secrets into prompts, shared logs or issues. Without an OS credential store, `--allow-unencrypted-storage` is a deliberate opt-in for a trusted host's user-only file; it is never automatic.

Use the [human claim page](/claim?mode=bounded) to enter the possession proof privately, then verify a new account or sign in to the intended existing account and confirm the claim. Never give the Agent a human password, email code or primary login token. Claim automatically repays confirmed debt from formal credits after transfer; insufficient credits leave debt outstanding without blocking claim. A receipt is not a login token; the old trial key is revoked and formal access must be configured explicitly. Unknown claim/execution outcomes require original-operation lookup, never replay.

Bare `qveris auth trial` remains the legacy registration path for compatibility. It has separate budget and new-account-only claim semantics; it is not silently upgraded. A saved legacy trial cannot be replaced by adding `--bounded`. Unsupported endpoints fail explicitly without falling back. See the authoritative [authentication and claim guide](/auth.md). Humans using the website should [get started](/playground) or [connect their AI](/plugins).

## Commands

### `qveris init`

Client-side first-call wizard: resolve auth, discover and inspect a capability, call it, and finish with usage/ledger reconciliation guidance. This is a CLI onboarding workflow, not a server-side aggregate API.

```bash
qveris init [query] [flags]
```

| Flag | Description | Default |
|------|-------------|---------|
| `--query <query>` | Discovery query override | `weather forecast API` |
| `--params <json\|@file\|->` | Call parameters override | sample parameters when available |
| `--resume` | Reuse the last discovery session after a recoverable failure | false |
| `--dry-run` | Print planned discovery/call payload without executing the call | false |
| `--tool-id <id>` | Select a specific tool ID instead of the first result | first result |
| `--json` | Output machine-readable wizard state | false |

**Examples:**

```bash
qveris init
qveris init --query "stock price API"
qveris init --dry-run
qveris init --resume --params '{"city": "London"}'
```

The final step prints exact `qveris usage` and `qveris ledger` commands so you can reconcile the call.

### `qveris discover`

Search for API capabilities using natural language. Returns tool name, provider, ID, description, relevance score, success rate, latency, and billing rule metadata when available.

```bash
qveris discover <query> [flags]
```

| Flag | Description | Default |
|------|-------------|---------|
| `--limit <n>` | Max results to return | 5 |
| `--view <routing\|full>` | Compact routing cards or complete results | full |
| `--lang <zh\|en>` | Response language | server negotiation |
| `--json` | Output raw JSON | false |

**Examples:**

```bash
qveris discover "stock price API"
qveris discover "translate text to French" --limit 10
qveris discover "cryptocurrency market data" --json
qveris discover "weather forecast" --view routing --lang en
```

**Output fields per tool:**
- Tool name and provider
- `tool_id` (used for inspect/call)
- Description
- Relevance score, success rate, latency, billing rule summary
- Categories and region (if applicable)
- Execution-history badge (not a certification of correctness or reliability)

---

### `qveris inspect`

Optionally view full details when selection or valid request construction depends on missing/stale contract information, or candidates need comparison. Shows parameters with types, descriptions, enum values, provider info, and example parameters.

```bash
qveris inspect <tool_id|index> [flags]
```

| Flag | Description |
|------|-------------|
| `--discovery-id <id>` | Reference a specific discovery session |
| `--json` | Output raw JSON |

Numeric indexes (e.g., `1`, `2`) reference the last `discover` results.

**Examples:**

```bash
# By index from last discover
qveris inspect 1

# By tool ID
qveris inspect openweathermap.weather.current.v1

# Inspect multiple tools
qveris inspect 1 2 3
```

**Output includes:**
- Tool name, ID, description
- Provider name and description
- Region, latency, success rate, billing rule
- **Parameters:** name, type, required/optional, description, allowed values (enum)
- Example parameters
- Last execution record (if available)

---

### `qveris probe`

Validate candidate parameters and obtain a zero-cost quote without executing the capability.

```bash
qveris probe <tool_id|index> --params '{"city":"London"}' --checks schema,quote
```

`--checks` accepts `schema`, `quote`, `coverage`, and `sample`; `--live-budget` accepts `none`, `metadata`, and `sampled`. The current contract implements schema and quote. Coverage and sample may return `unknown`. Probe does not execute the capability or consume credits.

An estimated or malformed quote does not establish an execution budget, even when schema validation succeeds. Review cost and authorization before Call; use a server-enforced budget when a hard limit is required.

An explicitly inconsistent Probe tool identity or malformed restriction or constraint fields stop guarded execution. Probe responses that omit a tool identity remain supported.

---

### `qveris call`

Execute a capability with parameters. Returns structured result data, execution time, pre-settlement billing, and remaining credits. Final charge status is available through `qveris usage` and `qveris ledger`.

For a confirmed local empty path parameter, the response can include `parameter_guidance` to check current parameters without copying example values. Continue to follow `next_action` for settlement; this guidance does not establish the final charge or authorize another Call.

When a context Call performs a preflight, explicit credit, budget and execution restrictions remain in force. A balance check alone does not establish spending authorization.

When Probe reports unverified parameters, a passing schema check establishes structure only. Any object resolution declared by the capability contract must complete during execution; the original authorization and budget restrictions still apply.

An exact-tool Call cannot enforce `--max-credits` and rejects it before dispatch. For a hard credit limit, use a server-enforced credit budget or a supported zero-quote guard; a quote alone is not a cap.

```bash
qveris call <tool_id|index> [flags]
```

| Flag | Description | Default |
|------|-------------|---------|
| `--params <json\|@file\|->` | Parameters as JSON, file path, or stdin | `{}` |
| `--context <json\|@file\|->` | Copied v1 service/task context; refreshes discovery and validates only as needed | — |
| `--require-quote` | Require a current quote before a context Call | false |
| `--max-credits <n>` | Not supported for a context Call: the exact-tool execution endpoint has no server-enforced budget field | — |
| `--deny-region <list>` | Block comma-separated regions for a context Call | — |
| `--allow-side-effects` | Confirm explicitly reported dangerous side effects | false |
| `--allow-non-idempotent` | Confirm explicitly reported non-idempotent execution | false |
| `--discovery-id <id>` | Discovery session ID | auto from session |
| `--model <name>` | Model that selected and parameterized the call | — |
| `--max-size <bytes>` | Response size limit (-1 = unlimited) | 4KB (TTY) / 20KB (pipe) |
| `--respond-with <mode>` | `full`, `summary`, or `fields:<JSONPath,...>` | full |
| `--require-zero-quote` | Probe the current schema and quote; submit only with the server's exact zero-credit guard | false |
| `--idempotency-key <key>` | Reuse a stable key for one Call; use `qveris execution lookup <key>` to check an uncertain outcome | generated |
| `--dry-run` | Preview request without executing | false |
| `--codegen <lang>` | Generate code snippet after call | — |
| `--json` | Output raw JSON | false |

**Parameter input methods:**

```bash
# Inline JSON
qveris call 1 --params '{"city": "London"}'

# Record model attribution
qveris call 1 --params '{"city": "London"}' --model router-model-v1

# From file
qveris call 1 --params @params.json

# Copied installation-page context (no positional tool ID or old discovery ID)
qveris call --context @context.json --params @params.json

# From stdin
echo '{"city": "London"}' | qveris call 1 --params -

# Compact schema/size summary with a signed full-content URL
qveris call 1 --params '{"city": "London"}' --respond-with summary

# Select fields rooted at result.data
qveris call 1 --params '{"city": "London"}' --respond-with 'fields:$.temperature,$.humidity'

# Probe first and require the server to enforce an exact zero-credit quote
qveris call 1 --params '{"city": "London"}' --require-zero-quote
```

`--require-zero-quote` stops before Call unless Probe confirms the capability is executable, advertises `require_zero_quote_v1`, has a valid schema, and returns an exact quote of `0` credits. The Call also sends the top-level `require_zero_quote` contract flag. Calls carry an idempotency key, and uncertain responses get one read-only lookup with the same key. If lookup is still pending/unavailable or fails, preserve the printed key and run `qveris execution lookup <key>`. HTTP 409 conflicts are surfaced without automatic lookup so a previous result cannot be mistaken for this request. The CLI never resubmits the Call automatically.

Projection flags are opt-in. Paid calls are strict single-submit: the CLI does not retry `429`/`503`, follow HTTP redirects, refresh OAuth after `401` and replay, or remove a rejected projection field and resubmit. Projection rejections and invalid projections remain `422` errors. `QVERIS_MAX_RETRIES` continues to apply to read and audit commands only.

#### Copied service/task context

The installation page can copy a version 1 JSON template containing only public selection IDs and Unix-second timestamps. The CLI is the canonical consumer:

```bash
qveris call --context @context.json --params @params.json
```

`--context` is mutually exclusive with a positional tool ID and `--discovery-id`. The template is a selection hint, not parameters, authorization, availability, pricing, or execution proof. Supply parameters separately from the current user request.

Before any Call, the CLI performs a fresh Discover and uses only its new `search_id`. An exact-tool context uses the `tool_id` alone as the deterministic query. A service-only context uses task/service intent, returns refreshed candidates, and stops; it never guesses a tool. A complete Discover schema can complete parameter preflight. Inspect is used only when required contract detail is missing, and Probe only when schema/parameter validation, permission/pricing confirmation, explicit `--require-quote`, a budget cap, or paid risk requires it.

Context calls stop when current pricing is unknown, when preflight does not establish executability, or when a nonzero quote lacks verifiable authorization. Review the current cost and use an explicit direct Call only when the user has authorized it; a quote alone does not grant authorization or guarantee a final charge.

Free-only automatic context and init Calls send `require_zero_quote` to the server. Authenticated continuation from public discovery also requires a current exact zero quote and advertised support. The guarantee depends on the selected server enforcing this contract; a client cannot prove enforcement by an older server that silently ignores the field.

The `init` flow also stops before Call when discovery or inspection reports a restriction, or when pricing is unknown or not clearly free. Review the current contract and cost before an explicitly authorized direct Call.

Expiry invalidates the old availability, price, and permission snapshots, not safe task intent or public IDs; the CLI automatically refreshes instead of terminating. Any present non-free or ambiguous price signal, including human-readable `expected_cost`, is paid risk and requires a structurally valid credits quote. A Probe quote never reserves price or authorizes execution, so `--max-credits` is rejected for exact-tool context calls until their execution route accepts a server-enforced cap. Missing side-effect or idempotency metadata is reported as a warning and keeps a paid Call strict single-submit; only explicitly reported dangerous side effects or non-idempotency require their matching confirmation flags. Context validation uses a bounded iterative traversal, so hostile deep nesting returns a structured rejection instead of exhausting the call stack.

Safe recovery is automatic where the published contract provides enough proof: stale discovery is refreshed immediately, an incomplete schema triggers Inspect, and a missing exact tool triggers service rediscovery. A fallback is auto-selected only when exactly one current candidate reports the same explicit `service_id`; ambiguous or unproven candidates still require selection. A submitted Call is never replayed automatically. If an error carries an `execution_id`, the CLI performs one bounded Usage/Ledger reconciliation and reports unknown settlement when no final record exists. JSON results and failures include a stable `next_action` object, so agents do not need internal digest, evidence, or version details.

| Field | v1 contract |
|---|---|
| `context_version` | Integer `1`; a newer version is accepted only when it declares `context_min_consumer_version: 1` and no unsupported required capability |
| `context_issued_at` | Integer Unix seconds; no more than five minutes ahead of the local clock |
| `context_expires_at` | Integer Unix seconds; later than issue time and at most 24 hours after issue time; past values trigger refresh |
| `task_id` | Required public ID |
| `service_id` | Public ID; at least one of `service_id` or `tool_id` is required |
| `tool_id` | Exact public tool ID; at least one of `service_id` or `tool_id` is required |
| `template_id` | Optional public template ID; never template content or a prompt |
| `extensions` | Optional object with namespaced keys; values are never treated as execution parameters |
| `context_capabilities` | Optional capability names; unsupported optional capabilities are ignored with warnings |
| `context_required_capabilities` | Required consumer capabilities; unsupported requirements fail closed |
| `context_min_consumer_version` | Minimum compatible context consumer version |

Ordinary unknown fields are ignored and returned as machine-readable warnings. Duplicate fields, prototype-pollution keys, credentials, PII, prompts, raw payloads, and fields that could become execution parameters are rejected. IDs must be 1–128 characters, start with an ASCII letter or digit, and contain only ASCII letters, digits, `.`, `_`, `:`, `/`, or `-`.

- **Expired context:** the CLI preserves safe intent/public IDs and automatically refreshes current candidates and snapshots.
- **Unsupported/unsafe context:** upgrade for required capabilities or remove sensitive/executable content; rotate any exposed credential.
- **Re-discovery or inspection mismatch:** select a current result instead of forcing the old ID.
- **Validation or quote rejection:** correct `--params`, change budget policy, or select a returned fallback candidate. A quote is not a price reservation or execution authorization.
- **Permission or credit failure:** confirm account/capability access or credits for the configured endpoint.
- **Upstream failure or unknown settlement:** retain the `execution_id`; use `qveris usage --mode search --execution-id <id>` and `qveris ledger` before claiming a final charge outcome.

This generic path intentionally does not define a main-task service, billing rule, permission set, parameters, expected result, or settlement outcome. Those details require a separately approved service statement and current API responses.

**Dry run (no credits consumed):**

```bash
qveris call 1 --params '{"symbol": "AAPL"}' --dry-run
```

**Code generation:**

```bash
# Generate curl, Python, or JavaScript snippet after a successful call
qveris call 1 --params '{"symbol": "AAPL"}' --codegen curl
qveris call 1 --params '{"symbol": "AAPL"}' --codegen python
qveris call 1 --params '{"symbol": "AAPL"}' --codegen js
```

#### Response Truncation

For terminal use (TTY), results larger than 4KB are automatically truncated. The CLI shows:

- A preview of the truncated content
- An OSS download link (valid 120 minutes) for the full result
- The response JSON schema so you understand the data structure
- A hint: `Use --max-size -1 for full output`

For agent/script use (`--json` or piped output), the default increases to 20KB. Use `--max-size -1` for unlimited.

---

### `qveris mcp configure`

Generate MCP client configuration for Cursor, Claude Desktop, Claude Code, OpenCode, OpenClaw, or a generic stdio client. Print mode is the default and uses `YOUR_QVERIS_API_KEY` placeholders so the output is safe to paste into issues or docs. Placeholder output intentionally fails API key validation until you replace it or use `--include-key`.

```bash
qveris mcp configure --target cursor
qveris mcp configure --target cursor --write --include-key
qveris mcp configure --target claude-desktop --write --include-key
qveris mcp configure --target opencode --write --include-key
qveris mcp configure --target openclaw --write --include-key
qveris mcp configure --target claude-code
qveris mcp configure --target generic --json
```

Supported targets:

| Target | Output |
|--------|--------|
| `cursor` | `~/.cursor/mcp.json` |
| `claude-desktop` | Claude Desktop MCP config |
| `claude-code` | `claude mcp add` command |
| `opencode` | OpenCode local MCP config |
| `openclaw` | OpenClaw qveris plugin config |
| `generic` | Raw stdio server JSON |

Flags:

| Flag | Description |
|------|-------------|
| `--target <target>` | Target client. Defaults to `cursor` |
| `--output <path>` | Override config output path |
| `--write` | Write the generated config to disk |
| `--include-key` | Include the resolved API key instead of the placeholder |
| `--json` | Output machine-readable JSON |

### `qveris mcp validate`

Validate an MCP config file. Static validation checks config shape, QVeris entry presence, API key wiring, and expected canonical tools.

```bash
qveris mcp validate --target cursor
qveris mcp validate --target cursor --output ~/.cursor/mcp.json
```

Add `--probe` to start the configured stdio server and confirm the `discover`, `inspect`, `probe`, and `call` tools are visible via `tools/list`.

```bash
qveris mcp validate --target cursor --probe
```

`--probe` requires a runnable stdio command and a real `QVERIS_API_KEY`; it is not available for OpenClaw plugin configs.

---

### `qveris auth login/status/logout`

Use OAuth Device Flow on a local or headless terminal without copying an API key. The CLI discovers all OAuth endpoints from the selected API origin, opens the verification page, and polls at the server-provided interval.

```bash
qveris auth login
qveris auth status
qveris auth logout
```

Refresh credentials are rotated automatically and stored in the operating-system credential store. If no credential store is available, the CLI limits the credential to the current process by default. On a trusted headless host, add `--allow-unencrypted-storage` to explicitly persist the tokens in the user-only config file (`0600` permissions). `auth logout` attempts remote revocation before clearing local credentials. An explicitly configured API key keeps its existing priority and behavior.

The persisted OAuth session also remembers its API endpoint for later CLI processes. An explicit `--base-url` or `QVERIS_BASE_URL` still takes precedence and must match the session issuer.

Use `--no-browser --allow-unencrypted-storage` on a trusted headless host that has no operating-system credential store. Advanced integrations can narrow the request with `--scope <scopes>` and `--resource <url>`; both must match the server's published contract, and a custom scope must retain `offline_access` so the session can refresh safely.

### `qveris login` (API key)

Authenticate with your QVeris API key. Opens the browser to the API key page and prompts for masked input.

```bash
qveris login [flags]
```

| Flag | Description |
|------|-------------|
| `--token <key>` | Provide key directly (skip browser prompt) |
| `--no-browser` | Don't open browser |

```bash
# Interactive (opens browser → masked input)
qveris login

# Non-interactive
qveris login --token "sk-1_your-key-here"
```

The key is saved to `~/.config/qveris/config.json` with `0600` permissions (owner-only).

### `qveris logout`

Remove stored API key from config.

```bash
qveris logout
```

### `qveris whoami`

Show current auth status and key source, and validate against the API.

```bash
qveris whoami
```

### `qveris credits`

Check remaining credit balance.

```bash
qveris credits
```

### `qveris usage`

Query request-level usage audit without flooding Agent context. Defaults to `summary` mode and returns aggregates instead of full raw rows.
Summary mode requests service-side `summary=true` aggregates when available and falls back to bounded client-side aggregation for older deployments.

```bash
qveris usage [flags]
```

| Flag | Description |
|------|-------------|
| `--mode summary\|search\|export-file` | Output mode. Default: `summary` |
| `--start-date <YYYY-MM-DD>` | Range start |
| `--end-date <YYYY-MM-DD>` | Range end |
| `--bucket hour\|day\|week` | Aggregation bucket for summary |
| `--execution-id <id>` | Precise execution lookup |
| `--search-id <id>` | Precise search lookup |
| `--charge-outcome <value>` | `charged`, `included`, `failed_not_charged`, `failed_charged_review` |
| `--min-credits <n>` | Minimum credit amount |
| `--max-credits <n>` | Maximum credit amount |
| `--limit <n>` | Search row cap, default 10, hard max 50 |

Examples:

```bash
qveris usage --mode summary --bucket hour
qveris usage --mode search --execution-id <execution_id> --json
qveris usage --mode search --min-credits 30 --max-credits 100 --json
qveris usage --mode export-file --start-date 2026-05-01 --end-date 2026-05-04
```

### `qveris ledger`

Query final credit ledger entries without dumping full account history. Defaults to `summary` mode.
Summary mode requests service-side `summary=true` aggregates when available and falls back to bounded client-side aggregation for older deployments.

```bash
qveris ledger [flags]
```

| Flag | Description |
|------|-------------|
| `--mode summary\|search\|export-file` | Output mode. Default: `summary` |
| `--start-date <YYYY-MM-DD>` | Range start |
| `--end-date <YYYY-MM-DD>` | Range end |
| `--bucket hour\|day\|week` | Aggregation bucket for summary |
| `--entry-type <type>` | Filter by ledger entry type |
| `--direction consume\|grant\|any` | Filter by debit/credit direction |
| `--min-credits <n>` | Minimum absolute credit amount |
| `--max-credits <n>` | Maximum absolute credit amount |
| `--limit <n>` | Search row cap, default 10, hard max 50 |

Examples:

```bash
qveris ledger --mode summary --bucket day
qveris ledger --mode search --direction consume --min-credits 50 --json
qveris ledger --mode export-file --start-date 2026-05-01 --end-date 2026-05-04
```

`export-file` writes JSONL under `.qveris/exports/` and returns the path instead of printing every record.

---

### `qveris interactive`

Launch a REPL session for chained discover/inspect/call workflows. Session state (discovery ID, results) is held in memory and persisted to disk.

```bash
qveris interactive [flags]
```

Aliases: `qveris repl`

**REPL commands:**

| Command | Description |
|---------|-------------|
| `discover <query>` | Find capabilities |
| `inspect <index\|id>` | View tool details |
| `call <index\|id> {json}` | Execute with inline params |
| `codegen <curl\|js\|python>` | Generate code from last call |
| `history` | Show session state |
| `help` | Show commands |
| `exit` | Quit |

```bash
qveris> discover "crypto price API"
qveris> inspect 1
qveris> call 1 {"symbol": "BTC"}
qveris> codegen python
qveris> exit
```

---

### `qveris doctor`

Self-check diagnostics for a working first call. Checks Node.js version, the active API key or OAuth session, the API endpoint, then a free `discover` probe covering connectivity, credential validity, remaining credits, and response-shape conformance to the CLI contract. Each failure prints an actionable fix. Diagnostics consume no credits (discover is free). Add `--json` for machine-readable output.

```bash
qveris doctor
qveris doctor --json
```

### `qveris config`

Manage CLI settings.

```bash
qveris config <subcommand> [args]
```

| Subcommand | Description |
|------------|-------------|
| `set <key> <value>` | Set a config value |
| `get <key>` | Get a config value |
| `list` | List all settings with sources |
| `reset` | Reset to defaults |
| `path` | Print config file location |

**Config keys:** `api_key`, `default_limit`, `default_max_size`, `color`, `output_format`

### `qveris completions`

Generate shell completion scripts.

```bash
# Bash
eval "$(qveris completions bash)"

# Zsh
eval "$(qveris completions zsh)"

# Fish
qveris completions fish | source
```

### `qveris history`

Show current session state (last discovery query, results, age).

```bash
qveris history [--clear]
```

---

## Global Flags

Available on every command:

| Flag | Short | Description |
|------|-------|-------------|
| `--json` | `-j` | Output raw JSON (for agents/scripts) |
| `--api-key <key>` | | Override API key for this command |
| `--base-url <url>` | | Override API base URL |
| `--timeout <seconds>` | | Request timeout |
| `--no-color` | | Disable ANSI colors |
| `--verbose` | `-v` | Show detailed output |
| `--version` | `-V` | Print version |
| `--help` | `-h` | Show help |

Supports `--key=value` syntax and combined short flags (`-jv`).

Use `--` to end option parsing: `qveris discover -- --literal-query`.

---

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `QVERIS_API_KEY` | API authentication key | — |
| `QVERIS_BASE_URL` | Override API base URL | Built-in default |
| `QVERIS_DEFAULT_LIMIT` | Default discover limit | 5 |
| `QVERIS_DEFAULT_MAX_SIZE` | Default response size limit | 4096 |
| `XDG_CONFIG_HOME` | Config directory base | `~/.config` |
| `NO_COLOR` | Disable colors (standard) | — |
| `FORCE_COLOR` | Force colors even in pipes | — |

**Priority:** `--flag` > environment variable > config file > default

For the API endpoint specifically, resolution is `--base-url` > `QVERIS_BASE_URL` > stored OAuth session endpoint (when OAuth is active) > built-in default. API keys never select or replace the endpoint. Override values must be complete HTTP(S) URLs without credentials, query parameters, or fragments.

---

## Session Management

After each `discover`, the CLI saves session state to `~/.config/qveris/.session.json`:

- Discovery ID
- Query
- Base URL
- Non-secret authorization-context binding
- Result list (tool_id, name, provider)

Subsequent `inspect` and `call` commands auto-read this session, enabling numeric index shortcuts:

```bash
qveris discover "weather API"    # saves session
qveris inspect 1                  # uses index 1 from session
qveris call 2 --params '{...}'   # uses index 2 + discovery ID
```

Sessions expire after 30 minutes. Numeric indexes, implicit discovery IDs, and `init --resume` are accepted only when the current API endpoint and authorization context exactly match the session that created them. After switching endpoint or account, run Discover again. Use `qveris history` to view and `qveris history --clear` to reset.

This is last-discovery index/provenance state, not semantic intent routing or a complete schema cache. A new Discover replaces the indexes. Build each Call's business values from the current request, and Inspect if the saved summary does not contain the contract needed to do so safely.

---

## Agent / LLM Integration

Choose between connected tools and QVeris by task fit, data quality/freshness, cost, user constraints, and call overhead. QVeris is especially useful when a capability is missing, the provider is unknown, cross-provider comparison matters, fallback is needed, or the user requests it. The default QVeris path is `discover` → `call`; `inspect` and `probe` are conditional checks.

### Why CLI over MCP for agents?

| | CLI | MCP |
|---|---|---|
| **Token cost** | No upfront catalog schemas; command/result tokens still apply | Depends on client context handling and routing schemas |
| **Scalability** | On-demand discovery, no catalog preloading | Routing schemas stay separate from catalog size |
| **Output** | Deterministic, `--json` for parsing | Varies by client implementation |
| **Debugging** | Visible in terminal, `--dry-run` | Opaque, buried in MCP logs |

### Smart defaults

The CLI auto-detects agent vs human context:

| Context | `max_response_size` | Behavior |
|---------|---------------------|----------|
| Terminal (TTY) | 4KB | Human-friendly, auto-truncate |
| Piped / scripted | 20KB | Agent-friendly |
| `--json` flag | 20KB | Explicit agent mode |
| `--max-size N` | N | User override |

### Scripting example

```bash
# Discover once, then select from the returned contract instead of rank alone
DISCOVERY=$(qveris discover "weather forecast API" --json)
TOOL=$(printf '%s' "$DISCOVERY" | jq -r '.results[] | select(.params != null and ([.params[].name] | index("city")) != null and ([.params[] | select(.required == true) | .name] - ["city"] | length == 0)) | .tool_id' | head -1)
SEARCH_ID=$(printf '%s' "$DISCOVERY" | jq -r '.search_id')
test -n "$TOOL" || { echo "Inspect candidates: no city contract returned" >&2; exit 1; }
qveris call "$TOOL" --discovery-id "$SEARCH_ID" --params '{"city":"London"}' --json | jq '.result.data'
```

---

## Exit Codes

Following BSD `sysexits.h` conventions:

| Code | Constant | Meaning |
|------|----------|---------|
| 0 | `EX_OK` | Success |
| 2 | `EX_USAGE` | Bad arguments |
| 69 | `EX_UNAVAILABLE` | Service unavailable |
| 75 | `EX_TEMPFAIL` | Timeout or rate limit |
| 77 | `EX_NOPERM` | Auth error or insufficient credits |
| 78 | `EX_CONFIG` | Missing API key |

---

## Legacy Aliases

For backward compatibility, the following aliases are supported with deprecation warnings:

| Alias | Maps to |
|-------|---------|
| `search` | `discover` |
| `execute` | `call` |
| `invoke` | `call` |
| `get-by-ids` | `inspect` |
| `--search-id` | `--discovery-id` |

---

## Architecture

```
@qverisai/cli
├── bin/qveris.mjs           # Entry point
├── src/
│   ├── main.mjs              # Command dispatch + flag parsing
│   ├── commands/              # 12 command handlers
│   ├── client/api.mjs         # HTTP client (native fetch)
│   ├── client/auth.mjs        # API key resolution
│   ├── config/endpoint.mjs    # API endpoint resolution
│   ├── config/store.mjs       # Config file R/W (0600 perms)
│   ├── session/session.mjs    # Session persistence
│   ├── output/formatter.mjs   # Human-readable formatting
│   ├── output/codegen.mjs     # Code snippet generation
│   └── errors/handler.mjs     # Error handling + BSD exit codes
└── scripts/install.sh         # One-liner installer
```

**No mandatory runtime dependencies.** Core commands use Node.js built-in APIs; requires Node.js 18.2.0 or newer. OAuth credential storage optionally uses `@napi-rs/keyring`.

---

## Links

- Website: [QVeris website](/)
- GitHub: [QVerisAI/qveris-agent-toolkit](https://github.com/QVerisAI/qveris-agent-toolkit)
- npm: [@qverisai/cli](https://www.npmjs.com/package/@qverisai/cli)
- REST API: [docs/en-US/rest-api.md](rest-api.md)
- MCP Server: [docs/en-US/mcp-server.md](mcp-server.md)
- Get API Key: [Dashboard / API Keys](/account?page=api-keys)
