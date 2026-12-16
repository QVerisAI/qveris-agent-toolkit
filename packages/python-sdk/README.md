# QVeris Python SDK

Async Python SDK for discovering and calling real-world capabilities, with conditional inspection/preflight and task-driven audit from your own agents or applications.

Consider QVeris for current or historical structured data, time series, batch queries, cross-entity comparisons, or consistent fields and provenance. A sufficient first-hand source or local computation may be a better fit. Discover and Inspect are free; Call may consume credits and requires cost review and user authorization.

## Install

```bash
pip install qveris
```

For local development in this monorepo:

```bash
cd packages/python-sdk
uv run --extra dev python -m pytest
```

## Configuration

```bash
export QVERIS_API_KEY="sk-..."
```

`QverisConfig` also accepts explicit values:

```python
from qveris import QverisClient, QverisConfig

client = QverisClient(QverisConfig(api_key="sk-...", base_url="https://qveris.ai/api/v1"))
```

Endpoint priority is `QverisConfig(base_url=...)` > `QVERIS_BASE_URL` > the built-in default. API keys never select the endpoint. Overrides must be HTTP(S) URLs without credentials, a query string, or a fragment.

Applications that manage short-lived credentials can pass an async provider
instead of `api_key`:

```python
import os
from qveris import CredentialContext, QverisClient, QverisConfig

class EnvironmentCredentialProvider:
    async def get_credential(self, context: CredentialContext) -> str:
        return os.environ["QVERIS_API_KEY"]

client = QverisClient(
    QverisConfig(api_key=None),
    credential_provider=EnvironmentCredentialProvider(),
)
```

The provider receives the resolved API `resource`, configured `audience` and
requested `scopes`. Configure either `api_key` or `credential_provider`, never
both. A provider does not select or change the API endpoint.

For a registered confidential Agent Runtime, exchange a user's OAuth access
token for a short-lived, non-refreshable delegation token:

```python
import os
from qveris import (
    AgentDelegationConstraints,
    AgentDelegationCredentialProvider,
    QverisClient,
    QverisConfig,
)

resource = "https://api.qveris.ai/tools"
provider = AgentDelegationCredentialProvider(
    token_endpoint="https://qveris.ai/api/v1/oauth/token",
    client_id=os.environ["QVERIS_AGENT_CLIENT_ID"],
    client_secret=os.environ["QVERIS_AGENT_CLIENT_SECRET"],
    subject_credential_provider=current_user_credential_provider,
    resource=resource,
    scopes=("tools.inspect", "tools.execute"),
    constraints=AgentDelegationConstraints(
        tool_ids=("openweathermap.weather.retrieve.v2",),
        max_credits=25,
    ),
)
client = QverisClient(
    QverisConfig(
        api_key=None,
        credential_audience=resource,
        credential_scopes=("tools.execute",),
    ),
    credential_provider=provider,
)
```

Keep the confidential client secret on a trusted server; do not embed this
provider in browser or mobile code. Delegation tokens stay in memory, are never
refreshed, and fail closed when the requested audience or scopes exceed the
configured ceiling.

A credential provider supplies the bearer value that authenticates requests to
the QVeris API itself. It is unrelated to the data and tool providers in the
service catalog: their upstream credentials are managed by the platform and
never pass through the SDK.

## Canonical Workflow

```python
import asyncio
import math
from qveris import QverisClient

def matches_type(kind, value):
    return {
        "string": lambda: isinstance(value, str),
        "integer": lambda: isinstance(value, int) and not isinstance(value, bool),
        "number": lambda: isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value),
        "boolean": lambda: isinstance(value, bool),
        "array": lambda: isinstance(value, list),
        "object": lambda: isinstance(value, dict),
    }.get(kind, lambda: False)()

def supports_request(tool, params):
    if tool.params is None:
        return False
    definitions = {p.name: p for p in tool.params}
    if len(definitions) != len(tool.params):
        return False
    return all(not p.required or p.name in params for p in tool.params) and all(
        (p := definitions.get(name)) is not None
        and matches_type(p.type, value)
        and (p.enum is None or any(allowed == value and
             isinstance(allowed, bool) == isinstance(value, bool) for allowed in p.enum))
        for name, value in params.items()
    )

async def main():
    client = QverisClient()
    try:
        discovered = await client.discover("weather forecast API", limit=5)
        params = {"city": "London"}
        selected = next(
            (tool for tool in discovered.results
             if supports_request(tool, params)),
            None,
        )
        if selected is None:
            inspected = await client.inspect(
                [tool.tool_id for tool in discovered.results[:3]],
                search_id=discovered.search_id,
            )
            selected = next(
                (tool for tool in inspected.results
                 if supports_request(tool, params)),
                None,
            )
        if selected is None:
            raise RuntimeError("No candidate exposed a compatible current contract")

        result = await client.call(
            selected.tool_id,
            params,
            search_id=discovered.search_id,
            max_response_size=20480,
        )

        usage = await client.usage(execution_id=result.execution_id, summary=True)
        ledger = await client.ledger(summary=True, limit=5)

        print(result.success, result.billing, usage.total, ledger.total)
    finally:
        await client.close()

asyncio.run(main())
```

Use Inspect only when selection or valid request construction needs missing/stale contract detail, and Probe only for parameter validation or a current quote required by a budget decision. A Probe quote is not a price reservation or user authorization.

For provider comparison, Inspect every candidate when current scope or a complete contract must be confirmed; a Discover summary is not confirmation. Probe every candidate when the comparison requires a current quote. Reuse may preserve an exact route, never business parameters or results: build parameters from the current request, and make a fresh Call for current, latest, today, or other time-sensitive data.

The SDK is stateless for routing: it does not persist semantic intent, schema, price, or business results. Preserve a Discover result's real `search_id` in the active application flow. If your host adds reuse, isolate it by account/API endpoint/authorization/session, rebuild business values from the current request, and expire schema, price, and availability metadata; never invent attribution or cache credentials/sensitive values.

First-class typed APIs:

| Method | REST endpoint | Purpose |
|--------|---------------|---------|
| `discover(query, ..., view=None, lang=None)` | `POST /search` | Find capabilities; `view="routing"` returns compact routing cards |
| `inspect(tool_ids, ...)` | `POST /tools/by-ids` | Fetch full capability metadata |
| `call(tool_id, parameters, ..., model=None, respond_with=None)` | `POST /tools/execute` | Execute a selected capability with strict single-submit semantics and optional model attribution |
| `usage(...)` | `GET /auth/usage/history/v2` | Audit request status and charge outcome |
| `ledger(...)` | `GET /auth/credits/ledger` | Inspect final credit balance movements |

Omitting `respond_with` preserves compatibility auto-delivery with a 20KB default inline limit and overflow envelope. Explicit `respond_with="full"` forces complete inline `result.data`, takes precedence over a finite `max_response_size`, and reports `response_too_large` at the platform hard limit instead of truncating. Summary delivery is independent of `max_response_size`.

Backward-compatible aliases remain available: `search_tools`, `get_tools_by_ids`, and `execute_tool`.

Projection arguments are never sent unless explicitly configured. A paid `call()` is strict single-submit by default: it does not retry `429`/`503`, follow HTTP redirects, retry transport/timeout failures, or replay a rejected optional field. If an older service requires projection fallback, `compatibility_mode="legacy_optional_fields"` explicitly opts into one deprecated replay and records it in `response.request_metadata`.

## Typed Models

The SDK exposes Pydantic v2 models for the main QVeris Agent External Data & Tool Harness surfaces:

- Capability metadata: `ToolInfo`, `ToolParameter`, `ToolStats`
- Billing: `BillingRule`, `CompactBillingStatement`, `BillingChargeLine`
- Execution: `ToolExecutionResponse`
- Audit: `UsageHistoryResponse`, `UsageEventItem`
- Credits ledger: `CreditsLedgerResponse`, `CreditsLedgerItem`

Models allow additive API fields so newer backend metadata does not break older SDK clients.

## Agent Runtime

`qveris.Agent` wraps the same workflow into an LLM tool loop. It exposes canonical `discover`, `inspect`, and `call` tool definitions to OpenAI-compatible providers.

For built-in `call` operations, `Agent` automatically forwards `AgentConfig.model`
as agent-owned Call attribution; generated tool arguments cannot override it.

```python
import asyncio
from qveris import Agent, Message

async def main():
    agent = Agent()
    try:
        messages = [Message(role="user", content="Find a weather capability and explain its parameters.")]
        async for event in agent.run(messages):
            if event.type == "content" and event.content:
                print(event.content, end="", flush=True)
    finally:
        await agent.close()

asyncio.run(main())
```

Set `OPENAI_API_KEY` and optional `OPENAI_BASE_URL` for the default OpenAI-compatible provider, or pass your own `LLMProvider`.

## Integration Patterns

Use the SDK at the level that matches your application:

- Direct typed client: call `discover`, `inspect`, `call`, `usage`, and `ledger` from your own code.
- Built-in streaming agent: use `Agent.run(messages)` and consume `StreamEvent` values for content, tool calls, tool results, metrics, and errors.
- Built-in non-streaming agent: use `Agent.run(messages, stream=False)` when your UI wants complete assistant turns plus events.
- Final text only: use `Agent.run_to_completion(messages)`.
- Bring your own loop: pass `DISCOVER_TOOL_DEF`, `INSPECT_TOOL_DEF`, and `CALL_TOOL_DEF` to your LLM provider, then route tool calls through `QverisClient.handle_tool_call(...)`.

## Rate limiting & retries

The client transparently retries rate-limited (`429`) and transient (`503`) responses for read and audit operations: it honors the `Retry-After` header when present, otherwise backs off exponentially with full jitter. Paid `call()` requests never inherit this retry policy.

```python
# Default is 3 retries; tune via config or QVERIS_MAX_RETRIES.
client = QverisClient(QverisConfig(max_retries=5))
# ... after some calls under load:
print(client.rate_limit_retries)  # how many times it backed off (pressure, not failures)
```

Set `max_retries=0` to disable read-operation retrying. Rate-limit backoff is retried pressure rather than failure — inspect `client.rate_limit_retries` to observe it instead of treating the retried `429`s as errors. Every typed response and SDK error exposes immutable `request_metadata` with physical attempt, retry, compatibility replay, request ID, and elapsed-time counts.

## Custom LLM Providers

The default `Agent()` uses the built-in OpenAI-compatible provider. For non-OpenAI-compatible model APIs, implement `LLMProvider` and pass it to `Agent`:

```python
from typing import AsyncGenerator, List
from openai.types.chat import ChatCompletionToolParam
from qveris import Agent
from qveris.config import AgentConfig
from qveris.llm.base import LLMProvider
from qveris.types import ChatResponse, Message, StreamEvent

class MyProvider(LLMProvider):
    async def chat_stream(
        self,
        messages: List[Message],
        tools: List[ChatCompletionToolParam],
        config: AgentConfig,
    ) -> AsyncGenerator[StreamEvent, None]:
        ...

    async def chat(
        self,
        messages: List[Message],
        tools: List[ChatCompletionToolParam],
        config: AgentConfig,
    ) -> ChatResponse:
        ...

agent = Agent(llm_provider=MyProvider())
```

## Agent framework adapters

Optional extras expose the same `qveris_discover` / `qveris_inspect` / `qveris_call` workflow as native framework tools. The base package does not import any framework dependency.

| Framework | Native tool | Install |
|-----------|-------------|---------|
| LangChain / LangGraph | `StructuredTool` | `pip install "qveris[langchain]"` |
| OpenAI Agents SDK | `FunctionTool` | `pip install "qveris[openai-agents]"` |
| CrewAI | `BaseTool` | `pip install "qveris[crewai]"` |
| AutoGen | `autogen_core.tools.FunctionTool` | `pip install "qveris[autogen]"` |
| LlamaIndex | `llama_index.core.tools.FunctionTool` | `pip install "qveris[llamaindex]"` |
| Pydantic AI | `pydantic_ai.Tool` | `pip install "qveris[pydantic-ai]"` |

```python
from qveris import QverisClient
from qveris.integrations.pydantic_ai import get_qveris_tools  # choose one adapter module

client = QverisClient()
tools = get_qveris_tools(client, session_id="optional-correlation-id")
# Pass `tools` to your framework's agent, then `await client.close()`.
```

Adapter extras install the framework's tool/core package. A complete agent may also need the framework runtime and its model-provider package; see the [Python SDK guide](../../docs/en-US/python-sdk.md#framework-integrations) and runnable examples below. CrewAI is the lifecycle exception: its synchronous bridge must be closed with `qveris.integrations.crewai.aclose(client)`. LlamaIndex tools are async-only; use `await tool.acall(...)` or an async agent workflow.

## Observability (OpenTelemetry)

`discover` / `inspect` / `call` emit one OpenTelemetry span each, so you can trace QVeris activity and correlate it with the usage/ledger records. Tracing is **dependency-free and best-effort**:

- If `opentelemetry-api` is not importable (install it with `pip install 'qveris[otel]'`), the helpers are a no-op — no overhead, no behavior change.
- If it is importable but no tracer provider is configured, spans go to OpenTelemetry's default no-op provider (near-zero cost, nothing exported).
- Configure a provider + OTLP exporter and the spans flow to Jaeger/Tempo/any OTLP backend.
- A fault in the tracer itself (broken provider/sampler/exporter) degrades to a no-op — it never breaks a `discover`/`inspect`/`call`.

Span attributes live under a `qveris.` namespace: `operation`, `tool_id` / `tool_id_count`, `search_id`, `execution_id`, `elapsed_time_ms`, `success`, and `credits` (pre-settlement). The natural-language query and tool parameters are intentionally **not** recorded. A failed `call` is marked as an error span.

```python
# pip install 'qveris[otel]' opentelemetry-sdk opentelemetry-exporter-otlp
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

provider = TracerProvider()
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))  # e.g. OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
trace.set_tracer_provider(provider)

# ... now use QverisClient / Agent as usual; spans flow to your collector (Jaeger, Tempo, ...).
```

See [`examples/otel_tracing.py`](examples/otel_tracing.py) for a runnable end-to-end example.

## Examples

Sixteen runnable examples are included under [`examples/`](examples):

| Example | Scenario |
|---------|----------|
| `finance_research.py` | Stock quote / market data research |
| `risk_compliance.py` | Sanctions, adverse media, or compliance screening |
| `crypto_market.py` | Crypto price and volume data |
| `data_analysis.py` | Dataset enrichment with external capability data |
| `explainable_routing.py` | Cost-aware capability selection with `why_recommended` / `expected_cost` |
| `budget_guard.py` | Per-session credit budget with `Agent(budget_credits=...)` |
| `agent_loop_integration.py` | LLM agent loop integration |
| `interactive_chat.py` | Interactive streaming terminal chat |
| `stock_debate.py` | Multi-agent stock research debate |
| `langchain_integration.py` | QVeris capabilities as LangChain tools (`qveris[langchain]`) |
| `openai_agents_integration.py` | QVeris capabilities as OpenAI Agents SDK tools (`qveris[openai-agents]`) |
| `crewai_integration.py` | QVeris capabilities as CrewAI tools (`qveris[crewai]`) |
| `autogen_integration.py` | QVeris capabilities as AutoGen tools (`qveris[autogen]`) |
| `llamaindex_integration.py` | QVeris capabilities as LlamaIndex tools (`qveris[llamaindex]`) |
| `pydantic_ai_integration.py` | QVeris capabilities as Pydantic AI tools (`qveris[pydantic-ai]`) |
| `otel_tracing.py` | OpenTelemetry spans for discover/call (`qveris[otel]`) |

The capability examples run `discover` and inspect only when discovery omitted a compatible contract. They only execute `call` when `RUN_QVERIS_CALLS=1` is set.

## Tests

```bash
cd packages/python-sdk
uv run python -m compileall qveris examples
uv run --extra dev python -m pytest
```

Contract tests use `httpx.MockTransport` to validate SDK models against the REST API shapes for discover, inspect, call, usage, and ledger without consuming credits.

## Compatibility and Release Policy

- Python: `>=3.8`
- Runtime dependencies: `httpx`, `pydantic`, `pydantic-settings`, `openai`
- Public methods and Pydantic model fields follow additive compatibility where possible.
- Deprecated aliases remain for at least one minor release after canonical replacements are available.
- Breaking API changes require a major version bump and migration notes in this README.

## License

MIT
