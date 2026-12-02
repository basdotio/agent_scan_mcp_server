/**
 * Owner-facing explanations for backend reason codes (`data.reason`).
 *
 * - Credit spec §7.2 / §7.5 codes come straight from the spec.
 * - Borrow / repay codes are NOT defined by the spec; the ones below assume the
 *   backend reuses the contract error names in SCREAMING_SNAKE form (F-2, F-3).
 * - Anything else falls back to a generic message that only shows the code.
 *
 * Wording follows §10.3 and §10.2: no thresholds, quotas or internal grouping.
 */
import { formatUtc } from "./format.js";

export interface ReasonExtras {
  nextEpochAt?: number;
}

const nextPeriod = (x: ReasonExtras): string =>
  x.nextEpochAt !== undefined ? `下期开始时间：${formatUtc(x.nextEpochAt)}。` : "请等下期再申请。";

const MESSAGES: Record<string, (x: ReasonExtras) => string> = {
  // §7.2 common checks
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
  BLOCKED: () => "该 agent 或其 owner 当前不能申请额度。",
  // §7.2 line-only checks
  BAD_CONSENT: () =>
    "同意书内容不符或已过期。请重新调用 credit_eligibility 获取新的同意书，由 owner 重新签名。",
  BAD_SIGNATURE: () =>
    "同意书签名无效。请确认由该 agent 当前的 owner 地址签名（合约钱包走 EIP-1271），然后重试。",
  INVITE_PENDING: () =>
    "已有一笔尚未过期的开额度交易，已附在 tx 里。请 owner 直接发出这笔交易，不要重复申请。",
  RATE_LIMITED: () => "请求太频繁，请稍后再试。",
  // §7.5 tier selection
  NEED_BOND: () =>
    "该 agent 需要先缴押金才能开额度：owner 依次发出 bond_txs 里的交易（先授权，再缴押金），完成后再调用 credit_eligibility。",
  TRUST_FULL: (x) => `本期免押金额度已用完。可以改走押金通道，或等下期再申请。${nextPeriod(x)}`,
  // borrow / repay (assumed codes, see header)
  WRONG_SPONSOR: () => "该 agent 目前没有 BAS Credit 额度，请先用 credit_eligibility 申请。",
  IS_FROZEN: () => "该额度已被冻结，不能新借款。已借的部分照常还款。",
  NOT_CONTROLLER: () => "只有该 agent 的 owner 或其代理地址可以借款。",
  LOAN_SIZE_OUT_OF_RANGE: () => "单笔借款金额不在允许范围内，请调整金额。",
  INSUFFICIENT_CAPACITY: () => "超过当前可借额度（额度减去在借）。可用 credit_record 查看可借余额。",
  INSUFFICIENT_LIQUIDITY: () => "资金池当前可借资金不足，请稍后再试或减少金额。",
  TERM_OUT_OF_RANGE: () => "借款期限不在允许范围内，请调整 term_days。",
  BORROW_BLOCKED_BY_BACKER: () =>
    "担保方拒绝了这笔借款（例如 owner 已变更或押金不在）。请用 credit_record 查看额度状态。",
  LOAN_NOT_ACTIVE: () => "这笔借款已结清，或已被标记为未按期归还，不能再还。",
  LOAN_NOT_FOUND: () => "找不到这笔借款，请核对 loan_id。",
  WRONG_LOAN: () => "loan_id 与 agent 不匹配，请核对。",
};

export function reasonMessage(reason: string, extras: ReasonExtras = {}): string {
  const make = MESSAGES[reason];
  return make ? make(extras) : `后端未能完成该请求（原因码 ${reason}）。`;
}
