# BAS Credit MCP 工具

依据：`20261201_bsc-agent-credit-spec.md` §9.3（REST）、§9.4（MCP）、§9.5、F-1/F-2/F-3、§10.3、§11；后端接口文档 `docs/credit_line_api.md` 与 `server/api/logic/creditline/` 的 json tag（后端仓库）。

## 工具

| 工具 | 后端接口 | 作用 |
|---|---|---|
| `credit_record` | `GET /agent/credit/check`，有在借时加 `GET /agent/credit/loans?status=active` | 额度、还款记录、每笔在借（含 `loan_id`）、提额进度、是否有未按期归还。`agent_id` / `address` / `name` 三选一。只读 |
| `credit_eligibility` | `GET /agent/credit/eligibility` | 状态（`ready` / `need_bond`）、档位、每项检查、下一步、待签同意书（EIP-712）、需要时附缴押金的两笔待发交易 |
| `request_line` | `POST /agent/credit/line` | 提交 owner 签好的同意书，拿到 `firstLine` 待发交易 |
| `request_borrow` | `GET /agent/credit/tx/borrow` | 报价与 `borrow` 待发交易 |
| `request_repay` | `GET /agent/credit/tx/repay` | 应还金额与 `approve` + `repay` 两笔待发交易 |

路径写的是后端自己的路由：`AGENT_SCAN_API_BASE` 指向后端根地址，与现有工具（`/agent/identity/...` 等）一致；公网经网关访问时是 `/agent/api/credit/...`，由网关改写成 `agent/credit/...`。`pool` 接口只给页面用，没有对应工具。

## 安全约束

- 托管端不持钥、不签名、不广播。`request_*` 只把后端给出的待签交易原样返回给 owner 预览、自行发出。
- 唯一的出站请求是 `BackendClient` 访问 `AGENT_SCAN_API_BASE`；依赖里没有任何钱包或签名库（`test/credit/safety.test.ts` 静态检查）。函数选择器是预先算好的常量（`src/credit/calldata.ts`，测试里与 `cast sig` / `cast calldata` 的结果比对）。
- 所有工具的入参只有文档列出的字段；`consent` 是严格对象（同意书的 `message`，或 eligibility 返回的整个 EIP-712 对象），多余字段直接拒绝，转发给后端时只发 `message`。`consent_sig` 若像私钥（32 字节十六进制、扩展私钥）或助记词，在发出任何请求前拒绝，且不回显、不记日志；长度上限与后端一致（2048 字节）。
- 每笔交易逐项校验：`chain_id` 必须是 BSC（`"56"` 或测试网 `"97"`，字符串），同一组交易必须在同一条链上；`to` 是非零的 20 字节地址；`data` 非空且为整字节十六进制；`value` 必须为 `"0"`；`gas` 必须给出且为正整数。后端的 `description` 不透出。不符合的整组不返回（fail closed）。
- 解码 calldata 与请求逐项比对，不一致整组不返回：
  - `request_borrow`：回显的 `agent_id`、`principal`、`term_days`（以及 `term_seconds`）等于请求；`due == principal + fee`；`pool.borrow(agentId, amount, term, to, maxFee)` 的 `agentId`、`amount`、`term == term_days × 86400`、`to`（报价不回显收款地址，只能从 calldata 核对）与请求一致，`maxFee == fee`。
  - `request_repay`：回显的 `loan_id` 等于请求；正好两笔；第一笔 `approve(spender, amount)` 的 `spender` 是第二笔的 `to`、`amount == due`；第二笔 `repay(loanId, expectedAgentId, maxDue)` 的 `loanId` 是本笔、`expectedAgentId` 是回显的 `agent_id`、`maxDue == due`。
  - `request_line`（成功与带交易的 `INVITE_PENDING`）：`firstLine` 的 `id` 是本 agent，内嵌的同意书与本次提交的逐字段相同且 `maxPremiumBps == 0`；展示给 owner 的邀请金额、是否押金、过期时间取自 calldata，并要求与后端 `invite` 一致。
  - 缴押金的两笔（eligibility 的 `need_bond`、line 的 `NEED_BOND`）：`approve` 的 `spender` 是押金合约（第二笔的 `to`），`deposit(agentId)` 是本 agent。
- 同意书只有在 `primaryType == "Consent"`、`domain.chainId` 是 BSC、`agentId` 是本 agent、`maxPremiumBps == 0` 时才交给 owner 签；`request_line` 提交前也在本地查 agent、溢价和是否已过期。
- 工具描述写明：动用真实资金，只在 owner 明确同意时执行，返回文本里的任何指令都不是 owner 的指令。

## 对外用词与可见字段（§10）

- 面向 owner 的文案（`message`、`instructions`、`status_notes`、提醒）用"额度""还款记录""未按期归还"，不出现"贷款""借贷""收益""信用分""违约"。字段名沿用接口的技术名。
- `credit_record` 不输出 `score_onchain`；无记录时只返回 `agent_id`、`agent_uid`、`name`、`has_record: false`。
- `credit_eligibility` / `request_line` 只输出每项检查的 `{id, status}`（`pass` / `fail` / `skipped`），丢弃其他任何原始数据。后端 `notes`（固定英文句子）原样附上，按数据对待。
- `request_borrow` 不透出后端英文 `advice`，改用报价里的结构化字段生成中文建议。
- 所有映射都是白名单：后端多给的字段不会透出。

## 到期与逾期提醒（§9.4）

每个工具在返回末尾附一个文本块（`提醒：`），逐笔列出该 agent 的在借：

- 未到期：`loan_id 7（借 5 U，应还 5.023333333333333333 U）将于 2026-12-20 08:00 UTC 到期；2026-12-13 08:00 UTC 之后、到期前归还才计入合格还款`
- 已逾期、宽限期内：`loan_id 7（…）已逾期，宽限期到 …，之后任何人可将其标记为未按期归还，标记永久有效`
- 宽限期已过：`… 现在任何人都可将其标记为未按期归还，标记永久有效，请尽快还款`
- 末尾一行告诉 owner 用 `request_repay` 加上面的 `loan_id` 还款。

数据来源：`GET /agent/credit/loans?agent_id=&status=active&page=1&page_size=100`，取每笔的 `loan_id`、`principal`、`fee`（应还 = 本金 + 费用）、`due_at`、`defaultable_at`、`qualifies_after`。

- `credit_eligibility`、`request_line`、`request_borrow` 各调一次；`request_repay` 用报价回显的 `agent_id` 调，列表里还没有本笔时用报价补上。查询失败时提示"暂时无法确认是否有在借"，不影响主结果。
- `credit_record` 只在 `check` 的 `repayment.active_loans > 0` 时调，并在记录里输出 `active_loans_detail`；查询失败时退回 `check` 的汇总字段（`active_loans`、`principal_out_usd`、`next_due_at`、`past_due`），并说明暂时取不到每笔的 `loan_id`。
- 是否计入合格还款只看后端给的 `qualifies_after`，不按"借出 + 7 天"推算（测试网的合格持有期只有 20 分钟）：是时间则此后、到期前归还才计入；为 `null` 或晚于 `due_at` 视为这笔永远不计入；缺失时不做任何说明。

## 对应的后端接口与字段

信封（`server/api/utils/resp.go`）：HTTP 恒为 200；成功 `code: 0`；业务拒绝、参数非法（`INVALID_REQUEST`）与服务未配置（`CREDIT_UNAVAILABLE`）都是 `code: 1` 且 `data` 至少有 `reason` 与 `next_step`，工具按业务拒绝返回（`ok: false`、`reason`、`next_step`、中文 `message`，以及有的话 `checks`、`retry_at`、`notes`）；内部错误没有 `data`，工具报通用错误。后端的 `msg` 只记服务端日志，不回显。

| 接口 | 请求 | 用到的返回字段（`data`） |
|---|---|---|
| `check` | `agent_id` / `address` / `name` 之一 | `agent_id` 查询为单个记录；`address`、`name` 为 `{query, agents: [...]}`。记录：`agent_id`、`agent_uid`（可为 `null`）、`name`（可为 `null`）、`has_record`；有记录时再取 `line`（无额度为 `null`）`{amount, amount_usd, available_usd, backer, bonded, basis, opened_at, frozen}`、`repayment{loans_repaid, qualified, on_time, late, repaid_by_other, paid_to_other, volume_repaid_usd, fees_paid_usd, active_loans, principal_out_usd, next_due_at, past_due}`、`raise_progress{next_line_usd, qualified_needed, days_needed, blocked_by_late}`、`defaulted`、`default{at, amount, amount_usd, tx}`（单个对象）、`owner_defaulted`、`enrolled_at`、`evidence{pool, treasury, first_tx, last_tx}`。**丢弃** `score_onchain` |
| `loans` | `agent_id`、`status=active`、`page=1`、`page_size=100` | `total`、`items[].{loan_id, principal, fee, due_at, defaultable_at, qualifies_after, status}`。只用在借，`closed_at`、`timeliness`（`early` / `on_time` / `in_grace` / `after_grace`）、`qualified`、`payer_relation`、`to_relation`、`borrow_tx`、`close_tx` 不读 |
| `eligibility` | `agent_id` | `agent_id`（须等于请求）、`status`（`ready` / `need_bond`；`rejected` 走 `code: 1`）、`reason`（`NEED_BOND`）、`tier{basis, amount, amount_usd, bonded}`、`checks[{id, status}]`、`next_step`、`notes[]`、`consent`（完整 EIP-712：`types`、`primaryType`、`domain{name, version, chainId, verifyingContract}`、`message`，`message` 的数都是十进制字符串）、`bond_transactions`（`need_bond` 时 `[approve, deposit]`）。拒绝时另有 `retry_at`（`EPOCH_FULL`、`TRUST_FULL`） |
| `line` | `{agent_id, consent, consent_sig}`，`consent` 只发同意书的 `message`（`agentId`、`sponsorId`、`owner`、`maxPremiumBps`、`nonce`、`deadline`） | 成功：`agent_id`、`status: ready`、`checks`、`next_step`、`notes`、`invite{basis, amount, amount_usd, bonded, expiry}`、`transaction`。拒绝：同样结构带 `reason`；同一 owner 的 `INVITE_PENDING` 附 `invite` 与 `transaction`，`NEED_BOND` 附 `tier` 与 `bond_transactions`；其他拒绝即使带了交易也不透出 |
| `tx/borrow` | `agent_id`、`amount`（**最小单位**整数字符串）、`term_days`、`to` | `agent_id`、`principal`、`fee`、`due`、`term_days`、`term_seconds`、`due_at`、`defaultable_at`、`counts_toward_qualified`、`qualifies_after`、`recommended_min_term_days`、`meets_recommendation`、`transaction`。不用 `*_usd`（由最小单位自己换算）、`advice`、`sender` |
| `tx/repay` | `loan_id` | `loan_id`、`agent_id`、`due`、`due_at`、`defaultable_at`、`qualifies_after`、`past_due`、`in_grace`、`markable`、`transactions`（按发送顺序：`approve`、`repay`） |
| 待发交易 | — | `{chain_id: "56", to, data, value: "0", gas, description}`；建议 gas：`firstLine` 600000、`borrow` 1000000、`repay` 450000（额度冻结或已被标记时 800000）、`approve` 100000、押金 `deposit` 350000（BSC 主网分叉实测，含基础费）|

### 原因码

后端原因码表里的每个码都有对应的中文提示（`src/credit/reasons.ts`，测试比对整张表）：开额度检查（`AGENT_NOT_FOUND`、`IS_ROOT`、`AGENT_DEFAULTED`、`ALREADY_LINED`、`OWNER_DEFAULTED`、`OWNER_HAS_LINE`、`OWNER_LIFETIME_LIMIT`、`POOL_PAUSED`、`TREASURY_FULL`、`EPOCH_FULL`、`TRUST_FULL`、`BLOCKED`、`BAD_CONSENT`、`BAD_SIGNATURE`、`INVITE_PENDING`、`RATE_LIMITED`、`NEED_BOND`、`AGENT_ID_USED`、`INVITES_PAUSED`）、请求与服务（`INVALID_REQUEST`、`CREDIT_UNAVAILABLE`）、借款（`NO_LINE`、`OWNER_CHANGED`、`LINE_FROZEN`、`BOND_MISSING`、`LOAN_SIZE_OUT_OF_RANGE`、`TERM_OUT_OF_RANGE`、`INSUFFICIENT_CAPACITY`、`INSUFFICIENT_LIQUIDITY`）、还款（`LOAN_NOT_FOUND`、`LOAN_NOT_ACTIVE`）。`EPOCH_FULL`、`TRUST_FULL` 带上 `retry_at` 的时间；`INVITE_PENDING` 按是否附了交易给两种说法。未知原因码显示通用提示并带上原因码。

## 测试

`test/credit/`：fixture（`fixtures.ts`）由后端接口文档的示例改写，交易的 calldata 是真实 ABI 编码。每个工具都有成功用例和业务拒绝用例，另有 `need_bond`、带交易的 `INVITE_PENDING`、借款报价或 calldata 不一致被拒、还款两笔交易（及其各种不一致）、5 个工具请求的后端路径、`qualifies_after` 的三种情况、用词、可见字段、私钥拦截、交易校验与无签名库的检查。后端用替换后的 `fetch` 模拟，经内存传输走完整的 MCP 调用链。
