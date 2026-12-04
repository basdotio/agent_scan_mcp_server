/**
 * Owner-facing explanations for backend reason codes (`data.reason`), one per
 * code in the backend's table (credit_line_api.md "原因码", creditLineTypes.go).
 * Anything else falls back to a generic message that only shows the code.
 *
 * Wording follows credit spec §10.3 and §10.2: no thresholds, quotas or
 * internal grouping.
 */
import { formatUtc } from "./format.js";

export interface ReasonExtras {
  /** `retry_at` (EPOCH_FULL, TRUST_FULL): start of the next period. */
  retryAt?: number;
  /**
   * The transactions the reason refers to are attached to this result:
   * INVITE_PENDING's `transaction`, NEED_BOND's `bond_transactions`.
   */
  hasTransaction?: boolean;
}

const nextPeriod = (x: ReasonExtras): string =>
  x.retryAt !== undefined ? `下期开始时间：${formatUtc(x.retryAt)}。` : "请等下期再申请。";

const SEND_BOND =
  "owner 依次发出 bond_transactions 里的两笔交易（先授权，再缴押金），上链后再签同意书并调用 request_line" +
  "（同意书已过期就先重新调用 credit_eligibility）。";

const MESSAGES: Record<string, (x: ReasonExtras) => string> = {
  // eligibility / line checks
  AGENT_NOT_FOUND: () => "找不到这个 agent：BSC 上没有这个 ERC-8004 编号。请核对 agent_id。",
  IS_ROOT: () => "这个编号是担保方身份，不能申请额度。",
  AGENT_DEFAULTED: () => "该 agent 有未按期归还的记录，永久不能再获得额度或借款。",
  ALREADY_LINED: () => "该 agent 已经有额度，无需再申请。可用 credit_record 查看额度和还款记录。",
  OWNER_DEFAULTED: () => "该 agent 的 owner 地址有未按期归还的记录，名下 agent 都不能再获得额度或借款。",
  OWNER_HAS_LINE: () =>
    "同一 owner 同时只能有一条额度：该 owner 名下已有别的 agent 持有额度，或有一份尚未使用的申请。",
  OWNER_LIFETIME_LIMIT: () => "该 owner 名下拿过额度的 agent 数量已达上限，不能再为新的 agent 申请。",
  POOL_PAUSED: () => "额度服务暂时暂停，请稍后再试。还款不受暂停影响。",
  TREASURY_FULL: () => "当前可开出的额度已满，请稍后再试。",
  EPOCH_FULL: (x) => `本期可开出的新额度已用完。${nextPeriod(x)}`,
  TRUST_FULL: (x) => `本期免押金额度已用完。可以改走押金通道，或等下期再申请。${nextPeriod(x)}`,
  BLOCKED: () => "该 agent 或其 owner 当前不能申请额度。",
  BAD_CONSENT: () =>
    "同意书内容不符或已过期。请重新调用 credit_eligibility 获取新的同意书，由 owner 重新签名。",
  BAD_SIGNATURE: () =>
    "同意书签名无效。请确认由该 agent 当前的 owner 地址签名（合约钱包走 ERC-1271），然后重试。",
  INVITE_PENDING: (x) =>
    x.hasTransaction
      ? "已有一份尚未过期的开额度邀请，对应的待发交易已附在 transaction 里。请 owner 直接发出这笔交易，不要重复申请。"
      : "已有一份尚未过期的开额度邀请，但这次无法附上可发出的交易（可能已被使用，或属于别的 owner）。" +
        "请用 credit_record 查看是否已开通额度，或等邀请过期后再申请。",
  RATE_LIMITED: () => "申请太频繁，请稍后再试。",
  NEED_BOND: (x) =>
    x.hasTransaction
      ? `该 agent 需要先缴押金才能开额度：${SEND_BOND}`
      : "该 agent 需要先缴押金才能开额度，但这次没有附上可发出的缴押金交易。请重新调用 credit_eligibility 获取" +
        "缴押金的两笔交易（先授权，再缴押金），上链后再签同意书并调用 request_line。",
  AGENT_ID_USED: () => "这个 Agent ID 已经用过免押金的首条额度。请重新调用 credit_eligibility 查看可用的档位。",
  INVITES_PAUSED: () => "额度邀请暂时停发，请稍后再试。",
  // request / service
  INVALID_REQUEST: () => "后端认为请求参数不合法，请核对后重试。",
  CREDIT_UNAVAILABLE: () => "BAS Credit 服务暂时不可用，请稍后再试。",
  // borrow pre-flight
  NO_LINE: () => "该 agent 目前没有 BAS Credit 金库额度，请先用 credit_eligibility 查看能否开额度。",
  OWNER_CHANGED: () =>
    "该 agent 的 NFT 已经转手，额度不归当前持有人，不能借款。请用 credit_eligibility 重新查看。",
  LINE_FROZEN: () => "该额度已被冻结，不能新借款；已借的部分照常还款。",
  BOND_MISSING: () =>
    "押金状态不满足借款要求：押金通道的额度需要当前 owner 本人的押金，免押金额度下也不能残留他人的押金。请先处理押金再试。",
  LOAN_SIZE_OUT_OF_RANGE: () => "单笔借款金额不在允许范围内，请调整金额。",
  TERM_OUT_OF_RANGE: () => "借款期限不在允许范围内，请调整 term_days。",
  INSUFFICIENT_CAPACITY: () => "超过当前可借额度（额度减去在借）。可用 credit_record 查看可借余额。",
  INSUFFICIENT_LIQUIDITY: () => "资金池当前可借资金不足，请稍后再试或减少金额。",
  // repay pre-flight
  LOAN_NOT_FOUND: () => "找不到这笔借款，请核对 loan_id（可用 credit_record 查看在借的 loan_id）。",
  LOAN_NOT_ACTIVE: () => "这笔借款已结清，或已被标记为未按期归还，不能再还。",
  // delegate / leave pre-flight
  DELEGATE_IS_OWNER: () =>
    "填的是 owner 自己的地址：owner 本来就能借款和退出，不需要设为代理地址。请换成 owner 控制的另一个钱包。",
  DELEGATE_UNCHANGED: () =>
    "代理地址没有变化：这个地址已经是该 agent 的代理地址；或者要清除时，本来就没有代理地址。请核对后再试。",
  LOAN_OPEN: () =>
    "该 agent 还有未还的借款，全部还清后才能退出额度。可用 credit_record 查看在借的 loan_id，再用 request_repay 还款。",
};

export function reasonMessage(reason: string, extras: ReasonExtras = {}): string {
  const make = MESSAGES[reason];
  return make ? make(extras) : `后端未能完成该请求（原因码 ${reason}）。`;
}

/** Codes this service has a dedicated message for (tests keep this in sync with the backend table). */
export const KNOWN_REASONS = Object.keys(MESSAGES);
