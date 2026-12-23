# QVeris MCP 服务器文档

## 简介

`@qverisai/mcp` 是面向 ChatGPT（Codex）、Cursor、Claude Desktop、Cherry Studio、GitHub Copilot、Cline、Roo Code、Kiro、Qoder、CodeBuddy、WorkBuddy 及其他编程智能体等 MCP 兼容客户端的官方 QVeris MCP 服务器。

`@qverisai/mcp` v0.15.1 是最新测试版本，通过七个规范 MCP 工具为智能体提供 QVeris 访问能力：

- `discover` — 用自然语言发现能力
- `inspect` — 获取工具详情（参数、成功率、示例）
- `probe` — 不执行能力的参数校验与报价
  仅查报价时，`executable: true` 不表示参数通过。未返回 `schema` 不代表通过或输入错误。需要校验时用实际参数请求 `schema`；`schema.valid` 只说明结构，仍须遵循当前权限和预算。
- `call` — 执行工具并传入参数
- `usage_history` — 上下文安全的调用审计摘要 / 精确查询 / 文件导出
- `credits_ledger` — 上下文安全的最终积分账本摘要 / 精确查询 / 文件导出
- `lookup_execution` — 使用 Call 幂等键只读查询执行结果

进行 Provider 比较时，如果需要确认当前范围或完整契约，必须逐一 Inspect；Discover 摘要不等于确认。比较需要当前报价时，必须逐一 Probe。复用只能保留精确路由，不能保留业务参数或结果：参数必须来自当前请求；当前、最新、今天或其他时效性数据必须执行新的 Call。

换言之，MCP 服务器是本仓库其他文档所描述的 QVeris 核心协议的智能体侧传输层。

---

## MCP 与 REST API 对比

**适合使用 MCP 服务器的场景：**

- 将 QVeris 集成到 ChatGPT（Codex）、Cursor、Claude Desktop、Cherry Studio、GitHub Copilot、Cline、Roo Code、Continue、Kiro、Junie、Augment、Zed、Google Antigravity、Qoder、CodeBuddy、WorkBuddy、OpenCode 或其他 MCP 客户端
- 希望智能体在对话中直接调用 QVeris 工具
- 希望客户端自动管理工具调用

**适合使用 REST API 的场景：**

- 编写应用代码或后端服务
- 需要对请求和响应进行直接的 HTTP 控制
- 构建 SDK 封装或生产环境集成

两种方式均映射到同一套 QVeris 协议：

| 协议操作 | MCP 工具 | REST API |
|---------|---------|---------|
| **发现** | `discover` | `POST /search` |
| **检查** | `inspect` | `POST /tools/by-ids` |
| **探测** | `probe` | `POST /tools/probe` |
| **调用** | `call` | `POST /tools/execute` |
| **调用审计** | `usage_history` | `GET /auth/usage/history/v2` |
| **积分账本** | `credits_ledger` | `GET /auth/credits/ledger` |
| **Call 恢复** | `lookup_execution` | `GET /tools/executions/by-idempotency-key` |

> **注意：** 旧工具名称（`search_tools`、`get_tools_by_ids`、`execute_tool`）仍作为弃用别名支持。

---

## 认证接入的环境要求

- MCP 兼容客户端
- 使用支持 OAuth 自动发现的托管 MCP 时，需要 QVeris 账户以完成浏览器登录
- 仅本地 stdio 配置或托管 MCP 的 API 密钥备用方案需要有效的 `QVERIS_API_KEY`
- 仅在使用本地 stdio 备用方案时需要 Node.js `18+`

---

已有密钥可继续使用下方 Bearer 备用方式。没有凭据的 Agent 可显式使用[匿名 Agent 注册](/auth.md)，再配置签发的密钥。这会创建试用身份；默认托管 MCP 端点仍需 OAuth 或密钥。首次请求先只做 Discover，执行 Call 前另行确认参数与成本。不要将凭据放入安装提示词。

## 快速开始

### 托管 MCP（推荐）

只要客户端支持远程 Streamable HTTP，就应优先使用托管 MCP。它使用一个受管端点，无需维护本地软件包、Node.js 进程或服务器生命周期。

支持 MCP OAuth 自动发现的客户端可添加以下端点，按提示在浏览器中完成登录，无需创建或粘贴 API 密钥。示例使用 `mcpServers` 外层键；VS Code 应改用 `servers`。

```json
{
  "mcpServers": {
    "qveris": {
      "type": "http",
      "url": "https://mcp.qveris.ai/mcp"
    }
  }
}
```

如果远程客户端不支持 OAuth 自动发现，请使用[托管 MCP 详细说明](#托管-mcp-详细说明)中的 API 密钥备用方案。可前往[托管 MCP 页面](/hosted-mcp)复制端点并查看各客户端的配置说明。只有当客户端不支持远程 Streamable HTTP 时，才使用下方本地 stdio 备用方案。

### 显式公开只读托管 MCP

仅需公开发现和查看时，明确使用独立的只读端点：

```text
https://mcp.qveris.ai/mcp/readonly
```

默认认证端点仍为 `https://mcp.qveris.ai/mcp`，保留 OAuth 自动发现与已有的有效密钥备用方式。选择独立端点必须由你明确操作；认证失败不会重定向或降级为只读访问。此托管方式不代表已发布的本地 `@qverisai/mcp` 软件包增加了新选项。

此端点只列出并允许调用规范名称 `discover` 和 `inspect`，不支持 Probe、Call、用量／历史、账本、执行查询、旧别名或资源访问。输入遵循[公开只读 REST 契约](/docs/rest-api)，仅返回受限公开数据，不含账号价格或余额，不创建身份或试用赠送。

请配置独立的无凭据远程连接。请求携带 Origin 时必须被明确允许；不带 Origin 的原生客户端不依赖浏览器来源配置。Authorization、Cookie、会话／回执证明、查询字符串和任何 `Mcp-Session-Id` 都会被拒绝；不得悄悄移除已有认证连接的凭据。此端点不分配持久 MCP 会话，不能迁入认证会话。只接受有界 JSON POST，不支持 GET/SSE 或 DELETE；应使用已验证适配该模式 HTTP 行为的客户端。本地工具 schema 可列出，不等于支持公开工具调用。

请求正文最多 8192 字节，序列化响应最多 512 KiB，单次请求总时限 15 秒。代理或共用出口后的客户端可能共享读取限制，这不是个人额度。遇到 `429` 时，遵循实际返回的重试指引并限制重试次数。凭据被拒绝或遇到 `401` 时，应报告错误并连接目标认证身份，不得降级；本模式不会提交或重试付费操作。

继续 Call 前明确使用认证连接，保留已选工具与输入意图，刷新 Inspect、权限及必要报价，再确认成本。公开 discovery context 不能授权 Probe/Call；认证 Inspect 不应携带旧公开 search_id，应使用新的认证结果。已选定工具时，不要求仅为升级认证而额外 Discover。

### 本地 stdio 备用方案

#### 通过 `npx` 安装

```bash
npx -y @qverisai/mcp
```

MCP 服务器从以下环境变量读取配置：

```bash
QVERIS_API_KEY=your-api-key          # 必填
QVERIS_BASE_URL=https://qveris.ai/api/v1  # 可选：覆盖 API 地址
```

#### 使用 QVeris CLI 配置

可以用 CLI 生成客户端配置，无需手写 JSON。默认会打印带有 `YOUR_QVERIS_API_KEY` 占位符的安全配置；占位符输出会故意无法通过 API key 校验，直到你替换占位符或使用 `--include-key`。

```bash
# 打印安全的 Cursor 配置
qveris mcp configure --target cursor

# 使用 qveris login 或 QVERIS_API_KEY 中的 API key 写入可直接使用的配置
qveris mcp configure --target cursor --write --include-key
qveris mcp configure --target claude-desktop --write --include-key
qveris mcp configure --target opencode --write --include-key
qveris mcp configure --target openclaw --write --include-key

# Claude Code 使用 shell 命令，而不是 JSON 配置文件
qveris mcp configure --target claude-code
```

重启客户端前可以先校验配置：

```bash
qveris mcp validate --target cursor
```

对 stdio 客户端，可添加 `--probe` 启动配置中的 MCP server，并通过 `tools/list` 确认 `discover`、`inspect`、`probe`、`call` 可见：

```bash
qveris mcp validate --target cursor --probe
```

### Claude Desktop 配置示例

```json
{
  "mcpServers": {
    "qveris": {
      "command": "npx",
      "args": ["-y", "@qverisai/mcp"],
      "env": {
        "QVERIS_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

### Cursor 配置示例

```json
{
  "mcpServers": {
    "qveris": {
      "command": "npx",
      "args": ["-y", "@qverisai/mcp"],
      "env": {
        "QVERIS_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

### Cherry Studio 配置示例

在 [Cherry Studio](https://cherry-ai.com/) 中打开**设置 → MCP 服务器**，新增服务器后将以下内容填入对应配置字段：

```json
{
  "name": "QVeris",
  "command": "npx",
  "args": ["-y", "@qverisai/mcp"],
  "env": {
    "QVERIS_API_KEY": "your-api-key-here",
    "QVERIS_BASE_URL": "https://qveris.ai/api/v1"
  },
  "disabledTools": []
}
```

保存服务器，在对话中启用它，并确认可见 `discover`、`inspect`、`probe` 和 `call`。

### 桌面端智能体客户端

除上文客户端外，以下桌面端智能体在支持远程 Streamable HTTP 时应优先使用托管 MCP，本地 stdio 仅作为备用方案：**ChatGPT（Codex）**、**GitHub Copilot**、**Cline**、**Roo Code**、**Continue**、**Kiro**、**Junie**、**Augment**、**Zed**、**Google Antigravity**、**Qoder**、**CodeBuddy** 和 **WorkBuddy**。

ChatGPT（Codex）可运行：

```bash
codex mcp add qveris --env QVERIS_API_KEY=your-api-key-here --env QVERIS_BASE_URL=https://qveris.ai/api/v1 -- npx -y @qverisai/mcp
```

对于 GitHub Copilot 以外的仅支持本地 stdio 的客户端，请在 MCP 设置中导入以下备用配置。Zed 在 Agent 面板中填写相同的名称、命令、参数和环境变量。

```json
{
  "mcpServers": {
    "qveris": {
      "command": "npx",
      "args": ["-y", "@qverisai/mcp"],
      "env": {
        "QVERIS_API_KEY": "your-api-key-here",
        "QVERIS_BASE_URL": "https://qveris.ai/api/v1"
      }
    }
  }
}
```

#### VS Code 中的 GitHub Copilot

GitHub Copilot 的 `mcp.json` 使用顶层 `servers` 对象，而不是 `mcpServers`。

##### 托管 MCP 配置

QVeris MCP Registry 清单发布并被 VS Code MCP Gallery 收录后，从 Gallery 安装即可使用托管端点并自动发现 OAuth。按提示在浏览器中完成登录即可。Gallery 收录由 GitHub 决定；也可以直接在 `.vscode/mcp.json` 中配置该端点：

```json
{
  "servers": {
    "qveris": {
      "type": "http",
      "url": "https://mcp.qveris.ai/mcp"
    }
  }
}
```

如需在 VS Code 中使用 API 密钥备用方案，请保留 `servers` 外层键，并通过密码输入保存密钥，避免将密钥提交到工作区：

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "qveris-api-key",
      "description": "QVeris API 密钥",
      "password": true
    }
  ],
  "servers": {
    "qveris": {
      "type": "http",
      "url": "https://mcp.qveris.ai/mcp",
      "headers": {
        "Authorization": "Bearer ${input:qveris-api-key}"
      }
    }
  }
}
```

##### 本地 stdio 备用方案

如果客户端环境不能使用远程 HTTP，请保留同一 `servers` 外层键，改用以下本地 stdio 条目：

```json
{
  "servers": {
    "qveris": {
      "command": "npx",
      "args": ["-y", "@qverisai/mcp"],
      "env": {
        "QVERIS_API_KEY": "your-api-key-here",
        "QVERIS_BASE_URL": "https://qveris.ai/api/v1"
      }
    }
  }
}
```

各环境的详细配置指南，请参考：

- [智能体安装指南](../../agent/SETUP.md)
- [Codex 与 ChatGPT 桌面端配置](codex-setup.md)
- [Claude Code 配置](claude-code-setup.md)
- [OpenCode 配置](opencode-setup.md)
- [IDE / CLI 配置](ide-cli-setup.md)

---

## 托管 MCP 详细说明

QVeris 提供远程 Streamable HTTP MCP 托管服务。对于支持它的客户端，这是首选 MCP 连接方式：无需安装本地软件包或运行后台进程。

```text
https://mcp.qveris.ai/mcp
```

支持 MCP OAuth 自动发现的客户端可按快速开始中的说明添加服务地址，并在浏览器中完成登录，无需创建 API 密钥。

### API 密钥备用方案

对于不支持 OAuth 自动发现的远程 MCP 客户端，可使用以下配置，在每次请求中发送 QVeris API 密钥：

```json
{
  "mcpServers": {
    "qveris": {
      "type": "http",
      "url": "https://mcp.qveris.ai/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_QVERIS_API_KEY"
      }
    }
  }
}
```

如需在 Claude Code 中使用此 API 密钥备用方案，可通过命令行添加：

```bash
claude mcp add --transport http qveris https://mcp.qveris.ai/mcp --scope user --header "Authorization: Bearer YOUR_QVERIS_API_KEY"
```

API 密钥接入步骤：

1. 在[控制台/API 密钥](/account?page=api-keys)创建密钥。
2. 将服务地址和 Bearer 请求头添加到客户端。客户端支持时，请用密钥管理或环境变量保存 API 密钥，切勿提交到源代码仓库。
3. 重新连接客户端，确认 `discover`、`inspect`、`probe`、`call` 可见。

服务会在会话启动时验证并绑定密钥。`401` 表示密钥缺失或无效；`503` 表示验证服务暂时不可用。更换密钥后请新建 MCP 会话。可前往[托管 MCP 页面](/hosted-mcp)复制配置。

不支持远程 Streamable HTTP MCP 的客户端仍可使用本地 stdio 软件包。

---

## 可用 MCP 工具

### 1. `discover`

使用自然语言发现能力。

这是**发现（Discover）**操作，**免费**使用。

| 参数 | 类型 | 必填 | 说明 |
|-----|------|------|------|
| `query` | string | 是 | 用自然语言描述所需能力 |
| `limit` | number | 否 | 最大返回数量（`1-100`，默认 `20`） |
| `session_id` | string | 否 | 用于追踪的会话标识符 |
| `view` | string | 否 | `routing` 返回精简 routing card；`full` 或省略返回完整结果 |
| `lang` | string | 否 | 响应语言：`zh` 或 `en`；省略时由服务端协商 |

示例：

```json
{
  "query": "天气预报 API",
  "limit": 10,
  "view": "routing",
  "lang": "zh"
}
```

典型响应字段：

- `search_id`
- `total`
- `results[]`
- `results[].tool_id`
- `results[].params`
- `results[].examples`
- `results[].stats`

---

### 2. `inspect`

在复用或调用之前，检查一个或多个已知 `tool_id` 的详情。

这是**检查（Inspect）**操作。

| 参数 | 类型 | 必填 | 说明 |
|-----|------|------|------|
| `tool_ids` | array | 是 | 要查询的工具 ID 数组 |
| `search_id` | string | 否 | 返回该工具的发现操作的搜索 ID |
| `session_id` | string | 否 | 用于追踪的会话标识符 |

示例：

```json
{
  "tool_ids": ["openweathermap.weather.execute.v1"],
  "search_id": "YOUR_SEARCH_ID"
}
```

以下情况建议使用 `inspect`：

- 多个候选能力看起来类似
- 调用前想重新确认参数
- 想检查成功率或延迟数据
- 复用上一轮对话中发现的工具

响应结构与 `/search` 一致，包含所请求工具的参数、示例和统计数据。

---

### 3. `probe`

若 provider OAuth 按终端用户隔离，请向 `probe` 和 `call` 传入相同的可选非空 `sub_user_id`。不需要子用户身份时省略；该字段不是访问令牌。

用于在不执行能力的情况下校验候选参数并获取零成本报价。输入包括 `tool_id`、可选 `parameters`、可选 `checks`（`schema`、`quote`、`coverage`、`sample`）以及可选 `live_budget`（`none`、`metadata`、`sampled`）。当前已实现 schema 与 quote；coverage 和 sample 可能返回 `unknown`。Probe 不执行能力，也不消耗积分。

如果 Probe 指出源契约无效或冲突，先 Inspect 能力以获取当前契约；问题未解决前不要猜测参数或执行。

---

### 4. `call`

零报价守卫会拒绝格式错误的约束或限制字段，以及明确与请求不一致的 Probe 工具身份。未回显身份的响应仍受支持；估算报价不是精确价格或支出上限。

调用已发现的 QVeris 能力。

调用响应可能包含紧凑的 `billing` 预结算账单。最终是否扣费请通过 `usage_history` 或 `credits_ledger` 查询。

| 参数 | 类型 | 必填 | 说明 |
|-----|------|------|------|
| `tool_id` | string | 是 | 来自发现结果的工具 ID |
| `search_id` | string | 是 | 发现该工具的搜索 ID |
| `params_to_tool` | object | 是 | 传递给工具的参数字典 |
| `session_id` | string | 否 | 用于追踪的会话标识符 |
| `model` | string | 否 | 可选模型标识（1–128 个字符，不含空白或控制字符）；不确定时省略 |
| `max_response_size` | number | 否 | 自动内联交付的 UTF-8 字节上限（默认 `20480`，`-1` 表示不限）；显式 `full` 优先于有限值 |
| `respond_with` | string | 否 | 省略时采用兼容的自动交付；`full` 强制完整内联数据，也可用 `summary` 或 `fields:<JSONPath,...>` |
| `require_zero_quote` | boolean | 否 | 先 Probe schema 和精确报价，再要求服务端仅接受零积分执行 |

示例：

显式 `respond_with: "full"` 必须返回完整内联 `result.data`，不得以 `truncated_content` 或替代性的 `full_content_file_url` 降级。超过平台硬安全限制时调用以 `response_too_large` 失败。省略 `respond_with` 时仍保留既有的 20KB 自动溢出行为。

摘要模式至少保留一种可用载荷：`summary` 对象、无损 `data`，或同时存在的 `truncated_content` 与 `full_content_file_url`。这些字段可以共存；仅凭模式不能保证摘要或下载链接存在。先检查 `success`，再检查字段是否存在；失败的摘要调用保留空 `data` 对象。

```json
{
  "tool_id": "openweathermap.weather.execute.v1",
  "search_id": "YOUR_SEARCH_ID",
  "params_to_tool": {"city": "北京", "units": "metric"},
  "model": "router-model-v1",
  "respond_with": "summary",
  "require_zero_quote": true
}
```

`require_zero_quote` 为 true 时，MCP server 会先 Probe 当前参数；只有能力可执行、声明支持 `require_zero_quote_v1`、schema 有效且精确报价等于零才继续。Execute 请求在顶层发送该字段。幂等 key 由宿主/客户端控制，不属于模型可见的 `call` 参数。客户端会生成 key，并在结果不确定时返回它，供 `lookup_execution` 查询。lookup 只接受该客户端实例签发或可信宿主代码显式绑定的 key。客户端仅在内存中保留最近 1,024 个 key；进程重启后，宿主必须从自己保存的数据调用 `QverisClient.bindExecutionKey(key)` 绑定原 key，才能继续查询。客户端绝不自动再次提交 Call。HTTP 409 冲突不会触发自动查询；请显式调用 `lookup_execution`，避免把之前的结果误认为本次请求。

投影参数仅在显式指定时发送。付费 `call` / `execute_tool` 请求严格 single-submit：MCP server 不会重试 `429`/`503`，不会跟随 HTTP 重定向，也不会删除被拒绝的投影字段后再次提交。投影错误仍按错误返回；`QVERIS_MAX_RETRIES` 仅用于读和审计工具。

典型成功响应字段：

- `execution_id`
- `tool_id`（所选投影返回时）
- `success`
- `result.data`，或显式请求的精简摘要字段
- `elapsed_time_ms` 或 `execution_time`
- `billing` / `pre_settlement_bill`（如可用）

---

### 5. `lookup_execution`

只读查询此前 Call 的执行结果，不会提交或重试 Execute。

| 参数 | 类型 | 必填 | 说明 |
|-----|------|------|------|
| `idempotency_key` | string | 是 | 不确定的 Call 返回的精确 key，或可信宿主代码恢复后绑定的 key |

响应可能是 `pending`、`completed`、`failed` 或 `unavailable`。需要时使用同一个 key 再次查询；`completed` 会在可用时包含原 Call 响应。

---

### 6. `usage_history`

当用户询问某次调用是否成功、失败或扣费时使用。默认 `summary` 模式，不会把全量历史塞进上下文。

常用参数：

- `mode`: `summary`、`search` 或 `export_file`
- `execution_id` / `search_id`
- `charge_outcome`: `charged`、`included`、`failed_not_charged`、`failed_charged_review`
- `min_credits` / `max_credits`
- `start_date` / `end_date`

`summary` 模式会优先请求服务端 `summary=true` 聚合摘要；若旧部署暂不支持，则回退到有上限的客户端聚合。

示例：

```json
{ "mode": "search", "execution_id": "EXECUTION_ID" }
```

### 7. `credits_ledger`

当用户询问余额为何变化时使用。默认 `summary` 模式。

常用参数：

- `mode`: `summary`、`search` 或 `export_file`
- `direction`: `consume`、`grant` 或 `any`
- `entry_type`
- `min_credits` / `max_credits`
- `start_date` / `end_date`

`summary` 模式会优先请求服务端 `summary=true` 聚合摘要；若旧部署暂不支持，则回退到有上限的客户端聚合。

示例：

```json
{ "mode": "search", "direction": "consume", "min_credits": 50 }
```

大量记录应使用 `mode: "export_file"`，MCP 服务器会写入 `.qveris/exports/*.jsonl` 并返回文件路径，而不是直接输出全量记录。

对于超大的工具调用输出，QVeris 可能返回：

- `truncated_content`
- `full_content_file_url`
- `message`

---

## 推荐使用模式

### 复制的服务/任务上下文

如果用户粘贴从安装页复制的 v1 JSON 上下文，请把它交给权威 CLI 消费入口：

```bash
qveris call --context @context.json --params @params.json
```

上下文只含公开 ID 和过期时间，不含参数或授权。CLI 会拒绝敏感/可执行内容和不支持的必需能力，把普通未来字段作为 warning 忽略，并刷新已过期的可用性/价格/权限快照。只有当前验证需要时才 Inspect/Probe，service-only context 只返回候选而不猜工具。不要把该 JSON 直接转换为 MCP `call` 或复用旧 `search_id`。

若工作流必须完全留在 MCP 内，请手动应用同一策略：公开 ID 只作搜索提示，重新 Discover，service-only context 返回候选，要求准确的当前工具匹配，仅在合同/参数/定价验证需要时 Inspect 或 Probe，再用新的 `search_id` Call。使用 `usage_history` 和 `credits_ledger` 确定最终结算；缺少最终审计数据就表示结算未知。

应根据任务适配度、数据质量/时效、费用、用户约束和调用开销，在已连接工具与 QVeris 之间选择。能力缺失、Provider 未知、需要跨 Provider 比较或 fallback，或用户明确指定 QVeris 时，QVeris 尤其适合；它不是所有任务的必经入口。

对于大多数 QVeris 任务，默认使用：

1. `discover` — 发现相关能力
2. Discover 已提供当前且完整的参数契约，并满足费用和用户约束时，直接 `call`

实践中：

- 仅在选择或构造合法请求依赖缺失/过期的契约详情，或需要比较候选时使用 `inspect`
- 仅在参数需要校验、预算决策需要当前报价、或明确要求预检时使用 `probe`；报价不等于锁价或授权
- Call 使用当前 Discover 结果的 `search_id`，并根据用户本次请求重新构造业务参数

---

## 会话管理

在单次用户会话中提供一致的 `session_id` 有助于：

- 保持用户会话连续性
- 随时间推移优化工具选择
- 更连贯的分析和追踪

若省略 `session_id`，MCP 服务器会在进程存活期间自动生成一个。该行为不等于语义路由记忆或持久化 schema 缓存。如果 Host 自行实现复用，必须按账户、API 地址、授权上下文和会话隔离；保留原始 `search_id`；分别管理 schema、费用和可用性的失效；不得缓存凭据、敏感业务值或业务结果。Host 未实现这些能力时，应重新 Discover，不能假设存在记忆。

---

## 故障排查

### MCP 服务器未出现在客户端

- 确认已安装 Node.js：`node --version`
- 确认客户端 MCP 配置为有效 JSON
- 确认 `QVERIS_API_KEY` 设置正确
- 修改配置后重启 MCP 客户端

### 工具可见但调用失败

- 验证 API 密钥是否有效
- 验证所选 `tool_id` 来自此前的发现结果
- 重新运行 `inspect` 检查工具后再调用
- 检查 `params_to_tool` 是否为有效对象

### Windows 特定问题

如果在某些客户端中直接执行 `npx` 失败，用 `cmd /c` 包裹：

```json
{
  "command": "cmd",
  "args": ["/c", "npx", "-y", "@qverisai/mcp"]
}
```

---

## 嵌入服务：可选的发现展示

嵌入服务可在新建 HTTP 会话时接收 `X-QVeris-Discovery-View: operations-v1`。会话工厂只收到规范化的可选 `discoveryView` 偏好；缺失、未知或重复值使用默认行为。认证后，服务可在创建服务器时将最终过滤的 `Tool[]` 作为 `presentationCatalog` 传入，初始化摘要和 `tools/list` 使用同一份目录。显式提供空目录或无效目录会被拒绝；无法安全生成短摘要时只省略摘要。展示不授予权限，也不保证覆盖、价格或客户端展示；服务仍须执行授权校验，且不得在此后替换目录。

## 相关文档

- [快速开始](getting-started.md)
- [REST API 文档](rest-api.md)
- [智能体安装指南](../../agent/SETUP.md)
- [IDE / CLI 配置指南](ide-cli-setup.md)
