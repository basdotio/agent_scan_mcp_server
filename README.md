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

`npm start` and `npm run dev` read `./.env` when it exists (Node's built-in
`process.loadEnvFile`, Node >= 20.12); variables already set in the environment take
precedence. Docker passes real environment variables and has no `.env`.

The service listens on `HOST`:`PORT` (default `127.0.0.1:8787`, this machine only) over
**Streamable HTTP**, with the MCP endpoint at `POST /mcp` and a health check at
`GET /healthz`. Set `HOST=0.0.0.0` to accept connections from other hosts;
`docker-compose.yml` does this inside the container.

## Environment

See `.env.example`. Key settings:

| Variable | Purpose |
|----------|---------|
| `AGENT_SCAN_API_BASE` | **Required**, backend base URL, either form: the public gateway `https://www.agent.bas.io/agent/api` (external users), or a self-hosted backend root such as `http://localhost:8080` |
| `AGENT_SCAN_AUTH_TOKEN` | When set, enables Bearer auth (constant-time comparison) |
| `AGENT_SCAN_ALLOWED_ORIGINS` | Origin allowlist (comma-separated) to prevent DNS rebinding; empty = accept any (dev only) |
| `AGENT_SCAN_TRUST_PROXY` | Hop count behind a reverse proxy / ELB; **must set** or per-IP rate limiting breaks |
| `AGENT_SCAN_RATE_LIMIT` | Per-IP requests per minute, default 60 |
| `AGENT_SCAN_SESSION_TTL_MS` | Idle session reclamation, default 30min |
| `HOST` | Listen address, default `127.0.0.1` (this machine only); `0.0.0.0` / `::` to accept other hosts |

The two forms of `AGENT_SCAN_API_BASE` differ in where a backend route `/agent/<rest>` is
requested: a base whose path ends with `/agent/api` is the public gateway, which serves
the backend's routes as `/agent/api/<rest>`, so the request goes to `<base>/<rest>`; any
other base is a backend root, and the request goes to `<base>/agent/<rest>`. Trailing
slashes are ignored. This applies to every tool.

### Production security checklist
- [ ] Set `AGENT_SCAN_AUTH_TOKEN`
- [ ] Set `AGENT_SCAN_ALLOWED_ORIGINS` (if there are browser-side callers)
- [ ] Set `AGENT_SCAN_TRUST_PROXY` when behind a reverse proxy
- [ ] Set `HOST` only as wide as needed (default `127.0.0.1`; a reverse proxy on the same host needs nothing more)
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
