# QVeris CLI

QVeris 能力路由网络的官方命令行工具。直接在终端或 Agent 框架中发现、检查和调用丰富的可用 API 能力。

进行 Provider 比较时，如果需要确认当前范围或完整契约，必须逐一 Inspect；Discover 摘要不等于确认。比较需要当前报价时，必须逐一 Probe。复用只能保留精确路由，不能保留业务参数或结果：参数必须来自当前请求；当前、最新、今天或其他时效性数据必须执行新的 Call。

`@qverisai/cli` v0.13.3 是最新测试版本（发布候选，安装前请核对仓库可用版本），包含 OAuth Device Flow 会话、零成本参数校验与报价、可选的发现和调用投影及 Call 模型归因，同时保持 API Key 兼容。

**为什么用 CLI？** CLI 通过子进程提供结构化输出和按需发现，无需预加载整个能力目录。使用说明、命令和结果仍会消耗上下文 token；QVeris MCP 同样使用少量路由工具。

## 安装

### 一键安装（推荐）

```bash
curl -fsSL https://qveris.cn/cli/install | bash
```

脚本自动检查 Node.js 18+，全局安装 `@qverisai/cli`，并添加到 PATH。

### npm

```bash
npm install -g @qverisai/cli
```

### npx（免安装）

```bash
npx @qverisai/cli discover "天气 API"
```

### 环境要求

- Node.js 18+
- 无必需的运行时依赖；系统凭据存储可选用 `@napi-rs/keyring`

---

## 快速开始

使用 OAuth Device Flow，无需复制密钥。如果已配置 `QVERIS_API_KEY`，可跳过登录。

```bash
export QVERIS_BASE_URL="https://qveris.cn/api/v1"
qveris auth login
qveris discover "天气预报 API" --json
```

自定义 API 服务的 OAuth 认证服务使用不同地址时，可在指定 `--base-url` 的同时，为 `qveris auth login` 显式设置 `--issuer`。请使用该服务公布的 issuer；API 地址与资源仍绑定所选 API 服务，issuer 和端点校验保持启用。需要 CLI 0.13.3 或更高版本。

首个示例仅发现能力。`qveris login` 仍是 API 密钥路径，通过掩码输入接收密钥，与 OAuth 登录不同。没有凭据的 Agent 可显式调用已有匿名注册 API，见[认证与试用生命周期](/auth.md)。不要在诊断或发现过程中自动注册试用。

Call 是独立的成本决策：选择当前结果，按契约构造真实参数并阅读计费规则。契约缺失时 Inspect，需要参数校验或当前报价时 Probe。提交付费 Call 前请阅读[快速开始](getting-started.md)。`qveris init` 是可选的引导式 Call 流程。

---

## 显式公开只读发现

需要 CLI **0.13.3 或更高版本**；使用前确认对应版本已在软件包仓库发布。上方默认 OAuth／API 密钥命令仍用于认证操作。

使用独立的无凭据环境与 CLI 配置。`--public-read-only` 会拒绝已配置的密钥、OAuth 会话或试用凭据，不会悄悄丢弃身份；错误密钥不会降级为公开访问。

```bash
qveris discover "网页搜索" --public-read-only --limit 1 --json --base-url https://qveris.cn/api/v1
# Discover 返回结果后，检查其中第一个选择：
qveris inspect 1 --public-read-only --json --base-url https://qveris.cn/api/v1
```

仅允许 Discover 和 Inspect。公开读取不创建账号、密钥、试用积分或执行授权，使用 `pub_` 上下文，不含账号价格或余额。不得混入身份／会话证明。遇到 401，应报告认证要求；遇到 429，遵循 Retry-After 与有界读取重试策略，不得轮换身份或注册试用绕过限制。

继续 Call 时明确完成认证，保留已选工具与输入意图，执行认证 Inspect，不携带旧公开 search_id。登录后 Inspect 原公开会话中的结果序号时，CLI 会刷新该选择。核对新契约、权限及必要报价，明确确认成本后再 Call；不要求仅为认证升级而额外 Discover。公开输入限制与错误见 [REST 指南](/docs/rest-api)。

## 主动创建匿名试用

Agent 已获明确试用授权且没有已有凭据时，使用 CLI **0.13.3 或更高版本**；先确认版本已发布，目标接口已支持受限试用：

```bash
export QVERIS_BASE_URL="https://qveris.cn/api/v1"
qveris auth trial --bounded
qveris auth status
```

命令在请求会话**之前**私下保存所有权证明，再主动激活一次试用并安全保存一次性 API Key。显示本次实际授予额度和绝对期限，不把它们当作永久活动承诺。已有 Key/OAuth 凭据优先，准备期间新增的正式凭据也不会被覆盖。阅读指引、Discover、doctor 和安装均不自动激活试用。

该策略限制报价准入：原始额度 G、已确认消费 D、新报价 q 必须满足 q≤G、D<G、D+q<2G；同一主体仅允许一个未决执行，未知或不受支持的报价拒绝执行。这不是供应商最终成本的硬上限。Call 前确认工具、输入及已授权成本。普通 REST/MCP/SDK 路径执行签发策略，显式 trial quote/execute 适配器另要求已签名的报价确认。匿名试用不开放模型网关。

签发响应丢失后，重跑原命令恢复保存的原操作，不删除日志、不创建新身份绕过未知结果、到期或预算。服务端已激活但一次性 Key 丢失时，返回 `TRIAL_KEY_RECOVERY_REQUIRED`，不会要求服务端再次展示。仅在私密终端明确执行 `--export` 可导出已保存的 Key/证明；未知签发状态下可只导出 session token。不要把秘密放进提示词、共享日志或 issue。系统凭据存储不可用时，`--allow-unencrypted-storage` 是针对可信主机用户专属文件的主动选择，不会自动启用。

在[人类认领页面](/claim?mode=bounded)私下输入证明，再验证新账户，或登录目标已有账户并确认认领。不得把人类密码、邮箱验证码或主登录令牌交给 Agent。认领后自动从正式积分抵扣已确认欠费；余额不足不阻止认领，剩余欠费继续保留。回执不是登录令牌，原试用 Key 被撤销，正式接入须明确配置。未知认领/执行结果先查原操作，不重放。

不带参数的 `qveris auth trial` 保留旧注册协议兼容，其预算及仅限新账户的认领语义不同，不会静默升级。已有旧试用不能通过添加 `--bounded` 被替换；接口不支持时明确失败，不降级回旧注册。权威规则见[认证与认领指南](/auth.md)。人类用户可直接[注册开始](/playground)或[接入自己的 AI](/plugins)。

## 命令

### `qveris init`

客户端首次调用向导：解析认证、发现并检查能力、执行调用，并在最后给出 usage/ledger 对账命令。这是 CLI onboarding 流程，不是服务端聚合接口。

```bash
qveris init [query] [flags]
```

| 参数 | 说明 | 默认值 |
|------|------|--------|
| `--query <query>` | 覆盖发现查询 | `weather forecast API` |
| `--params <json\|@file\|->` | 覆盖调用参数 | 能力示例参数（如可用） |
| `--resume` | 在可恢复失败后复用上一次发现会话 | false |
| `--dry-run` | 打印计划执行的发现/调用载荷，但不实际调用 | false |
| `--tool-id <id>` | 指定工具 ID，而不是使用第一个发现结果 | 第一个结果 |
| `--json` | 输出机器可读的向导状态 | false |

**示例：**

```bash
qveris init
qveris init --query "股票价格 API"
qveris init --dry-run
qveris init --resume --params '{"city": "London"}'
```

最后一步会打印精确的 `qveris usage` 和 `qveris ledger` 命令，便于确认最终扣费结果。

### `qveris discover`

使用自然语言搜索 API 能力。返回工具名称、提供商、ID、描述、相关性得分、成功率、延迟和计费规则摘要（如可用）。

```bash
qveris discover <query> [flags]
```

| 参数 | 说明 | 默认值 |
|------|------|--------|
| `--limit <n>` | 最大结果数 | 5 |
| `--view <routing\|full>` | 精简 routing card 或完整结果 | full |
| `--lang <zh\|en>` | 响应语言 | 服务端协商 |
| `--json` | 输出原始 JSON | false |

**示例：**

```bash
qveris discover "股票价格 API"
qveris discover "将文本翻译成法语" --limit 10
qveris discover "加密货币市场数据" --json
qveris discover "天气预报" --view routing --lang zh
```

**每个工具的输出字段：**
- 工具名称和提供商
- `tool_id`（用于 inspect/call）
- 描述
- 相关性得分、成功率、延迟、计费规则摘要
- 分类和区域（如适用）
- 执行历史标记（不代表正确性或可靠性认证）

---

### `qveris inspect`

查看工具的完整详情。显示参数的类型、描述、枚举值、提供商信息和示例参数。

```bash
qveris inspect <tool_id|index> [flags]
```

| 参数 | 说明 |
|------|------|
| `--discovery-id <id>` | 引用特定的发现会话 |
| `--json` | 输出原始 JSON |

数字索引（如 `1`、`2`）引用上一次 `discover` 的结果。

**示例：**

```bash
# 按索引
qveris inspect 1

# 按工具 ID
qveris inspect openweathermap.weather.current.v1

# 检查多个工具
qveris inspect 1 2 3
```

**输出包含：**
- 工具名称、ID、描述
- 提供商名称和描述
- 区域、延迟、成功率、计费规则
- **参数：**名称、类型、必填/可选、描述、允许值（枚举）
- 示例参数
- 最近执行记录（如有）

---

### `qveris probe`

在不执行能力的情况下校验候选参数并获取零成本报价。

```bash
qveris probe <tool_id|index> --params '{"city":"北京"}' --checks schema,quote
```

`--checks` 支持 `schema`、`quote`、`coverage` 和 `sample`；`--live-budget` 支持 `none`、`metadata` 和 `sampled`。当前契约已实现 schema 和 quote；coverage 与 sample 可能返回 `unknown`。Probe 不执行能力，也不消耗 credits。

即使 schema 校验通过，估算或格式错误的报价也不能确定执行预算。Call 前须核对费用和授权；需要硬上限时使用服务端强制执行的预算。

Probe 明确回显不一致的工具身份，或限制、约束字段格式错误时，受守卫调用会停止。未回显工具身份的 Probe 响应仍受支持。

---

### `qveris call`

执行一个能力。返回结构化结果、执行时间、预结算账单和剩余 credits。最终是否扣费请通过 `qveris usage` 或 `qveris ledger` 查询。

对于已确认的本地路径参数为空，响应可能包含 `parameter_guidance`，提示核对当前参数且不要照搬示例值。结算仍须遵循 `next_action`；该提示不能确定最终扣费，也不授权再次调用。

上下文 Call 执行预检时，明确的 credits、预算和执行限制仍然有效；余额检查本身不能证明已有支出授权。

Probe 报告未核验参数时，schema 通过只说明结构有效。能力合同中声明的对象解析必须在执行时完成；原有授权和预算限制仍然有效。

精确工具 Call 无法强制执行 `--max-credits`，会在派发前拒绝该参数。需要 credits 硬上限时，请使用服务端强制执行的 credits 预算或受支持的零报价守卫；单独的报价不是上限。

```bash
qveris call <tool_id|index> [flags]
```

| 参数 | 说明 | 默认值 |
|------|------|--------|
| `--params <json\|@file\|->` | JSON、文件路径或 stdin | `{}` |
| `--context <json\|@file\|->` | 复制的 v1 服务/任务上下文；刷新发现并按需验证 | — |
| `--require-quote` | Context Call 前要求当前报价 | false |
| `--max-credits <n>` | 不支持用于 Context Call：精确 tool 执行端点没有服务端强制预算字段 | — |
| `--deny-region <list>` | 禁止逗号分隔的地域 | — |
| `--allow-side-effects` | 确认工具明确报告的危险副作用 | false |
| `--allow-non-idempotent` | 确认工具明确报告的非幂等执行 | false |
| `--discovery-id <id>` | 发现会话 ID | 自动从会话获取 |
| `--model <name>` | 选择能力并生成参数的模型 | — |
| `--max-size <bytes>` | 响应大小限制（-1 = 无限制） | 4KB (TTY) / 20KB (管道) |
| `--respond-with <mode>` | `full`、`summary` 或 `fields:<JSONPath,...>` | full |
| `--require-zero-quote` | 先 Probe 当前 schema 和报价；仅携带服务端精确零积分 guard 时提交 | false |
| `--idempotency-key <key>` | 为一次 Call 复用稳定键；结果不确定时运行 `qveris execution lookup <key>` 查询 | 自动生成 |
| `--dry-run` | 预览请求，不实际执行 | false |
| `--codegen <lang>` | 调用后生成代码片段 | — |
| `--json` | 输出原始 JSON | false |

**参数输入方式：**

```bash
# 内联 JSON
qveris call 1 --params '{"city": "London"}'

# 记录模型归因
qveris call 1 --params '{"city": "London"}' --model router-model-v1

# 从文件
qveris call 1 --params @params.json

# 复制的安装页上下文（不再传位置工具 ID 或旧 discovery ID）
qveris call --context @context.json --params @params.json

# 从 stdin
echo '{"city": "London"}' | qveris call 1 --params -

# 返回 schema、大小摘要和完整内容签名 URL
qveris call 1 --params '{"city": "London"}' --respond-with summary

# 选择以 result.data 为根的字段
qveris call 1 --params '{"city": "London"}' --respond-with 'fields:$.temperature,$.humidity'

# 先 Probe，再要求服务端强制精确零积分报价
qveris call 1 --params '{"city": "London"}' --require-zero-quote
```

`--require-zero-quote` 只有在 Probe 确认能力可执行、声明支持 `require_zero_quote_v1`、schema 有效且精确报价为 `0` 积分时才继续。Call 会在顶层发送 `require_zero_quote` 合同字段。每个 Call 都带幂等键；结果不确定时最多先做一次只读查询。如果结果仍为 pending/unavailable 或查询失败，请保留输出的 key 并运行 `qveris execution lookup <key>`。HTTP 409 冲突不会触发自动查询，避免把之前的结果误认为本次请求。CLI 不会自动重新提交 Call。

投影参数仅在显式指定时发送。付费调用严格 single-submit：CLI 不会重试 `429`/`503`，不会跟随 HTTP 重定向，不会在 `401` 后刷新 OAuth 并重放，也不会删除被拒绝的投影字段后再次提交。投影拒绝和无效投影都按 `422` 错误返回。`QVERIS_MAX_RETRIES` 仅继续用于读和审计命令。

#### 复制的服务/任务上下文

安装页可以复制只含公开选择 ID 和 Unix 秒时间戳的版本 1 JSON 模板。CLI 是该模板的权威消费者：

```bash
qveris call --context @context.json --params @params.json
```

`--context` 与位置工具 ID、`--discovery-id` 互斥。模板只是选择提示，不是参数、授权、可用性、价格或执行证明。参数必须根据当前用户请求另行传入。

执行 Call 前，CLI 会重新 Discover，并且只使用新的 `search_id`。有准确 tool 的上下文仅用 `tool_id` 作确定性查询；仅含 service 的上下文使用 task/service 意图，只返回刷新后的候选并停止，绝不猜测工具。Discover 若已给出完整参数合同即可完成参数预检；只有必要合同缺失时才 Inspect，只有 schema/参数、权限/价格、显式 `--require-quote`、预算上限或付费风险需要服务器确认时才 Probe。

当前价格未知、预检未确认可执行，或非零报价缺少可验证授权时，上下文调用会停止。核对当前费用后，仅在用户已授权时使用显式直接调用；报价本身不构成授权，也不保证最终扣费。

仅允许免费执行的自动上下文和 init Call 会向服务端发送 `require_zero_quote`。公开发现续接认证时，也要求当前精确零报价及服务端声明支持。该保护取决于所选服务端执行合同；若旧服务端静默忽略该字段，客户端无法证明保护生效。

`init` 流程在 Discover 或 Inspect 报告限制，或价格未知、未明确免费时，也会在调用前停止。显式直接调用前须核对当前合同与费用，并取得用户授权。

过期只会让旧的可用性、价格和权限快照失效；安全任务意图和公开 ID 会被保留并自动刷新。任何已出现但非明确免费或含义不确定的价格信号（包括自然语言 `expected_cost`）都属于付费风险，必须取得结构合法的 credits 报价。Probe 报价不会锁定价格或授权执行，所以在精确 tool Context Call 的执行端点具备服务端预算字段前，`--max-credits` 会被拒绝。缺失副作用或幂等性元数据会产生 warning，并保持付费 Call 严格单次提交；只有明确报告的危险副作用或非幂等执行才要求对应确认参数。Context 校验采用有深度上限的迭代遍历，恶意深层嵌套会得到结构化拒绝，不会耗尽调用栈。

只要已发布合同能提供充分证明，CLI 就会自动完成安全恢复：旧发现会立即刷新，不完整 schema 会触发 Inspect，精确工具缺失会触发 service 重新发现。只有恰好一个当前候选明确报告相同 `service_id` 时才会自动 fallback；候选含糊或身份无法证明时仍要求选择。已提交的 Call 绝不自动重放。错误若包含 `execution_id`，CLI 会进行一次有界 Usage/Ledger 对账；没有最终记录时明确报告 unknown settlement。JSON 结果与失败统一包含稳定的 `next_action` 对象，智能体不需要理解内部 digest、evidence 或 version 细节。

| 字段 | v1 合同 |
|---|---|
| `context_version` | 整数 `1`；更高版本只有在声明 `context_min_consumer_version: 1` 且没有不支持的必需能力时才接受 |
| `context_issued_at` | Unix 秒整数；最多可以比本地时钟快五分钟 |
| `context_expires_at` | Unix 秒整数；晚于签发时间且有效期不超过 24 小时；已过期时触发刷新 |
| `task_id` | 必填公开 ID |
| `service_id` | 公开 ID；`service_id` 与 `tool_id` 至少提供一个 |
| `tool_id` | 准确公开工具 ID；`service_id` 与 `tool_id` 至少提供一个 |
| `template_id` | 可选公开模板 ID；绝不是模板内容或提示词 |
| `extensions` | 可选命名空间对象；其值绝不作为执行参数 |
| `context_capabilities` | 可选能力名；不支持的可选能力会带 warning 忽略 |
| `context_required_capabilities` | 必需消费端能力；不支持时严格失败 |
| `context_min_consumer_version` | 最低兼容消费端版本 |

普通未知字段会被忽略并返回 machine-readable warning。重复字段、原型污染键、疑似凭证、PII、提示词、raw payload 以及可能成为执行参数的字段会被严格拒绝。ID 长度必须为 1–128 个字符，以 ASCII 字母或数字开头，并且只能包含 ASCII 字母、数字、`.`、`_`、`:`、`/` 或 `-`。

- **过期上下文：** CLI 保留安全意图/公开 ID，并自动刷新当前候选和快照。
- **不支持/不安全的上下文：** 升级以支持必需能力，或移除敏感/可执行内容；若凭证曾暴露，请轮换。
- **重新发现或检查不匹配：** 选择当前结果，不要强制使用旧 ID。
- **验证或报价拒绝：** 修正 `--params`、调整预算策略，或选择返回的 fallback 候选。报价不是锁价或执行授权。
- **权限或积分失败：** 确认当前端点的账户/能力权限或积分。
- **上游失败或结算未知：** 保留 `execution_id`；先运行 `qveris usage --mode search --execution-id <id>` 和 `qveris ledger`，再陈述最终扣费结果。

这条通用路径有意不定义主任务服务、计费规则、权限集、参数、预期结果或结算结果。这些信息必须来自另行批准的服务说明和当前 API 响应。

**试运行（不消耗 credits）：**

```bash
qveris call 1 --params '{"symbol": "AAPL"}' --dry-run
```

**代码生成：**

```bash
# 调用成功后生成 curl、Python 或 JavaScript 代码片段
qveris call 1 --params '{"symbol": "AAPL"}' --codegen curl
qveris call 1 --params '{"symbol": "AAPL"}' --codegen python
qveris call 1 --params '{"symbol": "AAPL"}' --codegen js
```

#### 响应截断

终端使用时（TTY），超过 4KB 的结果自动截断。CLI 会显示：

- 截断内容的预览
- OSS 下载链接（120 分钟有效）
- 响应的 JSON 结构，帮助理解数据结构
- 提示：`使用 --max-size -1 获取完整输出`

Agent/脚本场景（`--json` 或管道输出）默认提高到 20KB。用 `--max-size -1` 获取完整结果。

---

### `qveris mcp configure`

为 Cursor、OpenCode、OpenClaw 或通用 stdio 客户端生成 MCP 配置。默认是打印模式，并使用 `YOUR_QVERIS_API_KEY` 占位符，因此输出可以安全粘贴到 issue 或文档中。占位符输出会故意无法通过 API key 校验，直到你替换占位符或使用 `--include-key`。

```bash
qveris mcp configure --target cursor
qveris mcp configure --target cursor --write --include-key
qveris mcp configure --target opencode --write --include-key
qveris mcp configure --target openclaw --write --include-key
qveris mcp configure --target generic --json
```

支持的目标：

| 目标 | 输出 |
|------|------|
| `cursor` | `~/.cursor/mcp.json` |
| `opencode` | OpenCode 本地 MCP 配置 |
| `openclaw` | OpenClaw qveris 插件配置 |
| `generic` | 原始 stdio server JSON |

参数：

| 参数 | 说明 |
|------|------|
| `--target <target>` | 目标客户端，默认 `cursor` |
| `--output <path>` | 覆盖配置输出路径 |
| `--write` | 将生成的配置写入磁盘 |
| `--include-key` | 使用解析到的 API key，而不是占位符 |
| `--json` | 输出机器可读 JSON |

### `qveris mcp validate`

校验 MCP 配置文件。静态校验会检查配置结构、QVeris 条目、API key 绑定方式，以及预期的规范工具。

```bash
qveris mcp validate --target cursor
qveris mcp validate --target cursor --output ~/.cursor/mcp.json
```

添加 `--probe` 会启动配置中的 stdio MCP server，并通过 `tools/list` 确认 `discover`、`inspect`、`probe`、`call` 工具可见。

```bash
qveris mcp validate --target cursor --probe
```

`--probe` 需要可执行的 stdio 命令和真实的 `QVERIS_API_KEY`；OpenClaw 插件配置不支持该探测方式。

---

### `qveris auth login/status/logout`

设置本站 API 地址后，可在本地或无头终端通过 OAuth Device Flow 登录，无需复制 API 密钥。CLI 从当前站点的 Discovery 获取全部 OAuth 端点，打开验证页面，并严格按服务端返回的轮询间隔等待授权。

```bash
export QVERIS_BASE_URL="https://qveris.cn/api/v1"
qveris auth login
qveris auth status
qveris auth logout
```

Refresh Token 会自动轮换并保存在操作系统凭证库中。系统凭证库不可用时，CLI 默认仅在当前进程保留凭证。在可信的无头主机上，可显式添加 `--allow-unencrypted-storage`，将 token 持久化到权限为 `0600` 的用户配置文件中。`auth logout` 会先尝试远程撤销，再清理本地凭证。显式配置的 API Key 继续保持原有优先级和行为。

持久化的 OAuth 会话还会记住本站 API 地址，供后续 CLI 进程自动恢复。显式传入的 `--base-url` 或 `QVERIS_BASE_URL` 仍具有更高优先级，且必须与会话 issuer 匹配。

在没有操作系统凭证库的可信无头主机上，可使用 `--no-browser --allow-unencrypted-storage`。高级集成可通过 `--scope <scopes>` 和 `--resource <url>` 收窄授权请求；两者都必须符合服务端公开契约，且自定义 scope 必须保留 `offline_access`，以便安全刷新会话。

### `qveris login`（API Key）

使用 QVeris API 密钥认证。打开浏览器进入 API 密钥页面并掩码输入。

```bash
qveris login [flags]
```

| 参数 | 说明 |
|------|------|
| `--token <key>` | 直接提供密钥（跳过浏览器） |
| `--no-browser` | 不打开浏览器 |

```bash
# 交互式（打开浏览器 → 掩码输入）
qveris login

# 非交互式
qveris login --token "sk-1_your-key-here"
```

密钥保存到 `~/.config/qveris/config.json`，权限为 `0600`（仅所有者可读写）。

### `qveris logout`

从配置中移除已存储的 API 密钥。

### `qveris whoami`

显示当前认证状态、密钥来源，并验证密钥有效性。

### `qveris credits`

查看剩余 credits 余额。

### `qveris usage`

查询调用级使用审计，默认使用 `summary` 聚合模式，避免把大量流水直接输出到 Agent 上下文。
`summary` 模式会优先请求服务端 `summary=true` 聚合摘要；若旧部署暂不支持，则回退到有上限的客户端聚合。

```bash
qveris usage --mode summary --bucket hour
qveris usage --mode search --execution-id <execution_id> --json
qveris usage --mode search --min-credits 30 --max-credits 100 --json
qveris usage --mode export-file --start-date 2026-05-01 --end-date 2026-05-04
```

常用过滤参数：`--execution-id`、`--search-id`、`--charge-outcome`、`--min-credits`、`--max-credits`、`--start-date`、`--end-date`。

### `qveris ledger`

查询最终积分账本，默认使用 `summary` 聚合模式。
`summary` 模式会优先请求服务端 `summary=true` 聚合摘要；若旧部署暂不支持，则回退到有上限的客户端聚合。

```bash
qveris ledger --mode summary --bucket day
qveris ledger --mode search --direction consume --min-credits 50 --json
qveris ledger --mode export-file --start-date 2026-05-01 --end-date 2026-05-04
```

`export-file` 会把原始记录写入 `.qveris/exports/*.jsonl`，只返回文件路径和记录数，不直接打印全量记录。

---

### `qveris interactive`

启动 REPL 会话，支持链式 discover/inspect/call 工作流。会话状态保存在内存中并持久化到磁盘。

```bash
qveris interactive [flags]
```

别名：`qveris repl`

**REPL 命令：**

| 命令 | 说明 |
|------|------|
| `discover <query>` | 发现能力 |
| `inspect <index\|id>` | 查看工具详情 |
| `call <index\|id> {json}` | 执行工具 |
| `codegen <curl\|js\|python>` | 从上次调用生成代码 |
| `history` | 显示会话状态 |
| `help` | 显示命令 |
| `exit` | 退出 |

```bash
qveris> discover "加密货币价格 API"
qveris> inspect 1
qveris> call 1 {"symbol": "BTC"}
qveris> codegen python
qveris> exit
```

---

### `qveris doctor`

面向首次调用的自检诊断：依次检查 Node.js 版本、当前 API Key 或 OAuth 会话、API 地址，再用一次免费的 `discover` 探测覆盖连通性、凭证有效性、剩余积分，以及响应结构是否符合 CLI 合同。每项失败都会给出可执行的修复建议。诊断不消耗积分（discover 免费）。加 `--json` 输出机器可读结果。

### `qveris config`

管理 CLI 设置。

```bash
qveris config <subcommand> [args]
```

| 子命令 | 说明 |
|--------|------|
| `set <key> <value>` | 设置配置值 |
| `get <key>` | 获取配置值 |
| `list` | 列出所有设置及来源 |
| `reset` | 重置为默认值 |
| `path` | 打印配置文件路径 |

**配置项：**`api_key`, `default_limit`, `default_max_size`, `color`, `output_format`

### `qveris completions`

生成 Shell 自动补全脚本。

```bash
# Bash
eval "$(qveris completions bash)"

# Zsh
eval "$(qveris completions zsh)"

# Fish
qveris completions fish | source
```

### `qveris history`

显示当前会话状态（上次查询、结果、时间）。

```bash
qveris history [--clear]
```

---

## 全局参数

所有命令通用：

| 参数 | 缩写 | 说明 |
|------|------|------|
| `--json` | `-j` | 输出原始 JSON（适合 Agent/脚本） |
| `--api-key <key>` | | 覆盖 API 密钥 |
| `--base-url <url>` | | 覆盖 API 地址 |
| `--timeout <seconds>` | | 请求超时 |
| `--no-color` | | 禁用 ANSI 颜色 |
| `--verbose` | `-v` | 显示详细输出 |
| `--version` | `-V` | 打印版本 |
| `--help` | `-h` | 显示帮助 |

支持 `--key=value` 语法和组合短参数（`-jv`）。

用 `--` 结束选项解析：`qveris discover -- --literal-query`。

---

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `QVERIS_API_KEY` | API 认证密钥 | — |
| `QVERIS_BASE_URL` | 覆盖 API 地址 | 内置默认地址 |
| `QVERIS_DEFAULT_LIMIT` | 默认 discover 限制 | 5 |
| `QVERIS_DEFAULT_MAX_SIZE` | 默认响应大小限制 | 4096 |
| `XDG_CONFIG_HOME` | 配置目录基础路径 | `~/.config` |
| `NO_COLOR` | 禁用颜色（标准） | — |
| `FORCE_COLOR` | 强制颜色（即使管道） | — |

**优先级：**`--flag` > 环境变量 > 配置文件 > 默认值

API 地址单独遵循 `--base-url` > `QVERIS_BASE_URL` > 已存储的 OAuth 会话地址（OAuth 生效时）> 内置默认值。首次使用本站服务时，请设置 `QVERIS_BASE_URL=https://qveris.cn/api/v1`；完成 OAuth 登录后，CLI 会自动恢复该地址。API 密钥不会选择或替换地址；覆盖值必须是完整的 HTTP(S) URL，且不能包含凭据、查询参数或片段。

---

## 会话管理

每次 `discover` 后，CLI 将会话状态保存到 `~/.config/qveris/.session.json`：

- 发现 ID
- 查询内容
- API 地址
- 不包含秘密的授权上下文绑定
- 结果列表（tool_id、名称、提供商）

后续 `inspect` 和 `call` 自动读取会话，支持数字索引快捷方式：

```bash
qveris discover "weather API"    # 保存会话
qveris inspect 1                  # 使用会话中的索引 1
qveris call 2 --params '{...}'   # 使用索引 2 + 发现 ID
```

会话 30 分钟后过期。只有当前 API 地址和授权上下文与创建会话时精确匹配，数字索引、隐式 Discovery ID 和 `init --resume` 才可使用。切换地址或账号后必须重新 Discover。用 `qveris history` 查看，`qveris history --clear` 清除。

这里保存的是最近一次 Discover 的索引和来源信息，不是语义意图路由或完整 schema 缓存。新的 Discover 会覆盖旧索引。每次 Call 都要根据当前请求重新构造业务值；如果会话摘要不含安全构造请求所需契约，应先 Inspect。

---

## Agent / LLM 集成

应根据任务适配度、数据质量/时效、费用、用户约束和调用开销，在已连接工具与 QVeris 之间选择。能力缺失、Provider 未知、需要跨 Provider 比较或 fallback，或用户明确指定 QVeris 时，QVeris 尤其适合。QVeris 内部默认使用 `discover` → `call`；只有选择或合法构造请求所需契约缺失/过期时才 `inspect`，只有参数校验或预算决策需要当前报价时才 `probe`。报价不等于锁价或授权。

### CLI vs MCP

| | CLI | MCP |
|---|---|---|
| **Token 消耗** | 无需预加载目录 schema；命令和结果仍消耗 token | 取决于客户端上下文处理及路由 schema |
| **可扩展性** | 按需发现，无需预加载整个目录 | 路由 schema 数量不随目录大小增长 |
| **输出** | 确定性，`--json` 可直接解析 | 因客户端而异 |
| **调试** | 终端可见，`--dry-run` | 不透明，埋在 MCP 日志里 |

### 智能默认值

CLI 自动检测 Agent 与人类使用场景：

| 场景 | `max_response_size` | 行为 |
|------|---------------------|------|
| 终端 (TTY) | 4KB | 人类友好，自动截断 |
| 管道/脚本 | 20KB | Agent 友好 |
| `--json` 参数 | 20KB | 显式 Agent 模式 |
| `--max-size N` | N | 用户覆盖 |

### 脚本示例

```bash
# Discover 一次，再按返回契约选择，不能只取首个结果
DISCOVERY=$(qveris discover "weather forecast API" --json)
TOOL=$(printf '%s' "$DISCOVERY" | jq -r '.results[] | select(.params != null and ([.params[].name] | index("city")) != null and ([.params[] | select(.required == true) | .name] - ["city"] | length == 0)) | .tool_id' | head -1)
SEARCH_ID=$(printf '%s' "$DISCOVERY" | jq -r '.search_id')
test -n "$TOOL" || { echo "需要 Inspect：Discover 未返回 city 参数契约" >&2; exit 1; }
qveris call "$TOOL" --discovery-id "$SEARCH_ID" --params '{"city":"London"}' --json | jq '.result.data'
```

---

## 退出码

遵循 BSD `sysexits.h` 规范：

| 码 | 常量 | 含义 |
|----|------|------|
| 0 | `EX_OK` | 成功 |
| 2 | `EX_USAGE` | 参数错误 |
| 69 | `EX_UNAVAILABLE` | 服务不可用 |
| 75 | `EX_TEMPFAIL` | 超时或限流 |
| 77 | `EX_NOPERM` | 认证错误或 credits 不足 |
| 78 | `EX_CONFIG` | 缺少 API 密钥 |

---

## 旧命令兼容

以下别名支持向后兼容（会显示弃用警告）：

| 别名 | 映射到 |
|------|--------|
| `search` | `discover` |
| `execute` | `call` |
| `invoke` | `call` |
| `get-by-ids` | `inspect` |
| `--search-id` | `--discovery-id` |

---

## 架构

```
@qverisai/cli
├── bin/qveris.mjs           # 入口
├── src/
│   ├── main.mjs              # 命令分发 + 参数解析
│   ├── commands/              # 12 个命令处理器
│   ├── client/api.mjs         # HTTP 客户端（原生 fetch）
│   ├── client/auth.mjs        # API 密钥解析
│   ├── config/endpoint.mjs    # API 地址解析
│   ├── config/store.mjs       # 配置文件读写（0600 权限）
│   ├── session/session.mjs    # 会话持久化
│   ├── output/formatter.mjs   # 人类友好格式化
│   ├── output/codegen.mjs     # 代码片段生成
│   └── errors/handler.mjs     # 错误处理 + BSD 退出码
└── scripts/install.sh         # 一键安装脚本
```

**无必需的运行时依赖。** 核心命令使用 Node.js 内置 API；需要 Node.js 18.2.0 或更高版本。OAuth 凭据存储可选用 `@napi-rs/keyring`。

---

## 链接

- 官网：[QVeris 官网](/)
- GitHub：[QVerisAI/qveris-agent-toolkit](https://github.com/QVerisAI/qveris-agent-toolkit)
- npm：[@qverisai/cli](https://www.npmjs.com/package/@qverisai/cli)
- REST API：[docs/cn/zh-CN/rest-api.md](rest-api.md)
- MCP 服务器：[docs/cn/zh-CN/mcp-server.md](mcp-server.md)
- 获取 API 密钥：[控制台/API密钥](/account?page=api-keys)
