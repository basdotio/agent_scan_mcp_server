# Agent Scan MCP Server

[English](./README.md) | **中文**

面向 ERC-8004 Agent 的"链上浏览器"查询能力，封装成 **MCP tools**，让其他 agent
（Claude / Cursor / 自建 runtime）方便地查询 agent 身份、信誉、商务接单与排行榜数据，
并帮 agent 的 owner 使用 **BAS Credit** 额度（BSC 上的 USDC）。

薄封装：底层调用 `erc8004` 后端 REST API，不直连数据库。查询工具只读。BAS Credit 工具不持钥、
不签名、不广播：只返回待签交易（to / data / value / gas）和 EIP-712 同意书，由 owner（或在 owner 定好的规则内行事的 agent）
核对、签名、用自己的钱包发出；返回前逐笔核对是否发往配置的 BSC 主网（链 56）BAS Credit 合约。

## 设计文档

- `docs/01-mcp-query-interface-v1.md` — 架构与数据盘点
- `docs/02-tool-schemas-v1.md` — 接口契约（zod 输入 + TS 输出）
- `docs/03-exec-plan-v1.md` — 执行计划 + 代码审查修复记录
- `docs/04-deployment-and-usage.md` — 部署（Docker/反代）+ **Agent 使用指南**
- `docs/credit-tools.md` — BAS Credit 工具：后端接口、配置、对后端返回内容的核对（中文）

> 注：除 `docs/credit-tools.md` 外，`docs/` 下文档均为英文。

## 工具一览

### 查询工具（只读）

| Tool | 作用 |
|------|------|
| `search_agents` | 按名称/技能/语义发现 agent |
| `get_agent` | 单 agent 统一档案（身份+商务+信誉） |
| `get_agent_feedback` | 信誉/评价/信用分 |
| `get_agent_commerce` | 接单统计/成交额/角色 |
| `list_jobs` | 浏览/检索链上任务 |
| `get_job` | 单笔任务详情 + 结算时间线 |
| `get_leaderboard` | 排行榜 + 生态概览 |

### BAS Credit 工具

只有配置了 `AGENT_SCAN_CREDIT_*` 部署（见下文）才能用，否则每次调用都拒绝。返回交易的工具，
交易一经 owner 或 agent 发出就动用真实资金，agent 只应在 owner 明确同意这一步、或在 owner 定好的规则（金额、期限、用途）之内调用。

每条额度都要缴 5 USDC 押金，从 5 USDC 起；还款记录可以把它提到 25 USDC。再开一条额度，同一个
owner 也一样，仍从 5 USDC 起并要缴押金。额度结束、没有在借且押金缴满 4 天后，押金退回缴押金的
地址；有一笔被标记未按期归还，押金就不退。

| Tool | 作用 |
|------|------|
| `credit_record` | 只读。agent 的额度、还款记录、每笔在借（含 `loan_id`）、提额进度、是否有未按期归还；按 agent ID、地址或 `.ai` 名字查 |
| `credit_eligibility` | 开额度第 1 步：状态（第一次正常是 `need_bond`，押金到位后是 `ready`）、档位、C 组检查、`missing`（正常为 `[]`，以状态为准）、待 owner 签的 EIP-712 同意书，`need_bond` 时附缴押金的两笔待发交易（先 approve 再 deposit） |
| `request_register` | 还没有 ERC-8004 agent 时：返回 owner 用自己钱包注册的网页链接；给了 agent 自己的钱包则返回注册的待发交易 |
| `request_line` | 第 2 步：提交 owner 签好的同意书，返回开额度的 `firstLine` 待发交易，由 owner 发出 |
| `request_borrow` | 报价（费用、到期时间、宽限期结束、是否计入提额）和借款待发交易，由 owner 或额度代理发出 |
| `request_repay` | 一笔在借的应还金额和两笔待发交易（先 USDC approve 再 repay），任何人都可以发 |
| `request_delegate` | 设置或清除额度代理（可借款、可退出的热钱包）的待发交易，只有 agent 的 owner 能发 |
| `request_leave` | 退出额度的待发交易（owner 或代理发，须没有在借），以及额度和押金之后怎么处理 |

## 快速开始

```bash
npm install
cp .env.example .env   # 可直接用：公网网关与 BAS Credit 主网合约都已填好
npm run dev            # 开发模式 (tsx watch)
# 或
npm run build && npm start
```

`npm start` 与 `npm run dev` 会读取 `./.env`（存在时；用 Node 内置的
`process.loadEnvFile`，需 Node >= 22.12），环境里已设的变量优先。Docker 直接传环境变量，没有 `.env`。

服务以 **Streamable HTTP** 传输监听 `HOST`:`PORT`（默认 `127.0.0.1:8787`，只有本机能连），MCP 端点 `POST /mcp`，
健康检查 `GET /healthz`。要让其他机器连进来，设 `HOST=0.0.0.0` 并同时设 `AGENT_SCAN_AUTH_TOKEN`：这种地址上没有 token 时服务拒绝启动。

用 Docker 时先在 `.env` 里设 `AGENT_SCAN_AUTH_TOKEN`（`openssl rand -hex 32`），再运行
`docker compose up -d --build`。端口默认只发布在 `127.0.0.1`，要放宽改 `AGENT_SCAN_PUBLISH_ADDR`。

## 环境变量

见 `.env.example`。关键项：

| 变量 | 作用 |
|------|------|
| `AGENT_SCAN_API_BASE` | **必填**，后端 base URL，两种写法均可：公网网关 `https://www.agent.bas.io/agent/api`（外部用户），或自建后端的根地址如 `http://localhost:8080` |
| `AGENT_SCAN_AUTH_TOKEN` | 设置后启用 Bearer 鉴权（常量时间比较）。`HOST` 不是本机（Docker 也算）或 `AGENT_SCAN_ALLOWED_HOSTS` 里有 localhost 以外的名字时**必填** |
| `AGENT_SCAN_ALLOW_UNAUTHENTICATED` | 设 `true` 表示有意在其他机器能连到的地址上不设 token；默认 `false` |
| `AGENT_SCAN_ALLOWED_ORIGINS` | 接受哪些 `Origin` 请求头（逗号分隔）；缺省只接受本机页面的。不带 Origin 的 MCP 客户端不受影响。本服务不发 CORS 头，别的来源的网页要读到结果，得由前面的反代加上 |
| `AGENT_SCAN_ALLOWED_HOSTS` | 除 localhost 外还应答哪些主机名（逗号分隔，不带端口），防 DNS rebinding。`HOST` 是本机时其他主机名一律拒绝，所以同机的反代或隧道若把公网域名传过来，要在这里填上 |
| `AGENT_SCAN_TRUST_PROXY` | 反代/ELB 后的跳数，**必设**否则 per-IP 限流失效 |
| `AGENT_SCAN_RATE_LIMIT` | 每 IP 每分钟的 JSON-RPC 消息上限，默认 60；批量请求（最多 10 条）按条计数 |
| `AGENT_SCAN_TIMEOUT` | 后端请求超时（毫秒），默认 10000。`credit_eligibility` 和 `request_line` 至少等 60000：后端答复时可能当场让 Agent Doctor 重测 agent，最长约 45 秒 |
| `AGENT_SCAN_SESSION_TTL_MS` | 空闲 session 回收，默认 30min |
| `HOST` | 监听地址，默认 `127.0.0.1`（只有本机）；`0.0.0.0` / `::` 接受其他机器 |
| `AGENT_SCAN_PUBLISH_ADDR` | 仅 Docker Compose：端口发布在宿主机的哪个地址，默认 `127.0.0.1` |

两种写法的区别在于后端路由 `/agent/<rest>` 请求到哪里：路径以 `/agent/api` 结尾的是公网网关，
网关以 `/agent/api/<rest>` 提供后端路由，请求发往 `<base>/<rest>`；其他都当作后端根地址，请求发往
`<base>/agent/<rest>`。末尾的 `/` 会被忽略。所有工具都按此规则。

### BAS Credit 配置

链固定为 BSC 主网（56）。六个部署变量全设或全不设：全不设时信用工具关闭（每次调用都拒绝，查询工具不受影响）；
只设一部分时启动失败。`.env.example` 里已填好主网部署（即下表的值），不用改。地址全小写、全大写或正确的 EIP-55 校验和。

| 变量 | 作用 | 值 |
|------|------|------|
| `AGENT_SCAN_CREDIT_POOL` | CreditPool 代理：借款、还款、设代理、退出的目标，还款 approve 的 spender，同意书的 `verifyingContract` | `0x1DE1b539c6503113F5DdAB5E25F80DED9E77D4B5` |
| `AGENT_SCAN_CREDIT_TREASURY` | TreasurySponsor 代理：`firstLine` 的目标 | `0x5b9535D343DD2EaAFc904e8b025358aaCc951Ccb` |
| `AGENT_SCAN_CREDIT_BOND` | InviteBond：缴押金的目标、押金 approve 的 spender | `0x8b2564522561c24B754d963C080dA18fff3E067a` |
| `AGENT_SCAN_CREDIT_ASSET` | USDC，每笔 approve 的目标；必须是 BSC USDC `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` |
| `AGENT_SCAN_CREDIT_ROOT_ID` | 金库的 ERC-8004 root 编号：同意书的 `sponsorId` | `425229` |
| `AGENT_SCAN_CREDIT_BOND_AMOUNT` | `InviteBond.amount()`，USDC 最小单位（5 USDC = `5000000000000000000`）；押金 approve 必须正好是它 | `5000000000000000000` |
| `AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS` | `credit_record` 每次最多为几个 agent 列出每笔在借（0–20，其余只给合计） | `5` |
| `AGENT_SCAN_CREDIT_MAX_PRINCIPAL` | `request_borrow` / `request_repay`：本服务给出借款或还款交易的单笔本金上限，USDC 最小单位 | `25000000000000000000`（25 USDC，最高档） |
| `AGENT_SCAN_CREDIT_MAX_FEE_BPS` | `request_borrow` / `request_repay`：费用上限，占本金的基点（0–10000） | `500`（5%） |

`AGENT_SCAN_CREDIT_CHAIN_ID` 不再需要。旧配置里还设着的话只能是 `56`，其他值启动失败。

### 生产安全清单
- [ ] 设 `AGENT_SCAN_AUTH_TOKEN`
- [ ] 设 `AGENT_SCAN_ALLOWED_ORIGINS`（若有浏览器侧调用方）
- [ ] 同机反代会传公网域名时，把它填进 `AGENT_SCAN_ALLOWED_HOSTS`
- [ ] 反代后设 `AGENT_SCAN_TRUST_PROXY`
- [ ] `HOST` 只放到需要的范围（默认 `127.0.0.1`；同机反代够用）
- [ ] 仅经 HTTPS 反代对外暴露

## 连接（MCP client 示例）

```jsonc
{
  "mcpServers": {
    "agent-scan": {
      "type": "http",
      "url": "http://localhost:8787/mcp",
      "headers": { "Authorization": "Bearer <token-if-set>" }
    }
  }
}
```
