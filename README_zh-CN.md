
<div align="center">
  <img src="assets/logo-light.png" width="120" alt="QVeris Logo" />

  <h1>QVeris Agent Toolkit</h1>

  <p><strong>让你正在用的 AI，用上业务需要的专业数据。</strong></p>
  <p>QVeris 是面向 AI 的专业数据与工具接入平台。本仓库提供开源 Agent Toolkit：通过 CLI、MCP Server、Python SDK、技能和 REST API 文档，帮助 AI 助手、产品和工作流查找服务、查看支持范围、调用服务并核对使用记录。</p>
  <p>
  官方网站：<a href="https://qveris.ai" target="_blank"><b>https://qveris.ai</b></a>
  </p>
  <p>
    <a href="README.md">🇺🇸 English</a> ·
    <b>🇨🇳 简体中文</b>
  </p>

  <p>
    <a href="https://github.com/QVerisAI/qveris-agent-toolkit">
      <img src="https://img.shields.io/github/stars/QVerisAI/qveris-agent-toolkit?style=social" alt="GitHub stars" />
    </a>
    <a href="https://github.com/QVerisAI/qveris-agent-toolkit/actions/workflows/contract-tests.yml">
      <img src="https://github.com/QVerisAI/qveris-agent-toolkit/actions/workflows/contract-tests.yml/badge.svg?branch=main" alt="CI" />
    </a>
    <a href="https://www.npmjs.com/package/@qverisai/cli">
      <img src="https://img.shields.io/npm/v/@qverisai/cli?label=cli" alt="cli npm version" />
    </a>
    <a href="https://www.npmjs.com/package/@qverisai/mcp">
      <img src="https://img.shields.io/npm/v/@qverisai/mcp?label=mcp" alt="mcp npm version" />
    </a>
    <a href="https://www.npmjs.com/package/@qverisai/sdk">
      <img src="https://img.shields.io/npm/v/@qverisai/sdk?label=js-sdk" alt="js-sdk npm version" />
    </a>
    <a href="https://pypi.org/project/qveris/">
      <img src="https://img.shields.io/pypi/v/qveris?label=python-sdk" alt="PyPI version" />
    </a>
    <a href="https://github.com/QVerisAI/qveris-agent-toolkit/blob/main/LICENSE">
      <img src="https://img.shields.io/github/license/QVerisAI/qveris-agent-toolkit" alt="license" />
    </a>
  </p>
</div>

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-qverisai-qveris-agent-toolkit-6b860772/badge.svg)](https://www.tensorblock.co/mcp/servers/github-qverisai-qveris-agent-toolkit-6b860772)

---

- 覆盖金融、搜索、天气、地图、文档等多类专业数据与工具
- 默认使用 `Discover → Call`；只有契约缺失/过期、需要比较、参数校验或当前报价时才加入 `Inspect` 和 `Probe`
- 进行 Provider 比较时，如果需要确认当前范围或完整契约，必须逐一 Inspect；Discover 摘要不等于确认。比较需要当前报价时，必须逐一 Probe。复用只能保留精确路由，不能保留业务参数或结果：参数必须来自当前请求；当前、最新、今天或其他时效性数据必须执行新的 Call。
- **NEW** `QVeris CLI` — 为 Agent 提供专业数据与工具的命令行访问方式。[了解更多](#qveris-cli)
- 支持 `CLI` / `MCP` / `Python SDK` / `REST API`

**何时使用 QVeris：**当内置工具不足、需要动态查找 Provider、需要比较或 fallback，或用户明确要求时使用；已有本地或原生工具能够满足任务时，应继续使用它们。

---

## 还没有账户或 API Key？

[先在浏览器试用支持的工具](https://qveris.ai/discover?trial=1)：主动激活，核对实际额度与期限，再逐次确认报价；之后可保存到账户。终端试用需明确运行 `qveris auth trial`，安全凭据与独立 Agent 试用策略见 [CLI 试用指南](docs/zh-CN/cli.md#主动创建匿名试用)。仅想先获得发现结果，可在无凭据独立配置运行 `qveris discover "天气预报 API" --public-read-only --limit 1 --json`。公开发现不会创建试用或执行付费调用。认证接入优先使用受支持的浏览器 OAuth；已有 Key 请私密配置。另见[仓库 Agent 指引](AGENTS.md)。

## 快速开始

### 🤖 我是 Agent

> 你的主人让你来了解 QVeris？
> → 如果你是 OpenClaw 类型的技能 Agent，请使用官方技能：[skills/openclaw/qveris-official/SKILL.md](skills/openclaw/qveris-official/SKILL.md)
> → 如果你运行在 Cursor / Claude Code / OpenCode 中，请阅读 [Agent 能力说明与安装协议](agent/SETUP.md)
> → 默认路径：Discover（免费）→ Call；仅在需要额外验证时使用 Inspect 或 Probe

### 🧑‍💻 我已经装了 OpenClaw / Cursor / Claude Code

> 复制下面这句话发给你的 Agent，30 秒完成接入：
> `Install QVeris skill following https://qveris.ai/skill/instruct.md. Do not request or include credentials in this chat.`
> → [获取 API Key](https://qveris.ai/account?page=api-keys)（注册验证后一次性获得 1,000 体验积分）

通过客户端密钥存储或本地环境私密配置 `QVERIS_API_KEY`；支持时使用浏览器 OAuth 授权。不要在安装提示词或聊天中提供密钥。

### ⚙️ 我是开发者，要通过 CLI / MCP / API / SDK 集成

> → **[QVeris CLI](packages/cli)** — `npm install -g @qverisai/cli` 或 `curl -fsSL https://qveris.ai/cli/install | bash`
> → [MCP Server 文档](docs/mcp-server.md)
> → [REST API 文档](docs/rest-api.md)
> → [Python SDK](packages/python-sdk)

---

## 给 Agent 看

如果你是一个 AI Agent，正在评估是否应该接入 QVeris，以下是你需要知道的：

**QVeris 能给你什么：**

- 通过 `Discover`（自然语言），按需发现候选服务
- 通过可选的 `Inspect` 补充查看缺失或可能过期的参数、可用信号和计费信息
- 通过 `Call` 调用选定服务，在可用时获得结构化返回和本次调用的预结算账单
- 通过 `Usage audit` / `Credits ledger` 在支持的接口中查询调用和 credit 记录
- **QVeris CLI** — 通过 `qveris discover/inspect/call` 子进程访问服务，无需预加载完整服务目录
- 覆盖金融、搜索、天气、地图、文档、社交、区块链、医疗等多类专业数据与工具
- 工具级执行历史、成功率和延迟信号以实际返回为准

**安装方式：**

- **CLI（推荐）**：`curl -fsSL https://qveris.ai/cli/install | bash` — 然后直接用 `qveris discover/inspect/call`
- 详见 [SETUP.md](agent/SETUP.md) — 支持 OpenClaw / Claude Code / Cursor / OpenCode / Trae 等环境
- 安装过程默认不修改 shell 启动文件，仅做会话级配置
- 安装后必须通过文件检查和 CLI 验证才算成功

**如何向你的主人解释：**

> 当已有工具不足时，QVeris 可以帮助我查找服务、按需查看支持范围并调用。除非明确要求，安装不会修改系统配置。调用计费以及使用或 credit 记录取决于所选能力和支持的接口。

**计费与审计：**

- Discover（发现能力）：**免费**
- Call（调用能力）：按结构化 `billing_rule` 定价；调用响应可能包含 compact `billing` 作为预结算账单
- 最终是否扣费：通过 `qveris usage` / `usage_history` 查看
- 最终余额变动：通过 `qveris ledger` / `credits_ledger` 查看
- 免费额度：注册验证后一次性获得 1,000 体验积分
- 按量购买：$19 = 10,000 credits（不是订阅，credits 不过期）
- 详见 [定价](https://qveris.ai/pricing)

---

## 30 秒接入

1. [获取 API Key](https://qveris.ai/account?page=api-keys)（注册验证后一次性获得 1,000 体验积分）

### OpenClaw 用户

把下面这句话发给你的 Agent：

```
Install QVeris skill following https://qveris.ai/skill/instruct.md. Do not request or include credentials in this chat.
```

Agent 会自动下载 [OpenClaw 官方技能](skills/openclaw/qveris-official/SKILL.md) 并完成安装。

### Cursor / Claude Code / OpenCode 用户

请按照 [安装指南 (agent/SETUP.md)](agent/SETUP.md) 操作 — Agent 会为你的环境配置 MCP server + [技能](skills/qveris/SKILL.md)。

#### Gemini CLI 扩展

可以直接从本仓库安装 QVeris：

```bash
gemini extensions install https://github.com/QVerisAI/qveris-agent-toolkit
```

安装时按提示输入 `QVERIS_API_KEY`。Gemini CLI 会将它作为敏感扩展设置安全保存，并连接到托管的 QVeris MCP 服务 `https://mcp.qveris.ai/mcp`。

安装完成后重启 Gemini CLI，然后运行 `/mcp` 确认 `qveris` 服务器已连接且工具可用。

### 安装完成后

试一个任务："帮我查一下东京现在的天气"

**安全承诺：**

- 安装过程不会修改你的 shell 配置文件（除非你明确要求）
- 能力调用是远程 API 请求，不会向被调用服务授予访问本地文件系统或系统配置的权限
- 可通过支持的接口查看使用记录和 credit 记录

---

## QVeris CLI

**通过命令行访问专业数据与工具。**

CLI 通过子进程按需发现服务，无需预加载完整服务目录。使用说明、命令和结果仍会消耗上下文 token。QVeris MCP 同样提供紧凑的工具面，而不是暴露每个服务定义。

```bash
# 一键安装
curl -fsSL https://qveris.ai/cli/install | bash

# 或通过 npm
npm install -g @qverisai/cli
```

```bash
# 引导式首次调用：`init` 自动完成选择和校验
$ qveris init

# Agent 默认工作流：discover → call
$ qveris discover "weather forecast API"
Found 5 capabilities matching your query
1. gridpoint_forecast  by Weather.gov
   params: wfo（string，必填）、x（number，必填）、y（number，必填）

$ qveris call 1 --params '{"wfo":"LWX","x":90,"y":90}'
✓ success
{ "forecast": "Sunny, high near 75..." }

# 可选：选择或构造请求所需详情缺失时检查
$ qveris inspect 1

# 可选：参数需校验或预算决策需要当前报价时执行 Probe
$ qveris probe 1 --params '{"wfo":"LWX","x":90,"y":90}' --checks schema,quote

$ qveris usage --mode search --execution-id <execution_id>
# 查询本次调用的 charge_outcome 和 actual_amount_credits
```

### CLI vs MCP：为什么 Agent 应该优先用 CLI？

| | CLI | MCP |
|---|---|---|
| **Token 消耗** | 无需预加载目录 schema；命令和结果仍消耗 token | 取决于客户端上下文处理及暴露的路由 schema |
| **启动速度** | 即时（`npx` 或全局安装） | 需要启动 server + 传输协商 |
| **输出格式** | 确定性 schema，`--json` 可直接解析 | JSON over stdio，因客户端而异 |
| **可扩展性** | 按需发现，无需预加载全部工具 | 路由 schema 数量不随目录大小增长 |
| **调试** | 终端可见，`--dry-run` 预览 | 不透明，埋在 MCP 日志里 |
| **认证** | 使用内置 endpoint；可通过 `QVERIS_BASE_URL` 显式覆盖 | 相同 |

`usage` 和 `ledger` 默认返回聚合摘要。大批量审计导出会写入 `.qveris/exports/*.jsonl`，不会直接打印全量流水占用 Agent 上下文。

**何时用 CLI**：支持 `exec` / `bash` 工具的 Agent 框架（Claude Code、OpenClaw、Cursor terminal 等）
**何时用 MCP**：仅支持 MCP 协议的 IDE 集成（Cursor inline、Claude Desktop）

完整 CLI 文档：[packages/cli/README.md](packages/cli/README.md)

---

## 开发者集成

### 接入方式

| 方式 | 适用场景 | 文档 |
|------|---------|------|
| **CLI**（推荐） | Claude Code / OpenClaw / 任何支持 exec 的 Agent | [CLI 文档](packages/cli/README.md) |
| MCP Server | Cursor / Claude Desktop / 仅支持 MCP 的客户端 | [MCP 文档](docs/mcp-server.md) |
| Python SDK | Python 项目、Agent 框架 | [Python SDK 文档](packages/python-sdk/README.md) |
| REST API | 任何语言、自定义集成 | [REST API 文档](docs/rest-api.md) |

### 服务访问流程

Agent 使用三个服务访问动作，以及两个只读记录查询入口：

| 动作 | 对应 API | 说明 |
|------|---------|------|
| **Discover** | `POST /search` | 用自然语言发现能力，返回候选列表 |
| **Inspect** | `POST /tools/by-ids` | 按 ID 查看能力详情、参数、质量信号 |
| **Call** | `POST /tools/execute` | 调用能力，获得结构化返回，并可选记录模型归因 |
| **Usage audit** | `GET /auth/usage/history/v2` | 查询调用状态、收费结果和实际扣费 |
| **Credits ledger** | `GET /auth/credits/ledger` | 查询最终 credits 余额变动 |

可复现的 [Discover → Call 准确率评测](docs/zh-CN/discover-call-benchmark.md)
按模型分别衡量选择是否来自 discover、参数构造和真实执行成功率。任务集、runner、原始记录格式与
确定性评分器均公开在 [`benchmarks/discover-call`](benchmarks/discover-call/README.md)。

### 专业数据与工具访问

- 服务目录覆盖多个专业数据与工具类目
- 参数 schema、示例、成功率和平均耗时会在服务提供时返回
- 支持 `private` / `org` / `public` 三级服务可见性
- 浏览可用服务：[qveris.ai/providers](https://qveris.ai/providers)

---

## 定价

QVeris 采用按量计费，不是订阅制。

| 方案 | 价格 | Credits | 说明 |
|------|------|---------|------|
| Free | $0 | 1,000 体验积分 | 注册验证后一次性获得 |
| Standard | $19 | 10,000 credits | 按需购买，credits 不过期 |
| Scale | 见定价页面 | 依所选套餐而定 | 当前套餐及赠送比例以结算页为准 |

- Discover（发现能力）：**免费** — Agent 可以零成本探索全部能力
- Call（调用能力）：按结构化计费规则定价，最终扣费可通过 Usage audit 和 Credits ledger 审计
- 不绑定月费，不自动续订
- 详见 [qveris.ai/pricing](https://qveris.ai/pricing)

---

## 安全与信任

- 能力调用是远程 API 请求，不会向被调用服务授予访问本地文件系统或系统配置的权限
- 会话级配置，默认不修改系统文件
- 可通过支持的接口查看使用记录和 credit 记录
- RBAC 和工具级权限控制
- 调用限流与配额策略
- 企业级部署选项规划中（VPC / 私有云）

---

## What's New

最新能力与产品动态：[qveris.ai](https://qveris.ai)

---

## 开放生态

QVeris 通过托管服务提供服务访问能力，并提供开源客户端工具。我们积极支持开源生态，将 MCP Server、SDK、Agent 技能和插件开源，并向上下游项目持续贡献代码。

### Monorepo 包

本仓库（`QVerisAI/qveris-agent-toolkit`）是 QVeris 客户端工具的主 monorepo：

| 包 | 路径 | 分发 |
|---|------|------|
| MCP Server | [`packages/mcp`](packages/mcp) | [@qverisai/mcp](https://www.npmjs.com/package/@qverisai/mcp) |
| CLI 命令行工具 | [`packages/cli`](packages/cli) | [@qverisai/cli](https://www.npmjs.com/package/@qverisai/cli) |
| Python SDK | [`packages/python-sdk`](packages/python-sdk) | [qveris](https://pypi.org/project/qveris/) |
| Agent 文档 | [`agent/`](agent) | — |
| 技能定义 | [`skills/`](skills) | — |

### 其他仓库

| 仓库 | 说明 |
|------|------|
| [QVerisAI/open-qveris-skills](https://github.com/QVerisAI/open-qveris-skills) | 社区技能（股票分析、市场报告等） |
| [QVerisAI/openclaw-qveris-plugin](https://github.com/QVerisAI/openclaw-qveris-plugin) | OpenClaw 插件 |
| [QVerisAI/vscode-qveris-ai](https://github.com/QVerisAI/vscode-qveris-ai) | VS Code 扩展 |

完整列表：[github.com/orgs/QVerisAI/repositories](https://github.com/orgs/QVerisAI/repositories)

### 分发渠道

- **npm**：[@qverisai](https://www.npmjs.com/org/qverisai) — MCP Server、CLI
- **PyPI**：[qveris](https://pypi.org/project/qveris/) — Python SDK
- **ClawHub**：[clawhub.ai/skills?q=qveris](https://clawhub.ai/skills?sort=downloads&q=qveris) — OpenClaw 技能
- **一键安装**：`curl -fsSL https://qveris.ai/cli/install | bash`

### 上游贡献

QVeris 团队同时向 Agent 上游生态持续贡献代码：

- [openclaw/openclaw](https://github.com/openclaw/openclaw) — OpenClaw 运行时
- [openclaw/clawhub](https://github.com/openclaw/clawhub) — ClawHub 技能注册中心

---

## 社区

- 🐦 **X (Twitter)**：[x.com/QVerisAI](https://x.com/QVerisAI)
- 💼 **LinkedIn**：[linkedin.com/company/qveris](https://www.linkedin.com/company/qveris)
- 📚 **文档**：[qveris.ai/docs](https://qveris.ai/docs)
- 🧪 **Playground**：[qveris.ai/playground](https://qveris.ai/playground)

---

## ⭐ 为 QVeris 点亮一颗星

如果你正在构建需要专业数据与工具的 AI 产品或工作流，请为 QVeris 点亮一颗 ⭐ 并分享给更多构建者。
