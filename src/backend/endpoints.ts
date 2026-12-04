/**
 * erc8004 backend REST paths used by the MCP tools.
 * Keep these in one place so a backend route change is a one-line edit.
 *
 * Paths are the backend's own routes (`/agent/...`). The public gateway
 * serves the same routes under `/agent/api/...` and rewrites them to
 * `/agent/...`; BackendClient maps a route onto either kind of
 * AGENT_SCAN_API_BASE (backend root or gateway `.../agent/api`), see ./url.ts.
 */
export const Endpoints = {
  agentList: "/agent/identity/list", // POST
  agentSearchSemantic: "/agent/identity/search/semantic", // POST
  agentCredits: "/agent/identity/credits", // GET ?uid=
  feedbackCredit: "/agent/feedback/credit", // GET ?uid=
  feedbacks: "/agent/identity/detail/feedbacks", // GET ?uid=
  commerceScores: "/agent/identity/commerce/scores", // GET ?uid=
  commerceStats: "/agent/identity/commerce/stats", // GET ?uid=
  commerceJobs: "/agent/commerce/jobs", // GET
  commerceJobDetail: "/agent/commerce/jobs/detail", // GET
  leaderboardScores: "/agent/leaderboard/scores", // GET
  leaderboard: "/agent/leaderboard", // GET

  // BAS Credit (docs/credit_line_api.md in the backend repo; gateway path
  // /agent/api/credit/*). Business rejections come back as code 1 with
  // `data.reason`; use BackendClient.getOutcome/postOutcome. `pool` is
  // page-only and intentionally not wired to tools.
  creditCheck: "/agent/credit/check", // GET ?agent_id= | ?address= | ?name=
  creditLoans: "/agent/credit/loans", // GET ?agent_id=&status=&page=&page_size=
  creditEligibility: "/agent/credit/eligibility", // GET ?agent_id=
  creditLine: "/agent/credit/line", // POST { agent_id, consent, consent_sig }
  creditTxBorrow: "/agent/credit/tx/borrow", // GET ?agent_id=&amount=&term_days=&to=
  creditTxRepay: "/agent/credit/tx/repay", // GET ?loan_id=
  creditTxDelegate: "/agent/credit/tx/delegate", // GET ?agent_id=&delegate= (zero address removes it)
  creditTxLeave: "/agent/credit/tx/leave", // GET ?agent_id=
} as const;
