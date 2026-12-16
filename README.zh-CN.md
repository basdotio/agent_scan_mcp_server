# Agent Scan MCP Server

[English](./README.md) | **中文**

面向 ERC-8004 Agent 的"链上浏览器"查询能力，封装成 **MCP tools**，让其他 agent
（Claude / Cursor / 自建 runtime）方便地查询 agent 身份、信誉、商务接单与排行榜数据。

只读、薄封装：底层调用 `erc8004` 后端 REST API，不直连数据库。

## 设计文档

- `docs/01-mcp-query-interface-v1.md` — 架构与数据盘点
- `docs/02-tool-schemas-v1.md` — 接口契约（zod 输入 + TS 输出）
- `docs/03-exec-plan-v1.md` — 执行计划 + 代码审查修复记录
- `docs/04-deployment-and-usage.md` — 部署（Docker/反代）+ **Agent 使用指南**

> 注：`docs/` 下文档均为英文。

## 工具一览（v1）

| Tool | 作用 |
|------|------|
| `search_agents` | 按名称/技能/语义发现 agent |
| `get_agent` | 单 agent 统一档案（身份+商务+信誉） |
| `get_agent_feedback` | 信誉/评价/信用分 |
| `get_agent_commerce` | 接单统计/成交额/角色 |
| `list_jobs` | 浏览/检索链上任务 |
| `get_job` | 单笔任务详情 + 结算时间线 |
| `get_leaderboard` | 排行榜 + 生态概览 |

## 快速开始

```bash
npm install
cp .env.example .env   # 填入 AGENT_SCAN_API_BASE
npm run dev            # 开发模式 (tsx watch)
# 或
npm run build && npm start
```

`npm start` 与 `npm run dev` 会读取 `./.env`（存在时；用 Node 内置的
`process.loadEnvFile`，需 Node >= 20.12），环境里已设的变量优先。Docker 直接传环境变量，没有 `.env`。

服务以 **Streamable HTTP** 传输监听 `HOST`:`PORT`（默认 `127.0.0.1:8787`，只有本机能连），MCP 端点 `POST /mcp`，
健康检查 `GET /healthz`。要让其他机器连进来，设 `HOST=0.0.0.0`；`docker-compose.yml` 在容器里已这样设。

## 环境变量

见 `.env.example`。关键项：

| 变量 | 作用 |
|------|------|
| `AGENT_SCAN_API_BASE` | **必填**，后端 base URL，两种写法均可：公网网关 `https://www.agent.bas.io/agent/api`（外部用户），或自建后端的根地址如 `http://localhost:8080` |
| `AGENT_SCAN_AUTH_TOKEN` | 设置后启用 Bearer 鉴权（常量时间比较） |
| `AGENT_SCAN_ALLOWED_ORIGINS` | 允许的 Origin 列表（逗号分隔），防 DNS rebinding；缺省接受任意（仅开发） |
| `AGENT_SCAN_TRUST_PROXY` | 反代/ELB 后的跳数，**必设**否则 per-IP 限流失效 |
| `AGENT_SCAN_RATE_LIMIT` | 每 IP 每分钟上限，默认 60 |
| `AGENT_SCAN_SESSION_TTL_MS` | 空闲 session 回收，默认 30min |
| `HOST` | 监听地址，默认 `127.0.0.1`（只有本机）；`0.0.0.0` / `::` 接受其他机器 |

两种写法的区别在于后端路由 `/agent/<rest>` 请求到哪里：路径以 `/agent/api` 结尾的是公网网关，
网关以 `/agent/api/<rest>` 提供后端路由，请求发往 `<base>/<rest>`；其他都当作后端根地址，请求发往
`<base>/agent/<rest>`。末尾的 `/` 会被忽略。所有工具都按此规则。

### 生产安全清单
- [ ] 设 `AGENT_SCAN_AUTH_TOKEN`
- [ ] 设 `AGENT_SCAN_ALLOWED_ORIGINS`（若有浏览器侧调用方）
- [ ] 反代后设 `AGENT_SCAN_TRUST_PROXY`
- [ ] `HOST` 只放到需要的范围（默认 `127.0.0.1`；反代在同一台机器时不用改）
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
