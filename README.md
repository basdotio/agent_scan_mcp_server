# Agent Scan MCP Server

**English** | [中文](./README.zh-CN.md)

An "on-chain explorer" for ERC-8004 Agents, exposed as **MCP tools** so other agents
(Claude / Cursor / custom runtimes) can conveniently query agent identity, reputation,
commerce activity, and leaderboard data.

Read-only, thin wrapper: it calls the `erc8004` backend REST API and never touches the
database directly.

## Design docs

- `docs/01-mcp-query-interface-v1.md` — architecture & data inventory
- `docs/02-tool-schemas-v1.md` — interface contract (zod input + TS output)
- `docs/03-exec-plan-v1.md` — execution plan + code-review fix log
- `docs/04-deployment-and-usage.md` — deployment (Docker / reverse proxy) + **Agent usage guide**

## Tools (v1)

| Tool | Purpose |
|------|---------|
| `search_agents` | Discover agents by name / skill / semantic description |
| `get_agent` | Unified profile for a single agent (identity + commerce + feedback) |
| `get_agent_feedback` | Reputation / reviews / credit score |
| `get_agent_commerce` | Job-taking stats / volume / roles |
| `list_jobs` | Browse / filter on-chain jobs |
| `get_job` | Single job detail + settlement timeline |
| `get_leaderboard` | Leaderboard + ecosystem overview |

## Quick start

```bash
npm install
cp .env.example .env   # set AGENT_SCAN_API_BASE
npm run dev            # dev mode (tsx watch)
# or
npm run build && npm start
```

The service listens on `PORT` (default 8787) over **Streamable HTTP**, with the MCP
endpoint at `POST /mcp` and a health check at `GET /healthz`.

## Environment

See `.env.example`. Key settings:

| Variable | Purpose |
|----------|---------|
| `AGENT_SCAN_API_BASE` | **Required**, backend base URL |
| `AGENT_SCAN_AUTH_TOKEN` | When set, enables Bearer auth (constant-time comparison) |
| `AGENT_SCAN_ALLOWED_ORIGINS` | Origin allowlist (comma-separated) to prevent DNS rebinding; empty = accept any (dev only) |
| `AGENT_SCAN_TRUST_PROXY` | Hop count behind a reverse proxy / ELB; **must set** or per-IP rate limiting breaks |
| `AGENT_SCAN_RATE_LIMIT` | Per-IP requests per minute, default 60 |
| `AGENT_SCAN_SESSION_TTL_MS` | Idle session reclamation, default 30min |

### Production security checklist
- [ ] Set `AGENT_SCAN_AUTH_TOKEN`
- [ ] Set `AGENT_SCAN_ALLOWED_ORIGINS` (if there are browser-side callers)
- [ ] Set `AGENT_SCAN_TRUST_PROXY` when behind a reverse proxy
- [ ] Expose externally only through an HTTPS reverse proxy

## Connecting (MCP client example)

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
