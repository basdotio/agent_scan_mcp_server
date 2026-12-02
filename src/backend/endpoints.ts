/**
 * erc8004 backend REST paths used by the MCP tools.
 * Keep these in one place so a backend route change is a one-line edit.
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

  // BAS Credit (credit line spec §9.3). Business rejections come back as
  // code != 0 with `data.reason`; use BackendClient.getOutcome/postOutcome.
  // `loans` and `pool` are page-only and intentionally not wired to tools.
  creditCheck: "/agent/api/credit/check", // GET ?agent_id= | ?address= | ?name=
  creditEligibility: "/agent/api/credit/eligibility", // GET ?agent_id=
  creditLine: "/agent/api/credit/line", // POST { agent_id, consent, consent_sig }
  creditTxBorrow: "/agent/api/credit/tx/borrow", // GET ?agent_id=&amount=&term_days=&to=
  creditTxRepay: "/agent/api/credit/tx/repay", // GET ?loan_id=
} as const;
