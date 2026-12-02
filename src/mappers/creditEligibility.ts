/**
 * Map `GET /agent/api/credit/eligibility` (credit spec §9.3, F-1 step 1).
 *
 * Only for the applying agent, and only pass/fail per check plus the next step
 * (spec §10.2, BT-11): any raw data the backend attaches (hosts, hashes,
 * quotas, budgets) is dropped by the whitelist below.
 */
import { z } from "zod";
import { EvmAddress } from "../schemas.js";
import { formatU, toUnitString } from "../credit/amount.js";
import { CreditUpstreamError, issuePaths } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { toPendingTxList, type PendingTx } from "../credit/pendingTx.js";
import { UintString } from "../credit/schemas.js";
import { basisLabel, KNOWN_BASES } from "../credit/wording.js";
import { type Raw, optStr } from "./coerce.js";

export interface CheckResult {
  id: string;
  passed: boolean;
}

const CHECK_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_CHECKS = 64;

/** Accepts `[{id|code, passed}]` or `{ "C-1": true, ... }`; keeps only id + boolean. */
export function toChecks(raw: unknown): CheckResult[] {
  const entries: Array<[unknown, unknown]> = Array.isArray(raw)
    ? raw.map((c) => {
        const r = (c ?? {}) as Raw;
        return [r.id ?? r.code, r.passed];
      })
    : raw && typeof raw === "object"
      ? Object.entries(raw as Raw)
      : [];
  return entries
    .filter((e): e is [string, boolean] =>
      typeof e[0] === "string" && CHECK_ID.test(e[0]) && typeof e[1] === "boolean")
    .slice(0, MAX_CHECKS)
    .map(([id, passed]) => ({ id, passed }));
}

const ConsentTypedData = z.object({
  domain: z.object({
    name: z.string().max(64).optional(),
    version: z.string().max(16).optional(),
    chainId: z.union([z.number().int().positive(), z.string().regex(/^\d{1,12}$/)]),
    verifyingContract: EvmAddress,
  }),
  types: z.record(z.array(z.object({ name: z.string().max(64), type: z.string().max(64) })).max(16)),
  primaryType: z.literal("Consent"),
  message: z.object({
    agentId: UintString,
    sponsorId: UintString,
    owner: EvmAddress,
    maxPremiumBps: UintString,
    nonce: UintString,
    deadline: UintString,
  }),
});

export type ConsentTypedData = z.infer<typeof ConsentTypedData>;

const CONSENT_REFUSED =
  "后端给出的同意书不符合预期，为安全起见没有返回给 owner 签名。请稍后重试；如果持续出现请联系我们。";

/**
 * The EIP-712 consent for the owner to sign. Refused unless it is for this
 * agent and asks for no premium (spec C-9: maxPremiumBps == 0).
 */
export function toConsentTypedData(raw: unknown, agentId: string): ConsentTypedData {
  const parsed = ConsentTypedData.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(CONSENT_REFUSED, `bad consent: ${issuePaths(parsed.error)}`);
  }
  const { message, types } = parsed.data;
  if (!types.Consent) throw new CreditUpstreamError(CONSENT_REFUSED, "consent types missing Consent");
  if (message.agentId !== agentId) {
    throw new CreditUpstreamError(CONSENT_REFUSED, `consent for agent ${message.agentId}, asked ${agentId}`);
  }
  if (message.maxPremiumBps !== "0") {
    throw new CreditUpstreamError(CONSENT_REFUSED, `consent premium ${message.maxPremiumBps}`);
  }
  return parsed.data;
}

export interface EligibilityOut {
  ok: true;
  agent_id: string;
  basis?: string;
  basis_label?: string;
  amount?: string;
  amount_u?: string;
  bonded?: boolean;
  checks: CheckResult[];
  next_step?: string;
  consent: ConsentTypedData | null;
  bond_txs?: PendingTx[];
  instructions: string[];
}

export function toEligibility(data: Raw, agentId: string): EligibilityOut {
  const basisRaw = optStr(data.basis);
  const basis = basisRaw && KNOWN_BASES.includes(basisRaw) ? basisRaw : undefined;
  const amount = toUnitString(data.amount);
  const consent = data.consent == null ? null : toConsentTypedData(data.consent, agentId);
  const bondTxs = data.bond_txs == null ? undefined : toPendingTxList(data.bond_txs);
  const nextStep = optStr(data.next_step);

  return {
    ok: true,
    agent_id: agentId,
    ...(basis ? { basis, basis_label: basisLabel(basis) } : {}),
    ...(amount ? { amount, amount_u: formatU(amount) } : {}),
    ...(typeof data.bonded === "boolean" ? { bonded: data.bonded } : {}),
    checks: toChecks(data.checks),
    ...(nextStep && /^[a-z0-9_]{1,64}$/.test(nextStep) ? { next_step: nextStep } : {}),
    consent,
    ...(bondTxs ? { bond_txs: bondTxs } : {}),
    instructions: eligibilityInstructions(consent, bondTxs !== undefined),
  };
}

function eligibilityInstructions(consent: ConsentTypedData | null, needsBond: boolean): string[] {
  const steps: string[] = [];
  if (needsBond) {
    steps.push("先缴押金：owner 依次发出 bond_txs 里的交易（先授权，再缴押金），完成后再调用 credit_eligibility。");
  }
  if (consent) {
    const deadline = optTimestamp(consent.message.deadline);
    steps.push(
      "请 owner 本人用 EIP-712 签署 consent：同意由 BAS Credit 金库为该 agent 提供额度担保，签名本身不转移资金。" +
        (deadline !== undefined ? `同意书有效期到 ${formatUtc(deadline)}。` : ""),
      "Binance Agentic Wallet：先在 Binance App 打开开发者模式（一次性），再用 " +
        `\`baw sign-message preview --binanceChainId ${consent.domain.chainId} --signType EIP712 --message '<consent 的完整 JSON>'\`` +
        " 预览，owner 确认后 `execute`。",
      "签好后调用 request_line（agent_id、consent 里的 message、consent_sig），拿到开额度的待发交易，由 owner 自己发出并支付 gas。",
    );
  }
  return steps;
}
