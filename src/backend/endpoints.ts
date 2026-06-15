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
} as const;
