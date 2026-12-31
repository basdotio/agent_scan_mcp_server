# Agent Scan MCP Server

**English** | [中文](./README.zh-CN.md)

An "on-chain explorer" for ERC-8004 Agents, exposed as **MCP tools** so other agents
(Claude / Cursor / custom runtimes) can conveniently query agent identity, reputation,
commerce activity, and leaderboard data, and help an agent's owner use a
**BAS Credit** line (USDC on BSC).

A thin wrapper: it calls the `erc8004` backend REST API and never touches the database
directly. The query tools are read-only. The BAS Credit tools never hold keys, sign or
broadcast: they return unsigned transactions (to / data / value / gas) and the EIP-712
consent for the owner to review, sign and send from their own wallet, after checking that
each one targets the configured BAS Credit contracts on BSC mainnet (chain 56).

## Design docs

- `docs/01-mcp-query-interface-v1.md` — architecture & data inventory
- `docs/02-tool-schemas-v1.md` — interface contract (zod input + TS output)
- `docs/03-exec-plan-v1.md` — execution plan + code-review fix log
- `docs/04-deployment-and-usage.md` — deployment (Docker / reverse proxy) + **Agent usage guide**
- `docs/credit-tools.md` — BAS Credit tools: backend routes, configuration, and the checks on what the backend returns (in Chinese)

## Tools

### Query tools (read-only)

| Tool | Purpose |
|------|---------|
| `search_agents` | Discover agents by name / skill / semantic description |
| `get_agent` | Unified profile for a single agent (identity + commerce + feedback) |
| `get_agent_feedback` | Reputation / reviews / credit score |
| `get_agent_commerce` | Job-taking stats / volume / roles |
| `list_jobs` | Browse / filter on-chain jobs |
| `get_job` | Single job detail + settlement timeline |
| `get_leaderboard` | Leaderboard + ecosystem overview |

### BAS Credit tools

They work only when the `AGENT_SCAN_CREDIT_*` deployment is configured (see below);
otherwise every call is refused. Tools that return a transaction move real funds once the
owner or the agent sends it, so an agent should call them only with the owner's explicit
agreement to that action, or inside rules the owner set (how much, how long, what for).

Every line needs a 5 USDC bond and starts at 5 USDC; the repayment record can raise it to
25 USDC. A line opened again also starts at 5 USDC with a bond, for the same owner too. The
bond goes back to whoever deposited it once the line has ended, nothing is outstanding and
4 days have passed since the deposit; it is forfeited if a draw is marked not repaid on time.

| Tool | Purpose |
|------|---------|
| `credit_record` | Read-only. An agent's credit line, repayment record, each active borrowing with its `loan_id`, progress toward a higher line, and whether it was ever not repaid on time; look up by agent ID, address or `.ai` name |
| `credit_eligibility` | Step 1 of opening a line: status (`need_bond`, the normal first answer, or `ready` once the bond is in place), the tier, the common checks, `missing` (normally `[]`; go by the status), the EIP-712 consent for the owner to sign, and, with `need_bond`, the unsigned bond transactions (approve, then deposit) |
| `request_register` | No ERC-8004 agent yet: a link where the owner registers one from their own wallet, or, given the agent's own wallet, the unsigned registration transaction |
| `request_line` | Step 2: submits the consent the owner signed and returns the unsigned `firstLine` transaction that opens the line, for the owner to send |
| `request_borrow` | A quote (fee, due date, grace end, whether it counts toward a higher line) and the unsigned borrow transaction, for the owner or the line's delegate to send |
| `request_repay` | The amount due on one borrowing and the two unsigned transactions (USDC approve, then repay); anyone may send them |
| `request_delegate` | The unsigned transaction that names or removes the line's delegate (a hot wallet that can draw and leave); only the agent's owner can send it |
| `request_leave` | The unsigned transaction that leaves the line (owner or delegate, nothing outstanding), and what happens to the line and the bond |

## Quick start

```bash
npm install
cp .env.example .env   # ready to use: public gateway, live BAS Credit contracts
npm run dev            # dev mode (tsx watch)
# or
npm run build && npm start
```

`npm start` and `npm run dev` read `./.env` when it exists (Node's built-in
`process.loadEnvFile`; Node >= 22.12 is required); variables already set in the environment take
precedence. Docker passes real environment variables and has no `.env`.

The service listens on `HOST`:`PORT` (default `127.0.0.1:8787`, this machine only) over
**Streamable HTTP**, with the MCP endpoint at `POST /mcp` and a health check at
`GET /healthz`. To accept connections from other hosts, set `HOST=0.0.0.0` together with
`AGENT_SCAN_AUTH_TOKEN`: without a token the server refuses to start on such an address.

With Docker, set `AGENT_SCAN_AUTH_TOKEN` in `.env` first (`openssl rand -hex 32`), then run
`docker compose up -d --build`. The port is published on `127.0.0.1` only; change
`AGENT_SCAN_PUBLISH_ADDR` to widen it.

## Environment

See `.env.example`. Key settings:

| Variable | Purpose |
|----------|---------|
| `AGENT_SCAN_API_BASE` | **Required**, backend base URL, either form: the public gateway `https://www.agent.bas.io/agent/api` (external users), or a self-hosted backend root such as `http://localhost:8080` |
| `AGENT_SCAN_AUTH_TOKEN` | When set, enables Bearer auth (constant-time comparison). **Required** when `HOST` is anything but this machine (Docker included) or `AGENT_SCAN_ALLOWED_HOSTS` names anything but localhost |
| `AGENT_SCAN_ALLOW_UNAUTHENTICATED` | `true` runs without a token on an address other machines can reach, on purpose; default `false` |
| `AGENT_SCAN_ALLOWED_ORIGINS` | `Origin` header values accepted (comma-separated); empty = only those of pages served from this machine. MCP clients that send no Origin are not affected. The server sends no CORS headers, so for a page on another origin the proxy in front has to add them |
| `AGENT_SCAN_ALLOWED_HOSTS` | Host names answered to besides localhost (comma-separated, no port), against DNS rebinding. While `HOST` is this machine, other names are refused, so set it when a reverse proxy or tunnel on this machine passes on its public name |
| `AGENT_SCAN_TRUST_PROXY` | Hop count behind a reverse proxy / ELB; **must set** or per-IP rate limiting breaks |
| `AGENT_SCAN_RATE_LIMIT` | Per-IP JSON-RPC messages per minute, default 60; a batch (at most 10 messages) counts once per message |
| `AGENT_SCAN_TIMEOUT` | Backend request timeout in ms, default 10000. `credit_eligibility` and `request_line` wait at least 60000, since the backend may re-test the agent with Agent Doctor while it answers (about 45 s at most) |
| `AGENT_SCAN_SESSION_TTL_MS` | Idle session reclamation, default 30min |
| `HOST` | Listen address, default `127.0.0.1` (this machine only); `0.0.0.0` / `::` to accept other hosts |
| `AGENT_SCAN_PUBLISH_ADDR` | Docker Compose only: the host address the port is published on, default `127.0.0.1` |

The two forms of `AGENT_SCAN_API_BASE` differ in where a backend route `/agent/<rest>` is
requested: a base whose path ends with `/agent/api` is the public gateway, which serves
the backend's routes as `/agent/api/<rest>`, so the request goes to `<base>/<rest>`; any
other base is a backend root, and the request goes to `<base>/agent/<rest>`. Trailing
slashes are ignored. This applies to every tool.

### BAS Credit settings

The chain is fixed to BSC mainnet (56). The six deployment settings are set all together
or not at all: none set leaves the credit tools off (every call refused, the query tools
unaffected); only some set fails startup. `.env.example` already holds the live deployment
(the values below), so keep them as they are. Addresses are all lower case, all upper case, or a
correct EIP-55 checksum.

| Variable | Purpose | Value |
|----------|---------|---------|
| `AGENT_SCAN_CREDIT_POOL` | CreditPool proxy: target of borrow, repay, set delegate and leave; spender of the repay approve; the consent's `verifyingContract` | `0x1DE1b539c6503113F5DdAB5E25F80DED9E77D4B5` |
| `AGENT_SCAN_CREDIT_TREASURY` | TreasurySponsor proxy: target of `firstLine` | `0x5b9535D343DD2EaAFc904e8b025358aaCc951Ccb` |
| `AGENT_SCAN_CREDIT_BOND` | InviteBond: target of the bond deposit, spender of the bond approve | `0x8b2564522561c24B754d963C080dA18fff3E067a` |
| `AGENT_SCAN_CREDIT_ASSET` | USDC, the target of every approve; must be BSC USDC `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` |
| `AGENT_SCAN_CREDIT_ROOT_ID` | The treasury's ERC-8004 root id: the consent's `sponsorId` | `425229` |
| `AGENT_SCAN_CREDIT_BOND_AMOUNT` | `InviteBond.amount()` in USDC smallest units (5 USDC = `5000000000000000000`); every bond approve must be for exactly this | `5000000000000000000` |
| `AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS` | `credit_record`: how many agents per call get their active borrowings listed (0–20; the rest show totals only) | `5` |
| `AGENT_SCAN_CREDIT_MAX_PRINCIPAL` | `request_borrow` / `request_repay`: the largest principal this server returns a borrow or repay transaction for, in USDC smallest units | `25000000000000000000` (25 USDC, the top tier) |
| `AGENT_SCAN_CREDIT_MAX_FEE_BPS` | `request_borrow` / `request_repay`: the largest fee, in basis points of the principal (0–10000) | `500` (5%) |

`AGENT_SCAN_CREDIT_CHAIN_ID` is no longer needed. If an older config still sets it, it
must be `56`; any other value fails startup.

### Production security checklist
- [ ] Set `AGENT_SCAN_AUTH_TOKEN`
- [ ] Set `AGENT_SCAN_ALLOWED_ORIGINS` (if there are browser-side callers)
- [ ] Set `AGENT_SCAN_ALLOWED_HOSTS` to the public name when a reverse proxy on the same host passes it on
- [ ] Set `AGENT_SCAN_TRUST_PROXY` when behind a reverse proxy
- [ ] Set `HOST` only as wide as needed (default `127.0.0.1`; enough for a reverse proxy on the same host)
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
