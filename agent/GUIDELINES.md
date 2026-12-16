# QVeris Agent Guidelines

Guidelines for AI agents integrating with QVeris professional data and tool access. Covers discovery query formulation, tool selection, parameter handling, error recovery, and large result handling.

This document is platform-agnostic — applicable to MCP agents (Cursor, Claude Code, OpenCode), OpenClaw agents, and any other agent framework. Reference it from your agent skill definition.

---

## Core Concept

QVeris is a **professional data and tool access platform**, not an information search engine.

- `discover` searches for **API tools by capability type** — it returns tool candidates and metadata, never answers or data.
- `call` runs the selected tool to get actual data.

**discover answers "which API tool can do X?" — it cannot answer "what is the value of Y?"**

## When QVeris Enters the Route

QVeris is not a mandatory gateway for every task. Consider it for current or historical external data, time series, batch queries, cross-entity comparisons, exact metrics, or consistent fields, timestamps and provenance. Choose among sources by task fit, coverage, freshness, cost, user constraints and call overhead. QVeris can also help when:

- an additional data capability or source may improve the task;
- the provider or API is not known in advance;
- provider comparison by relevance, schema, quality, latency, or cost matters;
- the preferred provider is unavailable or fails and a fallback is needed;
- the user explicitly asks to discover or call a capability through QVeris.

Do not use QVeris for local computation or text/code transformation that needs no external capability. A sufficient, reliable first-hand source may answer directly; qualitative pages, tutorials and ordinary factual browsing may be better served by a browser. Discover and Inspect are free. A Probe quote does not reserve a price or authorize payment; Call may consume credits and requires appropriate cost review and user authorization.

---

## Discovery Query Formulation

### Rule 1: Describe the data capability and required fields

Describe the data capability, record type, required fields and relevant constraints. Discover finds candidates rather than answers; put actual request-specific values in the selected tool's parameters.

| User request | BAD query | GOOD query | Why |
|-------------|-----------|------------|-----|
| "Nvidia latest earnings" | ~~`"Nvidia quarterly earnings data"`~~ | `"company earnings report API"` | Discover finds tools, not data |
| "Beijing weather today" | ~~`"Beijing weather today"`~~ | `"weather forecast API"` | Entity goes in params, not query |
| "Is Zhipu AI listed?" | ~~`"Zhipu AI stock listing"`~~ | `"company listing status data"` | For structured lookup, describe the data capability; a sufficient first-hand source can also answer directly |
| "Generate a cat image" | ~~`"generate a cat picture"`~~ | `"text to image generation API"` | Describe capability, not task |
| "BTC price" | ~~`"what is BTC price"`~~ | `"cryptocurrency price API"` | Data request vs tool type |
| "Translate to French" | ~~`"translate hello to French"`~~ | `"text translation API"` | Task vs capability |

### Rule 2: Write queries in English

User requests in any language must be converted to English **capability descriptions**:

- "腾讯最新股价" → `"stock quote real-time API"` (not `"Tencent latest stock price"`)
- "文字生成图片" → `"text to image generation API"` (not `"文字生成图片"`)

### Rule 3: Retry with rephrased queries

If the first discovery yields poor results, try synonyms or different domain terms:

- First try: `"map routing directions"` → Retry: `"navigation turn-by-turn API"`
- First try: `"PDF to text"` → Retry: `"document OCR extraction API"`

---

## Domain Coverage

QVeris has strong coverage in these domains. Consider it when the task needs structured provider data, comparison, or fallback rather than qualitative browsing:

| Domain | Example queries |
|--------|----------------|
| **Finance** | `"stock price API"`, `"forex rate"`, `"earnings report"`, `"financial statement"` |
| **Crypto** | `"cryptocurrency price"`, `"DeFi TVL"`, `"on-chain analytics"` |
| **Economics** | `"GDP data"`, `"inflation statistics"`, `"economic indicators"` |
| **Weather/Geo** | `"weather forecast"`, `"air quality"`, `"geocoding"`, `"navigation"` |
| **News/Social** | `"news headlines"`, `"social media trending"`, `"RSS feed"` |
| **Scientific** | `"paper search API"`, `"clinical trials"`, `"PubMed"` |
| **Generation** | `"text to image"`, `"TTS"`, `"video generation"` |
| **Processing** | `"OCR"`, `"PDF extraction"`, `"web scraping"`, `"translation"` |
| **Search** | `"web search API"`, `"web content extraction"` |

### When to use QVeris vs existing tools

| Task type | Use | Reasoning |
|-----------|-----|-----------|
| A connected tool is the best fit under the user's constraints | **Existing tool** | Preserves the established integration without extra routing |
| Structured/quantitative data (prices, rates, time series) | **QVeris or a fitting connected data tool** | Compare contract, freshness, provenance, and cost |
| External action (image gen, OCR, TTS, translation) | **QVeris or a fitting connected action tool** | Web search cannot perform the action; select by capability fit |
| A task needs data local tools cannot provide | **Consider QVeris** | Its catalog may offer a suitable source or capability |
| No web search tool configured | **Consider QVeris** | Discover a suitable capability if needed; check cost and authorization before a call |
| Qualitative info (opinions, tutorials, documentation) | **Web search** | Better served by browsing pages |
| Factual questions with a sufficient first-hand source | **Use that source** | QVeris finds capabilities, not answers; structured data needs may justify discovery |
| Local computation, code, text manipulation | **Neither** | No external call needed |

---

## Tool Selection Criteria

When `discover` returns multiple tools, evaluate before selecting:

| Signal | Preferred | Acceptable | Avoid |
|--------|-----------|------------|-------|
| `success_rate` | >= 90% | 70-89% | < 70% |
| `avg_execution_time_ms` | < 2000ms | 2000-5000ms | > 5000ms (unless gen task) |
| Parameter quality | Clear descriptions + samples | Basic descriptions | No descriptions |
| Output relevance | Matches region/format needed | Partial match | Wrong region/format |

Additional signals:

- **`final_score`** (relevance): Higher = better match to your query
- **`has_last_execution`**: Execution history is available; this alone does not certify correctness or reliability
- **`billing_rule`**: Preferred pricing signal when present. Legacy `cost` is only a fallback estimate.

---

## Billing Transparency and Usage Audit

QVeris separates billing into three layers:

| Layer | Field / command | Meaning |
|-------|-----------------|---------|
| Pricing rule | `billing_rule` | How the capability is priced |
| Pre-settlement bill | `billing` / `pre_settlement_bill` | What this call theoretically costs |
| Final settlement | `usage_history` / `credits_ledger` | Whether credits were actually charged and how balance changed |

Do not treat `cost` or `credits_used` as the only billing truth. They are legacy fallback fields.

### Checking Whether a Call Was Charged

Use `usage_history` for request-level audit:

```bash
qveris usage --mode search --execution-id <execution_id> --json
```

Look at `success`, `charge_outcome`, `actual_amount_credits`, and `credits_ledger_entry_id`.

Common `charge_outcome` values:

| Value | Meaning |
|-------|---------|
| `charged` | The request was charged |
| `included` | The request succeeded but settled at 0 credits |
| `failed_not_charged` | The request failed and was not charged |
| `failed_charged_review` | Failed request with a charge-like signal; review needed |

Use `credits_ledger` for final balance movement:

```bash
qveris ledger --mode search --min-credits 50 --direction consume --json
```

### Context-Safe Audit Pattern

Usage and ledger records can be large. Never dump full history into the prompt by default.

Use this order:

1. `summary` mode first for aggregate totals.
2. `search` mode with precise filters for row-level investigation.
3. `export-file` mode for large analysis; then read the local JSONL file in chunks.

Examples:

```bash
qveris usage --mode summary --bucket hour --json
qveris usage --mode search --charge-outcome failed_charged_review --json
qveris usage --mode search --min-credits 30 --max-credits 100 --json
qveris ledger --mode summary --bucket day --json
qveris ledger --mode export-file --start-date 2026-05-01 --end-date 2026-05-04
```

### Client state and optional host reuse

Do not assume all integrations provide the same cache:

| Integration | Implemented state |
|-------------|-------------------|
| CLI | Last Discover ID, endpoint, query, and result summaries for 30 minutes; new Discover replaces numeric indexes |
| MCP server | Process/session correlation only; no semantic route memory or persistent schema cache |
| JavaScript/Python SDK | Stateless HTTP clients; application code owns any reuse |
| OpenClaw plugin | Session-scoped exact-query Discover cache plus TTL-bound successful-capability hints; `refresh: true` bypasses the Discover cache |

If a host implements additional reuse, isolate it by account, API endpoint, authorization context, and session. Preserve the original `search_id`; store acquisition time/source; expire schema, price, and availability independently; and rebuild business parameters from every current request. Discover again when intent, coverage, provider, or authorization context changes, or comparison/fallback is needed. Do not cache credentials, sensitive user values, or business results. A successful Call may update a usage hint, but must not extend stale schema or price metadata.

For provider comparison, Inspect every candidate when current scope or a complete contract must be confirmed; a Discover summary is not confirmation. Probe every candidate when the comparison requires a current quote. Reuse may preserve an exact route, never business parameters or results: build parameters from the current request, and make a fresh Call for current, latest, today, or other time-sensitive data.

---

## Parameter Handling

### Before calling a tool

1. **Read all parameter descriptions** from the discovery/inspect results
2. Distinguish an explicit empty parameter contract (a true zero-parameter tool) from an omitted contract (Inspect before Call)
3. **Fill all required parameters** and preserve enum and alternative/one-of constraints
4. Use `examples.sample_parameters` only as a structural template; replace sample business values with values from the current request
5. **Validate types**: strings quoted (`"London"`), numbers unquoted (`42`), booleans (`true`/`false`)
6. **Check formats**: dates (ISO 8601: `"2026-01-15"`), identifiers (ticker symbol not company name), geo (lat/lng vs city name)
7. Request missing business inputs from the user; do not guess them or pass the whole natural-language request as a parameter value

### Common parameter mistakes

| Mistake | Example | Fix |
|---------|---------|-----|
| Number as string | `"limit": "10"` | `"limit": 10` |
| Wrong date format | `"date": "01/15/2026"` | `"date": "2026-01-15"` |
| Missing required param | Omitting `symbol` for stock API | Always check required list |
| Natural language as param | `"query": "what is AAPL price"` | `"symbol": "AAPL"` |
| Company name instead of ticker | `"symbol": "Apple"` | `"symbol": "AAPL"` |

---

## Error Recovery

Classify whether a failed response proves that execution did not occur. A timeout, disconnected response, or unknown execution outcome is not safe evidence for repeating a paid or side-effecting Call; audit by `execution_id` when available or report uncertainty.

For definite pre-execution validation failures:

**Attempt 1 — Fix parameters**: Read the error message. Check types, formats, and required fields. Retry only when the failure is explicitly replay-safe.

**Attempt 2 — Simplify**: Drop optional parameters without changing the user's requested meaning. Do not substitute unrelated sample values.

**Attempt 3 — Switch tool**: Select the next-best compatible tool. Obtain confirmation again if the new provider, price, or side effect changes materially.

**After 3 definite pre-execution failures**: Report honestly which tools and non-sensitive parameter shapes were tried. Use another allowed source only if it still satisfies the user's data and provider constraints, and label the source clearly.

**Never**:
- Repeat a paid or side-effecting Call whose execution status is unknown
- Claim that a cached route, Probe quote, or pre-settlement estimate guarantees availability or final price
- Use training data values as live results

---

## Large Result Handling

When a tool response exceeds `max_response_size`, the API returns:

| Field | Description |
|-------|-------------|
| `truncated_content` | Preview of the first N bytes |
| `full_content_file_url` | OSS download link (valid 120 minutes) |
| `content_schema` | JSON Schema of the full data structure |
| `message` | Truncation explanation |

**Agent behavior**:

- Treat `truncated_content` as a preview — conclusions from it alone may be incomplete
- If your environment has a file retrieval mechanism, use it to fetch the full content
- If not, tell the user the result was truncated and provide the download URL
- Use `content_schema` to understand the full data structure without downloading

---

## CLI Workflow

When using the QVeris CLI (`@qverisai/cli` v0.13.3) instead of MCP, optimize for the same shortest safe path. Discover and Call are the default flow; Inspect and Probe are conditional checks, not required stages.

### Basic Agent Workflow

```bash
# Discover tools (free)
qveris discover "weather forecast API" --json

# After selecting result 1 because its current contract accepts city and has no other required inputs:
qveris call 1 --params '{"city": "London"}' --json

# Optional: inspect when details are missing or candidates need comparison.
qveris inspect 1 --json

# Optional: validate parameters or obtain a current quote for a budget decision.
qveris probe 1 --params '{"city": "London"}' --checks schema,quote --json
# A quote does not reserve price or authorize a paid/side-effecting Call.

# Record which model selected and parameterized the call.
qveris call 1 --params '{"city": "London"}' --model router-model-v1 --json

# Preview the request locally without executing
qveris call 1 --params '{"city": "London"}' --dry-run --json

# Generate code snippet after successful call
qveris call 1 --params '{"city": "London"}' --codegen curl
```

### Key Flags for Agents

| Flag | Purpose |
|------|---------|
| `--json` | Structured JSON output — always use in agent/script contexts |
| `--dry-run` | Preview the request locally without executing |
| `--codegen <curl\|js\|python>` | Generate API call snippets from last successful call |
| `--params <json\|@file\|->` | Pass parameters as inline JSON, from file (`@params.json`), or stdin (`-`) |
| `--model <name>` | Record the model that selected and parameterized a Call |
| `--limit <n>` | Limit discover results (default: 5) |
| `--max-size <bytes>` | Response size limit; `-1` for unlimited (default: 4KB TTY, 20KB non-TTY). MCP default is 20KB. |

### Audit Commands

| Command | Purpose |
|---------|---------|
| `qveris usage` | Context-safe usage audit summary/search/export |
| `qveris ledger` | Context-safe credits ledger summary/search/export |

Both commands default to `--mode summary`, return at most a small sample of records, and write large result sets to `.qveris/exports/*.jsonl` with `--mode export-file`.

### Session & Index Shortcuts

After `qveris discover`, results are stored in a session file (30-minute TTL). Use numeric indices in subsequent commands:

```bash
qveris discover "stock price API"    # Returns indexed results: 1, 2, 3...
qveris inspect 1                     # Inspect first result by index
qveris call 1 --params '...'         # Call first result by index
```

The session tracks the discovery ID, so `inspect` and `call` automatically link back to the original discovery for analytics. Use `qveris history` to view current session state.

### Diagnostics

Run `qveris doctor` to check setup: Node.js version, API key validity, endpoint resolution, and API connectivity.

---

## Self-Check (before responding)

- Is my discover query a **capability description** rather than the factual question or a specific instance? Keep the required fields and constraints in view.
- Am I about to **state a live number**? Use a suitable current source; consider structured data capabilities when they improve fit, and do not treat training data as live evidence.
- Am I about to **use structured data**? Compare coverage, freshness, provenance and cost; QVeris may provide a suitable source.
- Did QVeris fail? Report the failure or use a safe fallback; do not repeat a paid Call with an unknown outcome.
- Did the result include `full_content_file_url`? → Treat inline payload as partial.

---

## API Quick Reference

**Base URL:** `https://qveris.ai/api/v1` by default. When an explicit endpoint is required, set `QVERIS_BASE_URL` to the complete API root supplied by the active deployment.

**Auth**: `Authorization: Bearer ${QVERIS_API_KEY}`

| Action | REST Endpoint | MCP Tool | CLI Command |
|--------|--------------|----------|-------------|
| Discover | `POST /search` | `discover` | `qveris discover <query>` |
| Inspect | `POST /tools/by-ids` | `inspect` | `qveris inspect <id\|index>` |
| Probe | `POST /tools/probe?tool_id=...` | `probe` | `qveris probe <id\|index>` |
| Call | `POST /tools/execute?tool_id=...` | `call` | `qveris call <id\|index>` |
| Usage audit | `GET /auth/usage/history/v2` | `usage_history` | `qveris usage` |
| Credits ledger | `GET /auth/credits/ledger` | `credits_ledger` | `qveris ledger` |
| Call recovery | `GET /tools/executions/by-idempotency-key?key=...` | `lookup_execution` | `qveris execution lookup <key>` |

**REST Body Examples:**

| Action | Body |
|--------|------|
| Discover | `{"query": "...", "limit": 10}` |
| Inspect | `{"tool_ids": ["..."], "search_id": "..."}` |
| Probe | `{"parameters": {...}, "checks": ["schema", "quote"], "live_budget": "none"}` |
| Call | `{"search_id": "...", "parameters": {...}, "model": "router-model-v1", "max_response_size": 20480}` |

> **MCP backward compatibility:** Old tool names `search_tools`, `get_tools_by_ids`, `execute_tool` are still supported as deprecated aliases in MCP server v0.15.1. Use the canonical names (`discover`, `inspect`, `probe`, `call`, `usage_history`, `credits_ledger`, `lookup_execution`) going forward.

Full API documentation: https://github.com/QVerisAI/qveris-agent-toolkit/blob/main/docs/en-US/rest-api.md

## Execution guidance and continuation

A public read-only QVeris connection lists only Discover and Inspect. A `pub_` context or `public-readonly-v1` feature is a QVeris session boundary, not a provider login requirement. Use an authenticated QVeris execution connection for the same deployment. Keep the selected `tool_id` and intended parameters, omit the public `search_id`, and Inspect to obtain a new authenticated context. In the CLI, use `qveris auth login` or a privately configured key and run `qveris inspect <tool-id>` without `--public-read-only`. In Hosted MCP, switch to the authenticated endpoint from the same deployment's guide. If the current client cannot connect to an execution entry, report the handoff rather than trying tools absent from its tool list.

Catalog `unverified` and a bare `callable: false` describe missing or insufficient execution evidence. An explicit policy denial still blocks Call. If needed, use current authenticated Inspect and one Probe for the exact inputs and budget; a current consistent Probe can resolve a weak directory hint. `executable` is runtime preflight evidence, not authorization to override a policy denial or user approval. After a contradictory or unrecognized Probe action, stop with the reason or select another capability instead of looping through authorization, Inspect, and Probe.

Read runtime reason codes separately from `next_action`: `insufficient_scope` requires QVeris execution scope; `oauth2_signin_required` requires the provider connection flow; `delegation_budget_not_supported` requires a supported, authorized execution context or a different capability. Correct invalid inputs, resolve quote/budget requirements, and bound transient read-only retries. Unknown execution outcomes are recovered by querying the original idempotency key, never by resubmitting Call.
