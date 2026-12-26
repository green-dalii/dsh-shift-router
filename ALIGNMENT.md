# dsh-shift-router × pi-shift-router 上游对齐审计

> **本文件是审计与理由记录**：上游 `pi-shift-router`（从 v1.6.0 审计到 v1.9.0 `98a6a88`）自本项目
> 派生点以来新增或修正的内容里，哪些必须对齐、哪些必须换成 DSH 等价物、哪些明确不对齐，以及每一轮
> 的证据与残余不确定性。**规范契约在 [`SPEC.md`](SPEC.md)，状态与历史在 [`ROADMAP.md`](ROADMAP.md)**
> —— 同一件事不在这里再写一遍。

## 修订记录

**R16（上游 v1.7.1–v1.9.0 同步，2026-11-15，本轮）** — 上游 v1.9.0 的编排修复与 DSH 的异步
子代理模型撞在同一个缺陷上：启动收据被计为完成。本轮改为阻塞式 `delegate` 工具（单轮不变）、
门槛兼读 Judge 裁决、预算默认 6 并迁移旧默认 3、补打包门禁。详见下方「R16」一节；未移植清单
在该节 R16.4。

**R3（安装验证轮：一次真实的 P0 热修，已交付）** — 维护者按推荐路径把本插件装进真实 `web`
profile 后 **DSH 无法启动**：

```
Error: dsh: plugin tree failed to load: failed to apply loader entry shift-router
  (dsh-shift-router): cannot get property "subagentModelSelection" without inject
```

上一轮声明「已安装并验证」是**不成立的**：那条结论只验证到组合层（`dsh plugin add` +
`--dump-config`），而 `--dump-config` **只组合配置、从不实例化插件**；真正的启动从未被验证，而
E2E 恰好把 `orchestration.mode` 钉成 `off`，绕过了出事的那条分支。根因、修复、新增闸门与合规
审计见「R3：安装验证轮（P0 热修）」一节。

**R2（维护者校正，已采纳）** — 「上游 TPS 指示器不要照搬：DSH 有原生 TPS 指示器」。
核实结论：DSH 的 `dsh-client-ui-chat` / `dsh-client-ui-trajectory` 原生渲染
`{tps} tok/s`，且口径为 `outputTokens / (decodeMs / 1000)`（**解码时间**），
比上游的「首 chunk → 消息结束」挂钟口径更准。因此：

- **A3 / A4 由「移植」改写为「删除本项目重复的 TPS 机制」**（`tokensPerSecond`、
  `recordSpeed`、speed window、`failover.speedWindowSize`、`assistant/chunk` 监听、
  相关 state 字段、`/router status` 的 tok/s 行）。判定层不该重复宿主的表现层能力，
  而且重复出来的那份更差。
- 由此 `failover.minStreamElapsedMs`（本轮一度按「配置必须可配置」铁律加的字段）取消。
- **新增决策**：移除 `orchestration.requireSmartModel`。`decisionTier` 现在如实报告
  「本轮实际跑哪一档」，编排因此在没有可解析 Smart 模型时本来就不会触发；保留该开关
  的唯一可达效果就是把 CTO 提示词注入到 Fast 层运行上——正是上游
  "CTO loop on the fast model" 那一类 bug。

**R2 顺带确认的两个事实**（影响迁移文档）：

- Schemastery 对未知键**透传不报错** ⇒ 从 schema 移除配置项对既有用户是静默安全的
  （遗留键变成惰性残留，而非加载失败）。
- DSH 的 `subagent` 工具**支持** per-call `provider`/`model`/`reasoning_effort`，但受
  宿主 `subagent-model-selection` 设置（默认关闭 + `allowedModels` 白名单）管控 ——
  这决定了 C4 的适配形态。

---

## 0. 前置结论

### 0.1 本项目的上游基线判定

按证据还原：本项目首个提交 `58b0cb6` 日期 **2026-08-14**；上游 `v1.0.0` tag 日期同为
**2026-08-14**（task-level orchestration 落地），`v0.10.0`（cache-aware）为 08-12；本项目代码里
已同时存在 cache-aware、置信度加权滑窗、cost telemetry、orchestration + 硬帽，对应上游
v0.9.0–v1.0.0。

**结论：本项目基线 ≈ 上游 v1.0.0（2026-08-14），未对齐区间 = 上游 v1.0.1 → v1.6.0。**
版本号策略与对齐目标以 [`ROADMAP.md`](ROADMAP.md#upstream-alignment) 为准（本项目走自己的发布线，
不追求与上游数字一致）。

### 0.2 DSH 开发技能（`dsh-plugin-dev-skill`）

本仓库的开发约定与该项目对齐，且每次载入该技能都执行其 §0.1 的版本检查流程（读本地 `VERSION`
→ 取远端 → 语义化比较）。技能自身的版本与更新属于该技能仓库的事务，不在本审计范围内。

---

## 1. 第一性原理：哪些能搬、哪些必须重设计

### 1.1 职责边界（决定一切的第一原则）

本插件是**决策层**：读判定 → 选档 → 选模型 → 切模型 → 兜底 → 记账。它不是**表现层**，也不是**传输层**。
因此：上游凡是「把决策结果渲染给人看」的部分（pi-tui 面板、footer 状态栏、`ctx.ui.*` 交互），
**只搬语义、不搬实现**——落到 DSH 的 GUI 卡片 + `ctx.commands` 输出上。

### 1.2 Harness 机制映射表的结算状态

Pi 机制 → DSH 等价物的逐项映射是**规范**，只有一处：**SPEC §1.1**。这里只保留映射的*状态*——
映射之后仍未闭合的项，其余一律「✅ 已适配」：

| 上游机制 | 映射到什么 | 状态 |
|---|---|---|
| 三层 JSON 配置 | settings namespace + patch overlay | ✅ 已换实现；**层级权威展示**仍未做（D2 → ROADMAP Planned） |
| `pi.modelRegistry` | `ctx.llm.listProviders/listModels` + `resolveModelInfo` | ⚠️ 部分使用：目录已是卡片与探针的来源，价格表尚未被它替代（D3） |
| `pi-subagents` 的 per-run `model` | `subagent` / `subagent_fork`；per-call `provider`/`model` 受宿主白名单管控 | ⚠️ 关键约束（C4），规范见 SPEC §7.4 |
| `console.log` / 终端输出 | `ctx.logger` + 路由通知（SPEC §13.1） | ✅ 已换；文件 sink 明确**不做**（D1） |
| `pack:check` / `check:isolated` | `dsh plugin add` + tarball 隔离安装验证 | ✅ 已造等价物（E4，见 R3/R4） |

### 1.3 本项目已经领先、**不要回退**的地方

1. `routing.mode` **真的接线了**（`index.ts:308-311` 早退门禁）；上游 `routing.mode` 已是 vestigial（只用于面板标题）。
2. 硬帽用 `tools/pre-execute` 原生 deny，比上游的 `tool_call` 手工 block 更符合 DSH 权限模型。
3. 用 `ctx.systemPrompt.section()` + `systemPrompt.variable()` 注入编排提示，比上游 `return {systemPrompt}` 拼接更结构化。
4. Settings namespace + GUI 卡片（上游只有 TUI wizard，没有可复用的设置面）。
5. Schemastery **加载期 range 校验**（上游 `validateConfig` 只 warn、从不阻断）。
6. `isRoutableAgent` 显式排除 subagent（`origin==='subagent'` / `delegationDepth>0`），避免路由递归；上游无此显式约束。

### 1.4 一条方法论

**对齐取「最终态」，不要逐版本重放。** 例：上游 v1.3.0 引入了 `EXPLICIT_ORCH_RE` 关键词硬闸，v1.4.2 又**完整删除**了它（因为它本身违反「LLM Judge 是唯一分类器」）。
逐版本重放会把已被上游自己否定的设计搬进来。下文每项都已按最终态给出。

---

## 2. 对齐工作清单（R1 首轮，已全部结算）

首轮按 P0–P4 分级列了 33 项（A1–A8 正确性、B1–B6 决策核心、C1–C7 编排深度、D1–D6 诊断与
UX、E1–E6 工程与发布）。**每一项都已结算**，结论分布在下面这些地方，这里只留索引：

| 级别 | 结算结果 | 落在哪里 |
|---|---|---|
| P0 正确性（A1–A8） | 全部落地；A3/A4 经 R2 改为「删除本插件重复的 TPS 机制」而非移植 | SPEC §3 / §5 / §8 / §9；「交付核对」表 |
| P1 决策核心（B1–B6） | 全部落地（EV 路由、档位预设、`decisionTier`、Judge 第 4 键 `orchestrate`） | SPEC §2 / §3 / §6；「交付核对」表 |
| P2 编排深度（C1–C7） | C1/C2/C3/C5/C7 落地；C4 以 (b) 起步、其后以 `/router allow-workers` 交付 (a)；C6 不对齐（上游亦未落地） | R4 各节；SPEC §7.3–§7.4 |
| P3 诊断与 UX（D1–D6） | D1「不落盘，用 `ctx.logger` + 路由通知」；D2/D4/D5 部分落地（卡片与命令面）；D3 的原则落地（卡片目录即单一来源），价格表替代仍未做 | SPEC §9 / §12 / §13；ROADMAP Planned |
| P4 工程与发布（E1–E6） | E1/E2/E4/E5/E6 闭环；E3（覆盖率门槛）仍在 Planned | R3 / R4 各节；ROADMAP Planned |

被取代的逐项工作表（当时的行号引用与第一性原理长论证）留在 git 历史中：要追溯某项的原始论证，
看那一轮提交的 diff，而不是在这里维护第二份。

## 交付核对（本轮 P0 + P1）

范围经维护者确认：**P0 + P1**；EV **替换**旧算法；C4 按「文档化 + 启动自检」执行。
核对方式：逐条回到代码与测试取证，而不是凭 commit message。

### P0 — 正确性

| 项 | 实现 | 测试证据 |
|---|---|---|
| A1 Judge 不可用 ⇒ HOLD | `router.ts` `isDecisive()` + `processRoute` hold 分支（推入 `hold:true` 条目） | `router.test.ts` "holds position when the Judge is unavailable"、"never lets two consecutive outages downgrade a smart session"、"holds on a verdict below minConfidence" |
| A2 failover 签名补全 | `failover.ts` `detectFailoverError()`：402/余额不足/用量上限/模型下线；402 走 4xx 起跳 | `failover.test.ts` "recognizes 402 / insufficient balance"、"recognizes usage-limit exhaustion without an HTTP status"、"recognizes unsupported / missing models"、"treats 402 as a 4xx cooldown start" |
| A5 展示同步实际模型 | `index.ts` session/event 写 `actualProvider/actualModel`；`commands.ts` status 显示 Running vs Intended + 漂移告警 | `commands-handler.test.ts` "shows the gear, the last decision and the running model"（接线本身仍无单测，见残余缺口） |
| A6 严格模型权威 | `processRoute` 先按 decisionTier 解析并 `applyModelSwitch` 记录档位 | `router.test.ts` "records the tier change even when both tiers resolve to the same model" |
| A7 显式档位请求 | `judge.ts` 提示词「certainty, not a hedge」+ ≥0.9；判定改读 `decisionTier` | `judge.test.ts` "makes an explicit instruction a certainty rather than a hedge"；`orchestrate.test.ts` "never orchestrates on a hold" |
| A8 编排泄漏清扫 | `index.ts` `agent/pre-step` 在**所有门禁之前**清扫 active 残留 | `orchestrate.test.ts` "reset clears a leaked run" |
| ~~A3 / A4 TPS~~ | **R2 修正：不移植**，并删除本项目重复的 TPS 机制 | 负向断言：`stats.test.ts` "reports no throughput field"；`commands-handler.test.ts` status 不含 `tok/s` |
| C7 连续失败升级 | `orchestrate.ts` `recordWorkerOutcome()` + `index.ts` tools/result | `orchestrate.test.ts` "counts only consecutive failures toward an escalation"、"is inert while orchestration is inactive" |

### P1 — 决策核心

| 项 | 实现 | 测试证据 |
|---|---|---|
| B1 EV 经济学 | `router.ts` `effectiveReworkPenalty` / `effectiveTheta` / `pSmartOf` / `fastStreak` / `analyzeDowngrade` | `router.test.ts` 全套（θ 推导、preset 权威、pSmart 映射、legacy 惰性、连击降级、窗口裁剪） |
| B3 cache-aware 除数 | `sameFamilyThetaFactor()` + `sameFamilyPenalty`；legacy 阈值 ⇒ 3.0 | `router.test.ts` "divides theta by the same-family penalty"、"maps a non-default legacy sameFamilyThreshold"、"makes the same verdict stickier on a shared provider" |
| B4 judge prompt 四键 | `judge.ts` `JUDGE_PROMPT` + `parseOrchestrateFromText` | `judge.test.ts` "documents all four output keys"、"carries the doc-aware and bulk-batch fast rules"、"contains no keyword/regex decision gate" |
| B5 `decisionTier` | `RouteDecision` 新字段，唯一消费信号 | `router.test.ts` 各 action 分支的 `decisionTier` 断言 + `recordLastDecision` |
| B6 `orchestrate` 信号 | `shouldOrchestrate` 第 4 参 + 提示词键 | `orchestrate.test.ts` "lets the Judge veto orchestration explicitly"；`judge.test.ts` "carries the orchestrate signal through a successful call" |
| B2 gear presets | `commands.ts` `/router eco\|default\|sport`，**持久化** | `commands-handler.test.ts` "persists the chosen gear instead of only mutating memory"、"reports R and theta"、"surfaces a persistence failure" |
| C4(b) worker 模型注入 | 自检（可选服务探测 + 响应式订阅 + 编排入口的免竞态复核）+ 提示词如实描述 + `/router status` 的 `Worker delegation:` 行 + SPEC §7.4 | `orchestrate.test.ts`（提示词、告警文本、状态行格式）；`plugin-load.test.ts`（真实 Cordis 上下文下的四条接线）；`commands-handler.test.ts`（状态行） |
| 移除 `requireSmartModel` | `types.ts` / `config.ts` 删除；老文档静默加载 | `config.test.ts` "no longer carries the removed orchestration knob"、"loads a pre-alignment config document without failing" |

### Gate 结果

| Gate | 结果 |
|---|---|
| `npx tsc --noEmit`（宿主） | ✅ |
| `npx tsc -p tsconfig.client.json --noEmit`（客户端） | ✅ |
| `npx vitest run` | ✅（R3 当时 216 项 / 12 文件；v0.6.0 为 336 / 18） |
| `npm run build`（tsc + tsc client + tsdown） | ✅ |
| `npm run test:e2e`（临时 DSH_HOME → 装 bundle → 跑一轮 → 设置往返） | ✅ `ROUTER-E2E: turn ran on fake/fake-smart`；probe `{ok:true}` |
| `npm pack` 内容与 `dist` 可加载性 | ✅ 57 files；`import('./dist/index.js')` 导出 `apply/Config/inject/name`，schema 解析出 EV 默认值 |

### 独立评审（mutation testing）

交付前由一个独立 Agent 做了对抗式评审，并在冻结副本上做 **变异测试**（改一行实现，看测试是否变红）来区分"真被钉住"与"碰巧通过"。结果：

- 抓住本轮引入/遗留的 **1 个 HIGH + 5 个 MEDIUM 缺陷**与 **2 个未被测试钉住的边界**（`pSmart >= θ`、idle 门禁的 `<=` 含边界），全部已修并补测（见 CHANGELOG「Fixed in review」）。
- 复跑该评审给出的变异：**11/11 被抓**。
- 评审明确确认"未发现"的部分同样有价值：`processRoute` 六个出口的 `decisionTier` 一致性、推送与降级顺序、窗口裁剪、`downgradeMemory=1`、编排五道门禁、prompt section 与 `tools/pre-execute` 拒绝条件完全一致、清扫早于所有门禁、旧配置文档不被拒绝、两个注册表路径一致、e2e 可复现。

### 残余缺口（如实记录，未在轮内解决）

1. **`src/index.ts` 的 DSH 接线仍无单测**（P4-E3 的一半）：编排清扫、实际模型同步、`agent/request-error` 冷却路径、`agent/request` 覆写路径。这是**既有**缺口，本轮未扩大；e2e 覆盖了其中一条端到端路径（裁判 → EV 升级 → 上线模型切换 → 设置往返），但不能替代单测。变异测试证实了这一点：把 `state.lastActivityAt = now` 整行删除，**测试全绿**——说明该修复只由代码保证。
   **R3 部分收口**：`tests/plugin-load.test.ts` 现在用**真实 Cordis 上下文**加载插件（`ctx.plugin()`，真实 `inject` 闸门），覆盖了启动自检的接线（服务缺失 / 先到 / 后到 / 已授权）以及 prompt section 的顺序与变量注册。它抓不住的仍是**事件回调内部**的逻辑（`agent/pre-step` 的清扫顺序、`agent/request-error` 分支），那部分仍只有 e2e 与纯函数单测。
2. ~~**SDK 漂移（E5）已由证据升级为 P2**~~ → **已在 P2 轮闭环**，见「R4：P2 轮」§R4.1。当初的证据（`LlmAdapter.prepareCall` 在 0.1.0-rc.6 不存在、`BlockAssembler`/`createUserMessage`/`settingsNamespace` 来自被钉住的旧版本）全部成立，且升级当刻就暴露了三处真实断裂。
3. **C4(a) GUI 代写 `subagent-model-selection` 白名单**未实现（需跨命名空间写权限的可行性调查），作为 P2 保留；本轮交付的是 (b)：文档化 + 自检 + 提示词如实描述 + `/router status` 行。R3 修正：**(b) 原本用 `ctx.logger.warn` 交付，而自带组合不挂载任何日志导出器，告警实际无人可见**（见 R3 一节），因此补了状态行；自检的"能看到"这一半是 R3 才补上的。
4. **P2 编排深度**（验收审计、收敛协议、每 worker 成本归因）与 **P3** 项（模型目录单一事实来源、配置层权威展示、GUI pricing 编辑器/目录热刷新、覆盖率门槛、打包隔离闸）按约定未在轮内实施，已在 ROADMAP 的 Planned 表登记。
5. **worker（子代理）用量不进遥测**：worker 没有路由器状态，其 usage 被跳过，因此编排花费对 `/router status` 不可见。SPEC §9 已如实收窄为"被路由的顶层 Agent 的消息"，并把 worker 归因留给 P2 的每 worker 成本工作——**宁可不记，也不记错**。
6. **`manualOverride` 的泄漏没有清扫**（与编排泄漏同源，但机制不同）：`/route-force` 在**轮次之间**设置覆盖，所以不能在 `agent/pre-step` 里无脑清除。影响被限制在一轮之内（下一个正常收尾的轮次会在 `agent/turn-stopping` 清掉），因此本轮**记录而不修**；若要做，正确形态是给覆盖打上"已生效轮次"标记并在跨轮时清除。
7. **`stats.ts` 的 confidence 高/中分界 `0.7` 仍是硬编码**：纯展示分桶，不影响任何决策；按 CONTRIBUTING「两个部署可能取值不同即须进 Config」的字面标准应当可配，但收益极低，本轮**接受现状**并记录在此。

---

## R3：安装验证轮（P0 热修）

### R3.1 现象

维护者按 README 的推荐路径把插件装进真实 `~/.dsh` 的 `web` profile，重启后 DSH 直接
退出（`dsh: plugin tree failed to load`），必须卸载插件才能启动：

```
failed to apply loader entry shift-router (dsh-shift-router):
cannot get property "subagentModelSelection" without inject
    at workerModelSelection (dist/index.js:631:32)
    at new apply (dist/index.js:659:57)
```

### R3.2 根因

上一轮 C4(b) 的自检代码这样读宿主服务：

```ts
const holder = ctx as unknown as { subagentModelSelection?: { current?: () => unknown } }
const service = holder.subagentModelSelection
```

`as unknown as` 只让 **TypeScript** 闭嘴；Cordis 的 context 是 Proxy，其 `get` trap
对**未在 `inject` 中声明**、且**当下没有 provider** 的属性一律抛
`cannot get property "X" without inject`。三个决定性事实：

1. **抛点在 `apply` 内部** ⇒ fiber FAILED ⇒ 整个 plugin tree 加载失败，DSH 起不来。
   —— 这不是"路由不工作"，是"宿主不可用"，插件缺陷里最严重的一档。
2. **触发条件正好是默认配置**：`orchestration.mode` 默认 `auto`、Fast 链非空 ⇒ 每个
   用户都命中。
3. **"服务缺失"包含"还没挂载"**：`subagent-model-selection-settings` 这一行只由
   `dsh-web-app` 组合挂载，且与插件行同属一个 include group、由 `Promise.allSettled`
   **并发加载**。本插件的 `apply` 先跑完时该服务尚不存在 ⇒ 抛错。所以它同时是
   **web 专属**与**启动顺序竞态**两个条件的叠加；headless 组合则因该行根本不存在而
   必然命中"缺失"分支。

### R3.3 为什么每一道既有闸门都漏了

| 闸门 | 为什么没抓到 |
|---|---|
| `tsc` | `as unknown as` 是显式类型逃逸，编译器无从判断；类型正确性与运行时合法性在这里本来就分叉 |
| `--dump-config`（上一轮"安装验证"用的就是这个） | **只组合配置层，从不实例化任何插件**，`apply` 根本不会执行 |
| `vitest` 单测 | 全部用**手写对象**当 ctx 调纯函数，没有 Proxy，没有 trap，永远不抛 |
| `npm run test:e2e` | 两个 overlay 都写了 `orchestration.mode: off`（当时是为了让断言只盯着模型切换），**恰好绕开出事的唯一分支**；而"旧配置升级路径"fixture 本意是复刻真实 profile，却在最关键的这一个键上背离了真实值 |
| 人工审查 / mutation testing | 变异的是纯函数与触发条件，未变异"服务访问方式"这一类 |

一句话：**没有任何一道闸门真正启动过一次 DSH**。这正是上一轮把"组合层验证"当成
"安装验证"的后果。

### R3.4 修复

1. **可选依赖必须探测**（skill §6/§12 的明确规范）：新增
   `readWorkerModelSelection(ctx)`，用 `ctx.get('subagentModelSelection')` 读取
   （无 provider 时返回 `undefined`，不抛）。同一文件里 `ctx.inject(['settings'], …)`
   早就是这么写的——本轮是**没有沿用项目自身既有范式**。
2. **响应式订阅**：自检挂在 `ctx.inject(['subagentModelSelection'], cb)` 上，服务
   何时挂载何时触发，被替换时重触发，随插件卸载而销毁；这同时消掉了竞态。
3. **免竞态的缺失判定**：`enterOrchestration()` 处再复核一次。此刻树早已稳定，"缺失"
   已是关于**部署**的事实，而不是挂载时序的假象。两条路径共用一个"只说一次"的闸。
4. **让结论真正可见**（见 R3.5）。
5. 顺带修正告警文案：`mount or enable`（headless 组合压根没挂载该设置面板，只说
   "enable" 是误导）。

### R3.5 附带发现：告警发到了没有人看得见的地方

Cordis 的 logger 只写内存环形缓冲（1000 条）并投递给已注册的 exporter，而**自带组合一个
exporter 都没注册**——所以上一轮「启动日志会显示 `[shift-router] loaded …`」的说法是错的，
`ux.routerLogVerbose` 的可见性也被高估。它推翻了 C4(b) 的交付形态：「启动自检告警」若无人可见，
等于没交付。因此同一事实补到用户真正会看的界面（`/router status` 的 `Worker delegation:` 行），
并把结论写成规范：**自带 profile 下「用户必须能读到」的信息只能走命令或路由通知，不能走日志**
（SPEC §13、§13.1）。

### R3.6 新增闸门（并验证闸门真的会拦）

| 闸门 | 内容 | 拦住了吗 |
|---|---|---|
| `tests/plugin-load.test.ts` (5+3 tests) | 用**真实 Cordis 上下文**经 `ctx.plugin()` 加载插件：服务缺失 / 先到 / **后到（竞态）** / 已授权；外加 prompt section 顺序与变量注册 | 把修复变异回原缺陷后：**3/5 失败**（`cannot get property … without inject`） |
| `e2e/orchestration-overlay.yml` | 用**默认** `orchestration.mode: auto`，并插入 `web` 组合那一行真实服务行 | 变异后该场景**失败** |
| `e2e/legacy-config-overlay.yml`（改造） | 恢复为真实 pre-alignment 配置：`orchestration.mode: auto`（原来被钉成 `off`，正是漏检原因） | 变异后该场景**失败** ⇒ 现在它是这个 boot bug 的**确定性**回归闸 |
| `e2e` 断言 | 断言输出不含 `without inject` / `failed to apply loader entry` | 同上 |

变异方法：把 R3.2 的原始直读代码加回 `apply`，重跑 → 单测 3 红、e2e 两场景红；还原后
全绿。**闸门本身被验证过会拦，而不是"看起来在跑"。**

### R3.7 合规审计（对照 `dsh-plugin-dev-skill` 0.5.0）

| 铁律 / 规范 | 结论 |
|---|---|
| 依赖必须声明（`inject`），可选依赖用 `ctx.get()` 探测 | ❌→✅ R3 修（唯一一处违规，即本次 P0） |
| 所有 `ctx.<name>` 读取必须合法 | ✅ 全量枚举 `src/**`（宿主 11 个属性名、客户端 5 个）逐一核对：`llm/tools/commands/agents/systemPrompt` 已声明，`settingsScope/slots/locale` 已声明，`settings` 经 `sctx`，`connection` 为可选探测，`logger/on/effect/inject` 为 Context 原生 |
| 资源必须走 `ctx.effect` 或经 `ctx` 注册 | ✅ settings 的 `watch` 作为 effect 注册（`watch` 返回 disposer，已核对类型）；judge 的 `setTimeout` 在 `try/finally` 内 `clearTimeout`，非长期资源；无手写 `removeListener/clearInterval` |
| waterfall 监听器必须 `next()` | ✅ 五个 waterfall 监听器逐条核对：观察/放行分支全部 `return next()`；`tools/pre-execute` 的 `deny`、`agent/request-error` 的 `retry` 属**有意短路** |
| 配置必须可配置（无硬编码） | ⚠→✅ 发现 `systemPrompt.section` 的 `order: 150` 是硬编码 ⇒ 新增 `ux.promptSectionOrder`（见 R3.8） |
| 回调纯函数 / 无 I-O | ✅ 本插件不注册工具；`/router` 命令不写文件；客户端无 `fetch/console/计时器` |
| 类型安全 | ✅ 无 `as any` / `@ts-ignore` / `eslint-disable`（修复前的 `as unknown as` 已删除） |
| 剩余可接受项（记录不修） | `stats.ts` 的 0.7 置信度分桶（纯展示，非部署可变参数）；`/router models` 的 `slice(0,12)`、judge reason 的 120 字符截断（均纯展示） |

### R3.8 顺带修掉的第二类隐患：平台常量不能猜

`order: 150` 看似无害，但把平台的 `getSectionOrder()` 当成"正确做法"会直接踩雷：

- `ctx.systemPrompt.getSectionOrder(name)` 对**不在平台 `SECTION_ORDERS` 表内**的名字
  返回 `undefined`；
- `section()` 对非有限 `order` 会 `throw new TypeError(...)` ⇒ fiber FAILED ⇒
  **同一种 boot abort**。

且 `SECTION_ORDERS` 是平台集中分配的（含 `DEPLOYMENT_PERSONA_PREFIX: 0`、
`PLAN_POLICY: 500`、`TOOL_*: 1000..2900`、`TOOLS_SDK: 5000` …），第三方段落没有槽位。
因此正确形态是**配置项**：`ux.promptSectionOrder`（默认 150，仍是"persona 前缀之后、
plan 策略之前"），并写进 SPEC §1.4 第 3 条作为规范。

### R3.9 与 P2 的关系，以及 R3 的闸门结果

R3 修的是上一轮**新引入的 P0 缺陷**（服务访问方式，1 处代码），不是"未完成的 SDK 迁移"——把
`@deepseek-ai/*` 从 `0.1.0-rc.6` 升到 `0.1.5-rc.2` 并不会修掉它，`inject` 语义两版一致。因此
SDK 基线补齐保持为**独立**的下一轮工作，并因 R3 的证据升级为 P2（已在 R4.1 完成：当时运行时是
cordis 4.0.2 + `@deepseek-ai/*` 0.1.5-rc.2，而项目 pin 仍是 4.0.1 + 0.1.0-rc.6）。

R3 收尾的闸门全绿：宿主与客户端 `tsc`、`vitest`（当时 228 项 / 13 文件）、`build`、e2e 三场景
+ 设置往返；变异自检同时让 3 个单测与 2 个 e2e 场景变红（还原后全绿）。

---

## R4：P2 轮（编排深度 + SDK 基线补齐）

R4 的目标是把「编排能跑」做成「编排可信」，并把上一轮登记的 SDK 双版本风险一次性消掉。
每一项都先在这里写清**语义、DSH 适配形态与验收标准**，再动代码。

### R4.1 SDK 基线补齐（E5 闭环）

| 项 | 结论 |
|---|---|
| 版本 | `@deepseek-ai/cordis` 4.0.1 → **4.0.2**；`dsh-{agent,commands,llm,session,settings,system-prompt,tools}` 0.1.0-rc.6 → **0.1.5-rc.2**；`schemastery` → **^3.18.2**；客户端 `dsh-client-*` → **^0.1.5-rc.2**；新增类型依赖 `dsh-tool-subagent` |
| 为什么必须做 | 插件**编译**用自己 node_modules 的类型，**运行**用 harness 的包。此前二者差数个 rc，属结构性风险 |
| 实测断裂 1 | `settingsNamespace()` 在 0.1.5 已删除（namespace 变成 branded string，由 `register()` 校验）⇒ 改为字面量。**e2e 的 settings-probe 之前一直在 import 旧构造函数**（它从本仓库自己的旧依赖副本解析），所以这条从未被 e2e 抓到——正是双版本风险的活样本 |
| 实测断裂 2 | `dsh-client-runtime` 在该基线**不存在**（profile 里那个条目是悬空符号链接，指向 npx 缓存）。客户端 `ClientContext` → cordis `Context`；`ctx.slots` 由 `dsh-client-ui-renderer/client` 声明；浏览器侧 `SettingsScope` 由 `dsh-client-ui-settings/client` 声明 |
| 实测断裂 3 | `dsh-tool-subagent` 未纳入类型依赖，导致上一轮只能用结构化 cast 读 host 服务（那正是 boot 事故的诱因）⇒ 现在纳入（type-only），SPEC §1.5 记录基线契约 |
| 验收 | `tsc` 宿主 + 客户端 ✅；228 单测 ✅；build ✅；e2e 三场景 + 设置往返 ✅（e2e 的 fixture 现在也走新依赖，故断裂 1 被真实覆盖） |

### R4.2 语义定义（先文档后代码）

| ID | 本项目语义（R4 交付） | 验收标准 |
|---|---|---|
| **C3** | 每 worker 成本账本：`tools/result` 的 subagent 结果带 usage 时，按 cost / outputTokens / 挂钟时间入账；账本上限 20 条（丢最旧）；每任务重置；`/router status` 显示 `orchestration $X (N workers)` | 纯函数单测（入账、上限、重置、聚合）+ 状态输出断言 |
| **C5** | `orchestration.maxSpendUsd`（默认 0 = 不限）接进 `capHit`；触顶时拒绝 `subagent` 并切换为收尾提示 | 单测：0 表示不限；spend ≥ 阈值时 capHit 为真；提示词与拒绝条件一致 |
| **C2** | 提示词新增**收敛协议**：每次重派必须带 `## Failure report`（什么失败 / 在哪 / 现在用什么验收测试复测）；禁止重发同一份报告，第二次即接管；`escalationThreshold` 是提示词与硬帽共用的阈值 | 提示词断言（三要素、接管条件、与硬帽阈值一致） |
| **C1** | **不阻断**的验收审计：确定性检查（worker 是否都回话、有无 CTO 总结、是否触帽）总是跑；LLM 复核仅在**确实委派过**（spawned ≥ 1）且 fast 档有健康端点时跑；结果落 `lastAudit`，在 `/router status` 与卡片可见；审计永不影响轮次结论 | 纯函数单测（提取、判定、解析、冷却过滤）+ 接线单测 + 状态行断言 |
| **C4(a)** | 提供「把 Fast 链写入宿主 `subagent-model-selection` 白名单」的动作，写入目标 namespace 而非本插件 namespace。**交付形态修正**：做成 `/router allow-workers` 命令而非卡片按钮——可行性已核实（settings provider 的 `get`/`update` 是 namespace 无关的，跨插件写入已被 e2e 的 settings-probe 实证），但命令是**每个 profile 都可用**（headless 也能用）且**可单测**的界面；卡片本轮只负责编辑 Fast 链（授权的输入），运行期委派状态仍以 `/router status` 的 `Worker delegation:` 行为准——卡片是设置表单，展示运行期状态需要插件并不具备的浏览器↔宿主通道 | 见下「交付」 |
| **C4(a)** | `/router allow-workers [on\|off]`：宿主侧经 settings provider（namespace 无关的 `get`/`update`）把 Fast 链写入 `subagent-model-selection`（`{enabled, allowedModels}`），去重；`off` 只撤销授权、保留路由；不可写时给出**具体原因**（该 profile 未挂载该 namespace / settings 服务缺失 / Fast 链为空） | `commands-handler.test.ts` 四条（写入并回报内容、`on` 形式、`off` 撤销、失败原因）；`commands.test.ts` 两条**把字面量钉在拥有包导出的常量与 schema 上**（重命名/改 schema 会红） |
| **C6** | 不对齐，仅记录「上游亦未落地」 | ROADMAP 标注 |

### R4.3 交付核对

| ID | 交付 | 证据 |
|---|---|---|
| **C3** | `OrchestrationState` 增 `spawned`/`done`/`spend`/`workerSpends`；`recordWorkerSpend` 按 **child session** 归并（一个 worker 一行）；`session/event` 在 `header.origin === 'subagent'` 分支用 `header.parentSession` 精确定位父任务并按其**实际运行的模型**计价；`/router status` 增 `Orchestration spend: $X · N/M workers reported` | `orchestrate.test.ts`（归并、上限丢最旧、`spend` 与账本解耦、elapsed 保留、格式化）；`commands-handler.test.ts`（状态行）；`config.test.ts`（默认 20） |
| **C5** | `orchestration.maxSpendUsd`（默认 0=关闭）接入 `capHit`；新增 `capReason()` 作为"哪个帽触发"的唯一权威，deny 理由与提示词收尾通知共用 | `orchestrate.test.ts`（默认关闭、达阈值触发、多帽原因只列已触发者）；`config.test.ts`（负数报错） |
| **C1** | `src/audit.ts`：确定性半（worker 完整性 / CTO 总结 / 是否触帽）总跑；LLM 半仅在 `spawned ≥ 1` + 启用 + 有健康 fast 端点时跑，走 `ctx.llm.stream`（**不持有凭据**）、冷却过滤、失败即降级为 violation；`turn-stopping` 处同步完成确定性半、**分离**执行 LLM 半（不拖慢轮次）；证据捕获（goal / ctoSummary / workerResults）按 `promptCap` 有界；结果落 `state.lastAudit` 并由 `/router status` 的 `Last audit:` 行呈现。与上游的四处适配：转录→事件快照、endpoint+fetch→ctx.llm.stream、`.md` 文件→内联提示词、agent_end 等待→分离执行 | `audit.test.ts`（20 项：确定性判定、解析、提示词构造与截断、自执行/禁用/全冷却跳过、链式 failover、flag→violation、抛错→violation、不可解析→不臆断）；`commands-handler.test.ts`（状态行）；`config.test.ts`（默认值） |
| **C2** | `ORCHESTRATOR_PROMPT` 新增「Convergence protocol」：`## Failure report` 三要素（what failed / where / acceptance test now）、禁止重发同一报告（即接管信号）、接管阈值与硬帽同源；硬帽段补上预算帽说明 | `orchestrate.test.ts` 三条提示词断言（三要素、no-repeat + takeover、阈值随配置改变） |

### R4.4 Gate 结果与闸门自检（R4 收尾）

| Gate | 结果 |
|---|---|
| `npx tsc --noEmit`（宿主） | ✅ |
| `npx tsc -p tsconfig.client.json --noEmit`（客户端） | ✅ |
| `npx vitest run` | ✅ **275 tests / 14 files**（R4 新增 `audit.test.ts` 等，净增 47 项） |
| `npm run build`（tsc + tsc client + tsdown） | ✅ |
| `npm run test:e2e` | ✅ 三场景（新装 / pre-alignment / 默认 auto + web 服务行）+ 设置往返；**默认 auto 场景会走到新的 `turn-stopping` 审计路径**，故该路径也被真实执行 |
| 真实 `web` 组合启动（派生 profile + `--port 0`） | ✅ 进程正常进入服务状态，无 plugin tree 报错 |
| **闸门自检（变异测试）** | ✅ **7/7 被抓**：C3 账本不累加 / C3 spend 改为账本求和 / C5 预算不入 capHit / C2 删掉 failure-report 契约 / C1 自执行轮次进入 LLM 复核 / C1 忽略触帽原因 / C4(a) 撤销写成启用 |

R4 的新增接口（`OrchestrationState` 的 `spawned/done/spend/workerSpends/goal/ctoSummary/workerResults`、`RouterState.lastAudit`、`orchestration.{maxSpendUsd,workerLedgerCap,audit.*}`）全部有默认值且有单测；`config.test.ts` 与 CLI/GUI 双注册表一致性测试继续覆盖新叶子。

**未在本轮交付（如实记录）**：编排状态在**卡片**上的运行期展示（`Worker delegation` / `Last audit` 只出现在 `/router status`）。原因：卡片是设置表单，展示运行期状态需要一条插件并不具备的浏览器↔宿主通道；R3 的结论也表明命令才是自带 profile 下始终可达的界面。若将来要做，正确形态是给插件加一个 remote/API 面（而不是把状态塞进设置快照）。

---

## R5：安装前再验证（「还会不会再破坏 DSH 启动」）

维护者在安装前提出的问题：**能否确认按推荐方式安装后不会再破坏 DSH 启动。**
答案只能靠穷举「插件能怎样破坏启动」并逐条给出证据，而不是重跑同一批 gate。

### R5.1 启动失败的全部途径（逐条核对）

| 途径 | 核对方式 | 结论 |
|---|---|---|
| `apply()` 抛错 → fiber FAILED → plugin tree 加载失败 | 枚举 `apply` 内所有可能抛的调用：`ctx.systemPrompt.section`（非有限 order 会抛）、`ctx.commands.register`、两个 `ctx.inject`、以及**未声明服务读取** | 前两者分别由 `ux.promptSectionOrder`（默认 150，配置化）与类型检查保证；未声明读取由 `plugin-load.test.ts` 在真实 Cordis 上下文里钉住（变异 3 红） |
| **导入期**抛错（模块加载失败，比 fiber FAILED 更早） | `grep` 全部 `src/**` 的导入期副作用（顶层 `throw` / `readFileSync` / `process.*` / 定时器） | 无（audit.ts 的提示词是纯字符串常量；orchestrate.ts 的提示词同理） |
| 运行时 **值导入** 在目标 profile 解析不到 | 从**构建产物**反查：`dist/*.js` 的外部 specifier 只有 `@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery` —— 二者现在都是 `peerDependencies`（R10 起；宿主负责唯一实例） | 新增 `packaged-install.test.ts` 把这条钉死（把 `dsh-llm` 移出向消费者声明的字段 → 测试红） |
| 浏览器半边解析不到模块 | 从 `dist/client.js` 反查 `require()`：`@deepseek-ai/dsh-client-store`、`react`、`react/jsx-runtime`；对照前端 boot 的 `staticModules`（seed 表：react / react-dom / cordis / **dsh-client-store** / dsh-client-ui-slots / -primitives / -dockkit） | 三者都是 **平台 seed word**，由 shell 恒定提供；另加 gate 断言「requires ⊆ seed ∪ dsh.client 声明」 |
| 客户端 roster（`dsh.client.inject`）指向不存在的包 | 读 `dsh-client-modules` 的装载实现：未知 id **静默跳过**（`if (dependency !== void 0)`），不会抛 | **不是启动杀手**，但确实是错的：该字段仍写着基线已删除的 `@deepseek-ai/dsh-client-runtime`；已改为 `@deepseek-ai/dsh-client-ui-renderer`（`ctx.slots` 的声明方，卡片真正依赖它），并删掉无 `dsh.client` 声明的 `dsh-client-ui-slots`；gate 会拦「重新写回被删包名」。**（R7 起 roster 为 5 个 id：`dsh-client-connection`、`dsh-client-locale`、`dsh-client-ui-renderer`、`dsh-client-ui-settings`、`dsh-api-remotes` —— 见 SPEC §1.5）** |
| 配置差异导致只在该配置下抛错（R3 的教训） | `plugin-load.test.ts` 新增 5 组真实加载：空 config 行、`enabled:false`、`routing.mode: manual`、`off`、`orchestration.mode: off`、空 Fast 链、完整 costs/audit 配置 | 全部加载成功 |
| 打包产物缺文件 / 依赖缺失 | 新增 `npm pack` → 装进第二个 scratch profile（`web`）→ **真实启动** 的 e2e 场景；tarball 安装**不含 devDependencies** | ✅ 进入 serving 状态，无 plugin tree 报错 |

### R5.2 新增闸门与自检

| Gate | 内容 | 变异自检 |
|---|---|---|
| `tests/packaged-install.test.ts` | 宿主产物外部导入 ⊆ `dependencies` ∪ `peerDependencies`；浏览器 `require` ⊆ seed ∪ `dsh.client`；roster 不得再写回已删除包；`files` 完整性；双面 exports + bundle patch | 把 `dsh-llm` 移出向消费者声明的字段 → **红**；roster 写回 `dsh-client-runtime` → **红**；给 `dist/client.js` 注入未声明 `require` → **红** |
| `tests/plugin-load.test.ts`（13 项，+5） | 上述 5 组配置的真实加载 | 把未声明服务读取放回 `apply` → **红**；把 section order 改成非有限值 → **红** |
| `e2e` 第 7 步 | packed 安装 + 真实启动 | 见上（同一机制） |

### R5.3 结论与残余不确定性

**已确认**：两条真正导致过启动失败的机制——「未声明服务读取」与「非有限 prompt section order」——现在各自被**真实上下文加载测试**钉住；此外新增了导入期副作用、依赖/产物解析、打包安装三类闸门。**打包安装（最强形态）已实机启动成功。**

**仍无法承诺的部分（如实说明）**：
- 闸门覆盖的是「本插件自身」的启动失败面。若 harness 未来再次 **移除/重命名** 我们使用的 API（例如下一次 SDK 基线跃迁），仍可能出现运行时断裂——这正是 SPEC §1.5 要求「harness 移动则基线必须跟随」的原因，也是 e2e 用真实 harness 跑一遍的价值所在。
- 卡片在**浏览器**里的渲染只有类型检查 + 单测覆盖（无 CI 浏览器闸门）；`dsh.client` 契约已按 seed 表核对，但真机渲染仍建议人工看一眼（CONTRIBUTING 的手工 e2e 步骤）。
- `orchestration.audit` 默认开启 ⇒ 编排轮次会多一次小的 Fast 档审计调用（分离执行，不阻塞）；不想要可置 `false`。

---

## R6：安装后实测——GUI 配置卡片不可见（热修）

R5 证明了「启动不会再坏」。维护者随后按推荐方式安装并重启：**DSH 正常加载、插件正常挂载**，
但 **Settings → Plugins → Plugin configuration 里没有本插件的卡片**——插件可用，却少了唯一的图形配置面。

### R6.1 定位

| 检查 | 结果 |
|---|---|
| 插件宿主半边是否加载 | ✅ `/router config`、`/router status` 可用（R5 已证） |
| 浏览器半边是否被 offer 给前端 | ✅ `dsh-client-modules` 从 loader 行解析包清单 → `exports["./client"]` → `dist/client.js`；`dsh.client.platform: "web"` 成立 |
| settings namespace 是否被「服务」给浏览器 | ✅ 0.1.5-rc.2 **已无** `dsh-host-apiproxy` 的 `WEB_SETTINGS_NAMESPACES` 白名单；`settings.describe()` 返回全部已注册命名空间（`scripts/expose-gui-settings.mjs` 在此基线上正确地成为 no-op） |
| 卡片是否注册进了 `settings.plugin.item` | ❌ **没有**（R6.2） |

### R6.2 根因：keyed 槽用 `id` 注册，且契约被本地重抄成 list

`settings.plugin.item` 是 **`keyed`** 槽（声明方 `dsh-client-ui-settings-plugins` 在注册自己的
*Plugin configuration* tab 时声明 `children: { 'settings.plugin.item': { kind: 'keyed', scope: 'root' } }`）。
keyed 槽唯一的寻址字段是 `key`，而注册写的是 `id`：

```ts
ctx.slots.register({ name: 'settings.plugin.item', id: NS, order: 30, … })   // ❌
```

两层后果各自都足以让卡片消失：`SlotCore.register()` 的第一条 keyed 校验直接抛
`keyed slot "settings.plugin.item" requires options.key`；而 tab 的投影规则
（`entry.options.key !== undefined && served.has(entry.options.key)`）也不会认任何没有 `key` 的条目。
抛错发生得**很晚**——插件启动时 `slots.inject(...)` 只是订阅声明，回调要等用户打开
*Plugin configuration*、tab 声明该槽时才执行，于是它被 `slots.inject` 的 `changed()` 捕获后
`queueMicrotask` 重抛：**注册从未成功，只在浏览器控制台留下一条无人看见的未捕获错误**。

**类型检查为什么没拦住**：本项目自己 `declare module` 把该槽抄成了 `kind: 'list'`，
于是 TypeScript 认为它要的是 `id`，闸门反而认证了错误写法。与 §R3 同源——**契约的单一事实来源在声明方**。

### R6.3 修复

| 项 | 修复 |
|---|---|
| 槽寻址 | 改为 `key: NS`（= 宿主注册的 settings namespace）；删掉 keyed 槽没有语义的 `id` / `order` |
| 契约来源 | 删除本地 `SlotMap` 重复声明，改为 **type-only** 引用声明方 `@deepseek-ai/dsh-client-ui-settings-plugins/client`（新增 devDependency，仅类型，不进运行时/产物/`files`）；`LocaleNamespaceMap` 仍由本包声明——那本来就是本包的字典命名空间 |

规范落点：SPEC §1.5（契约依赖纪律）、§12.1（keyed 槽与 namespace 字面量）、§14（闸门）。

### R6.4 新增闸门与变异自检

| Gate | 内容 | 变异自检 |
|---|---|---|
| `tests/client-card-slot.test.ts` | 用**真实 `SlotCore`** 声明 keyed 子槽（镜像宿主 tab 的 `children`），跑真实 `apply()`，断言条目落在 `shift-router` cell；覆盖两种加载顺序（槽先声明 / 面板后挂载——后者是真实顺序） | `key`→`id` → **红**（真实抛 `requires options.key`） |
| `npm run typecheck` | 契约来自声明方后，`id` 成为编译错误 | `key`→`id` → **红** |
| e2e（packed 安装） | 从运行中的服务器把 **boot payload** 读回来，断言浏览器半边确实被 offer 给 client module loader（`dsh.client.platform` 写错时它会被**静默跳过**，卡片永不加载），且部署确实 ship 了声明该槽的 `dsh-client-ui-settings-plugins` | `platform: "headless"` → **红**（payload 里没有该 id） |

### R6.5 残余不确定性

- 本轮修的是「注册从未发生」。卡片在浏览器里的**最终渲染**仍只有类型检查、单测与人工浏览器步骤
  （CONTRIBUTING「Browser check (the card)」）覆盖：渲染期崩溃是下一层，需要真机打开面板才能确认。
- `key` 与宿主 namespace 的**一致性**由两处字面量共同钉住（客户端 `NS` 与 `ROUTER_SETTINGS_NAMESPACE`，
  由 `tests/client-card-slot.test.ts` 断言相等），但这仍是断言而非类型——浏览器半边无法从宿主半边导入字面量，
  要做成机械约束需要一条插件并不具备的浏览器↔宿主通道（与 §R4 的卡片运行期展示同一约束）。

---

## R7：设置面板审计——模型目录与交互

卡片可见之后，维护者实测的结论是「**设置面板里模型得手输**，而 `/model` 明明能列出可用模型」。
审计同时覆盖「为什么手输」和面板其余交互。

### R7.1 根因：读了一个不存在的 remote

卡片把模型目录读作 `ctx.get('connection')?.api.llm.models()`。0.1.5-rc.2 的事实：

| 断言 | 事实 | 证据 |
|---|---|---|
| `ctx.connection` 上有 `.api` | ❌ `ConnectionHandle` 只有 `isLoopback` / `generation` / `state` / `rpc` / `reconnect` / … | `dsh-client-connection/lib/types/client/index.d.ts` |
| 有 `llm.models` 这个 remote | ❌ 不存在；`/model` 选择器读的是 `ctx.remote.session.modelCatalog()` | `dsh-client-ui-model-selection/lib/client.js`、`dsh-api-session-controller` 的 `buildModelCatalog()` |

于是 `connection?.api` 恒为 `undefined`：卡片从不发起加载，目录永久停在 `loading`，
所有模型控件退化成手输文本框。这与 §R6 是同一类错误的第二次出现——**凭记忆猜平台 API**，
而它的失败模式是「静默降级」，没有任何闸门会红。

### R7.2 审计发现（按影响排序）

| 发现 | 为什么算问题 | 处置 |
|---|---|---|
| 模型只能手输（R7.1） | 配置的核心输入靠记忆，provider/model 都易拼错 | **修**：接 `remote.session.modelCatalog()`，按 provider 分组下拉 |
| provider 列不出模型时控件静默变空/变手输 | 用户分不清「没有模型」与「列不出来」 | **修**：`failures` 逐行给出原因 |
| 目录只在挂载时读一次 | 在 Models 页新增 provider 后卡片不刷新 | **修**：`llm/adapters-updated` / `settings/document-updated` / `credentials/reference-updated` / `connection/reset` 触发重读（与官方选择器同一组触发器） |
| 行序即优先级，但只能删了重加 | 调整 failover 顺序代价高 | **修**：↑ / ↓ 重排 |
| 数值字段是自由文本 | 越界值只能等保存时报错 | **修**：`type=number` + schema 的 `min`/`max`/`step`，用 parity 测试钉住 |
| `legacy` / `optional` 语义只有 CLI 看得到 | 卡片把「已接受但被忽略」的字段当活配置展示 | **修**：行内标注 |
| 启动日志里的告警（空链、两档同模型）在标准 profile 不可见 | SPEC §13：stock profile 没有 log sink | **修**：同判据改为卡片内联 |
| 折叠时头部不表达任何信息 | 要展开才知道配成什么样 | **修**：头部摘要（模式 + 两档模型数） |
| 0–1 概率仍用数字框；长表单无过滤；卡片不显示运行期状态 | 可用，非必要；运行期状态需要卡片不具备的通道 | **缓**：记入 SPEC §12.3 末段 |

### R7.3 交付与闸门

| Gate | 内容 | 变异自检 |
|---|---|---|
| `tests/model-catalog.test.ts` | 真实响应信封的映射：分组、provider 级失败、`ok:false`、传输层抛错；不再用手写的成功对象 | 忽略 `failures` / 不看 `ok` → **红** |
| `tests/client-form.test.ts`（新增 parity） | 卡片声明的 `min`/`max`/`step` 与 `src/config.ts` 的 schema 边界逐字段一致 | 改一个上界 → **红** |
| `tests/client-ux.test.ts` | 纯函数：θ 提示、头部摘要、链告警（空链/重复/两档同模型/legacy 生效） | 关掉任一判据 → **红** |
| `tests/client-card-slot.test.ts` | 新增：`remote` 缺席时卡片仍注册成功，且状态明确说出「目录不可用」（降级而不是消失） | 去掉显式的不可用状态 → **红** |
| e2e（settings-probe） | 让 fixture 的假适配器实现 `listModels()`，并读回 **Host 侧目录**（`buildModelCatalog`，`/model` 选择器自身的构建器），断言部署确实 advertise 了配置的路由 | 目录为空/名字与数据源不符 → **红** |

规范落点：SPEC §12.2（模型来源）、§12.3（交互规则）、§14（闸门）。

### R7.4 残余不确定性

- 目录内容仍在**浏览器**里渲染：本轮可验证的边界是「纯映射 + 契约形状 + e2e 的 Host 侧目录」，
  下拉框本身的观感只有那次浏览器检查（CONTRIBUTING「Browser check (the card)」）能看到。
- `min`/`max`/`step` 是**镜像**而非共享：客户端 bundle 不能引入 `@deepseek-ai/schemastery`
  （它不是平台 seed word），所以边界靠 parity 测试在两处定义之间对齐，而不是靠同一个常量。

---

## R8：设置面板第二轮——布局缺陷与信息架构

R7 之后维护者在真机上提出的两点：**模型行里的元素位置重叠**，以及**整页内容繁杂**（模型配置尚直观，
其余混在一起看不下去），要求把高级项收进一个默认折叠的分组，并把所有描述文字从用户视角重写。

### R8.1 布局缺陷：先量出来，再修

用真实浏览器（Chromium + `e2e/browser-check.mjs`）打开卡片的
「插件配置」页、展开卡片、给 Fast 链加两行，然后对卡片内**最内层可见元素**做两两包围盒相交检测：

```
boxes: 156 | overlaps: 21
  span("主选")      ∩ select("Provider…") = 10×16px
  span("备选 1")    ∩ select("Provider…") = 18×16px
  input("")         ∩ span("ms")          = 17×15px
  input("")         ∩ span("tokens")      = 38×15px
  … 其余 17 条同类（每个带单位的数字输入都命中）
```

三处根因，都是「用固定尺寸容纳可变内容」或「用覆盖代替布局」：

| 缺陷 | 根因 | 修法 |
|---|---|---|
| 行角色徽标压住 provider 下拉 | 行网格第一列写死 `20px`，而 R7 把原本一位数字换成了 `主选` / `备选 1` 文本 | 该列改为按内容定宽，整行从 grid 改成 flex：徽标 `flex:none`、两个控件 `flex:1 1 0; min-width:0`、操作为 `flex:none` |
| 单位文字（`ms`/`tokens`/…）压住数字输入 | 单位被绝对定位在输入框内部（`right:12` + `paddingRight:54`），R7 把输入改成 `type=number` 后，浏览器在右端画出的步进箭头正好落在单位文字上 | 单位移出输入框，作为普通 flex 兄弟节点（`gap:6`）；删掉 `position:absolute` 与 `paddingRight` 补丁 |
| 描述文字被截断（新增的溢出探针发现） | `.sr-hint` 上有 `-webkit-line-clamp:2; overflow:hidden`——早期短文案下的紧凑处理；R8 的文案变长后，最长的那几条直接被切掉 | 去掉 clamp：hint 是用户唯一能读到「这项设置做什么」的地方，不能截断 |

**这才是这类缺陷的正确闸门**：布局问题无法用单测表示，但**量得出来**。新增的
`e2e/browser-check.mjs` 用两个**互相独立**的探针把它变成可重复执行的检查（见 R8.4）：

- **包围盒相交**——看「盒子动了」：覆盖在原生控件上的东西（内部单位、绝对定位元素）会命中；
- **内容溢出**（`scrollWidth/​scrollHeight` vs `clientWidth/​clientHeight`）——看「墨迹溢出盒子」：
  固定轨道里的 `nowrap` 文本只会让文字溢出，盒子本身原地不动，相交检测**看不见**。

两个探针缺一不可：本轮的两个缺陷恰好一个属于前者、一个属于后者。

### R8.2 信息架构：默认视图只放「会改变路由行为的决定」

第一性原理：用户打开这张卡片只为了三件事——**用不用路由**、**两档各用什么模型**、
**路由有多激进**。其余 21 项都是「调内部参数」，它们平铺在同一页里，让前三个问题淹没在噪声中。

| 视图 | 内容 |
|---|---|
| 默认展开（9 项 + 2 条链） | 启用路由；Fast/Smart 模型链；路由模式；经济档位（预设）与返工代价 R；编排模式、最多委派轮数、任务预算、验收审计 |
| **高级**（默认折叠，21 项） | 裁判超时/输出上限/输入上限；降级记忆；决策窗口 3 项；缓存感知 4 项；升级阈值；worker 台账上限；审计超时/输入上限；失败退避 3 项；遥测容量；日志详细度；提示词顺序 |

- 分组沿用现有语义：高级区内部按 **裁判 / 经济 / 窗口 / 缓存 / 编排 / 失败退避 / 遥测 / UX** 分子标题，
  不新造术语。
- 「默认可见集合」由测试**逐个列出并钉死**（`tests/client-form.test.ts`）：以后想往默认视图加一项，
  必须显式改测试，不能顺手塞进去——这是防止「再次变乱」的机制，而不是一次性的整理。

### R8.3 文案：从用户视角重写

原来的 hint 是**实现视角**的：「θ = 1/R」「缓存除数」「worker 台账」「环形缓冲」「提示词段的排序位置」。
现在按三条规矩重写（SPEC §12.3）：

1. 先说**对你的请求做了什么**，再说**什么时候需要改**；
2. 内部词汇只在控件本身显示该词时才可用（θ 由经济档位下的派生提示行给具体数值，hint 里不再推导）；
3. 能用「默认值就够了」表达的，就明说，减少不必要的改动。

例：`h.promptSectionOrder` 从
「编排器系统提示词段落的排序位置。DSH 集中分配提示词顺序，未给第三方段落预留槽位，因此在此设置：150 表示位于 persona 前缀（0）之后、plan 策略（500）之前。」
改为「编排器指令在系统提示词中的位置。默认值 150 位于人设之后、计划策略之前，通常不必改动；只有当另一个插件也要占用这个位置时才需要调整。」

### R8.4 交付与闸门

| Gate | 内容 | 变异自检 |
|---|---|---|
| `e2e/browser-check.mjs`（可选、需浏览器，16 项断言） | 真机打开卡片的插件配置页：卡片存在且可展开；加两行模型后**包围盒两两相交数为 0**且**无文字溢出自身盒子**；每行控件共中线、控件宽度可用、hint 与 label 同列、每个可见字段都有描述、默认视图字段数 ≤ 12；provider 下拉里至少有 1 个部署提供的选项（目录真的加载了）；高级区默认折叠（`aria-expanded=false`）、展开后多出 ≥ 10 个字段且对齐依旧 | ①把行轨道改回固定 `20px` → **溢出探针红**（`主选 spills 10×0px`）；②把单位放回输入框内部 → **相交探针红**（`input ∩ span("rounds") = 39×15px`）；③恢复 `.sr-hint` 的 2 行 clamp → **溢出探针红** |
| `tests/client-form.test.ts` | 默认可见字段**逐个列出**并与实现比对；高级字段恰好是其余部分 | 把任一高级字段的 `advanced` 去掉 → **红** |
| `tests/client-ux.test.ts` | 高级字段的分组标题取自现有 `group`/`s.*` 键（不存在新造术语） | 给高级字段一个不存在的标题键 → **红** |

`e2e/browser-check.mjs` 不进 `npm test` / `npm run test:e2e`：它需要 `playwright-core` 与一个浏览器，
只应在改动卡片时手动执行（CONTRIBUTING 的手工浏览器步骤已被它取代）。

### R8.5 残余不确定性

- 相交检测覆盖的是**矩形重叠**，不是视觉美观：间距过小、对比度不足这类问题它测不出来，仍需人眼。
- 默认视图的内容划分是**产品判断**，不是可推导的结论；它是被测试钉住的**当前决定**，
  将来要改就改测试与 SPEC，而不是靠实现漂移。

## R9：运行时可观测性——「插件启用了，但我看不出它在跑」

维护者连续提出三个问题：① 看不到任何运行迹象（没有状态栏、没有工具栏、没有 judge、没有切换提示）；
② 会话里那句 `[model changed: …]` 是不是插件打印的；③ 如果是，文案要改好，否则用户不知道这是插件的信息。

### R9.1 先纠正前提：那行不是我们发的

| 问题 | 答案 | 证据 |
|---|---|---|
| `[model changed: …]` 是 shift-router 输出的吗 | **不是** | 生产者在 `@deepseek-ai/dsh-agent`：`lib/types/model-selection.js` 的 `modelSwitchNotice()` 构造 `createUserMessage({ source: { kind:'plugin', plugin:'model-selection', form:'notice', summary } })`，由该模块的 `agent/pre-step` 监听器在**会话选中模型**与上一次请求 `config` 不同时追加。shift-router 的 `src/`/`tests/`/`e2e/` 里 `model changed` 出现 **0** 次 |

所以维护者看到的每一次该提示，都是**会话级模型切换**（`/model`、模型选择器、`agent-default-model` 变化），
与逐请求的档位路由无关。这也解释了一个反直觉现象：**harness 会为「会话模型变了」插话，却不会为
「这个请求被路由到别的模型」插话**——而后者才是 shift-router 的工作。

### R9.2 「看不见」的三个独立原因

1. **机制上不留痕**：shift-router 从不改会话模型，只在 `agent/request` waterfall 里逐请求覆盖上线模型
   （SPEC §1.1）。UI 里没有任何一处会因此变化。
2. **运行面只有两个**：`/router …`、`/route-force` 命令（SPEC §11）与设置卡片（SPEC §12）。
3. **`ux.routerLogVerbose: true` 是空承诺**：它写 `ctx.logger`，而随发行版的 profile 不注册任何 exporter
   （SPEC §13 早已写明）。维护者把它打开、期待「每轮都能看到」，实际写进了没人读的 1000 条环形缓冲。
   这不是配置错误，是**缺口**：verbose 在语义上承诺了逐轮可见性，却没有任何可见通道。

### R9.3 可用面的普查（决定做什么、不做什么）

查遍 harness 的 `SlotMap`：**不存在 statusbar / toolbar 槽位**。可用的会话级面只有
`conversation.session.header.actions|utilities`（标题旁 list 槽）、`conversation.chat.node`（按节点 keyed）、
`rightbar.session` / `sidebar.right.pane.tab`（需要 dockkit tab 类型）、`settings.*`。

选**会话内 notice**（而不是硬造一个状态栏）的理由：

- 它是 harness 自己**已经证明可用**的通道（model-selection 就在用），第三方插件可以写；
- 语义最贴：路由切换是「刚刚发生的一件事」，而 notice 的定义正是 *one-off account of something that
  just happened*；
- 造一个常驻状态面需要替换 `main`/`sidebar`（会连带替换掉它声明的座位）或新增 rightbar tab 类型，
  成本与收益不成比例。

**明确不做**：修改上游那句 `[model changed: …]`。它在 `node_modules/@deepseek-ai/dsh-agent` 里，改它等于
patch 上游、升级即丢；而且 `plugin` 字段（`model-selection`）**在 UI 里从不被渲染**——`NoticeBody`
只画 content，折叠行只读 `summary`（`dsh-client-ui-chat/lib/client.js`）。正确的结论不是「去改上游文案」，
而是「**我们自己的通知必须自带署名**」，这条已写成 SPEC §13.1 的规范。

### R9.4 交付与闸门

| Gate | 内容 | 变异自检 |
|---|---|---|
| `tests/route-notice.test.ts` | 纯函数：档位或模型变化且解析到了模型 → 必发；provider 相同用短名、不同用 `provider/model`；`[shift-router]` 前缀；`summary` 受 120 字符约束；judge 无 `reason`/`confidence` 时不出现空字段；held、initial 的措辞 | 去掉前缀 → 红；去掉 provider 比较 → 红 |
| `tests/plugin-load.test.ts` | `agent/pre-step` 监听器返回的决定带上了 notice 消息（真上下文加载，消息形状按 harness 的 `UserMessage` 校验） | 不追加消息 → 红 |
| `npm run test:e2e` | 真实 harness 跑一轮路由，fake adapter 见证模型请求里带上了 `[shift-router]` 消息（`notice=yes`） | 不写消息 → 红 |

### R9.5 残余不确定性

- notice 只在 **step 1**（轮次开始）发：一轮内多次 failover 那一刻没有消息通道，故不报；下一轮的
  notice 会报出它实际使用的模型。
- 文案是英文：这条消息同时进入模型请求，而 judge 的 `reason` 本身就是英文短语。
- `source.plugin` 目前在 UI 里不可见；若上游将来渲染它，我们的 `[shift-router]` 前缀会略显冗余——
  宁可冗余，不可无名。

## R10：打包与分发——对齐生态约定

维护者要求调研「DSH 生态主流插件的发布/安装方式与官方推荐途径」，并据此检查文档与项目配置。

### R10.1 官方与生态的实况

- `dsh plugin --profile <name> <args…>` 在 profile 目录内**转发给 pnpm**（官方
  `docs/user/develop/basic/publish.zh.md`）。安装通道四条：npm 包、tarball、
  `github:owner/repo`、本地目录。
- 官方明确建议分发**构建产物**（npm / tarball），免得用户为 git 依赖授权构建；git 通道
  必须提供自包含的 `prepare`，用户须把包键加进 profile 的 `pnpm-workspace.yaml`
  `allowBuilds`（pnpm ≥ 10 默认拒绝），并锁定 commit。
- 官方给出的唯一「被发现」途径：插件仓库加 GitHub topic **`dsh-plugin`**
  （DeepSeek README「社区与支持」）。本仓库已有该 topic，另有
  `deepseek-harness-plugin`、`dsh-plugins`。
- 生态实况（npm registry 实测）：第三方插件主流是发布 npm 包
  （`dsh-plugin-model-proxy`、`dsh-plugin-guide`、`dsh-plugin-appshot`…）；社区目录
  dsh-plugin.org 与 dsh-plugin-shop 均以「GitHub topic + npm」为数据源，安装走
  npm / GitHub / DSH CLI 三通道；社区工具链 `dsh-plugin-dev check/verify` 定义了静态约定。

### R10.2 据此改了什么

| 项 | 之前 | 现在 | 理由 |
|---|---|---|---|
| harness 包声明 | `dependencies` 精确 `0.1.5-rc.2`（其中 6 个只用于类型） | `peerDependencies`（`cordis`、`dsh-llm`、`schemastery`），其余进 `devDependencies` | 编译产物只 require 这三个；宿主必须是唯一实例——私有副本会让插件与宿主各自持有同一 SDK 的不同模块实例 |
| `engines.node` | `>=22.0.0` | `^22.19.0 \|\| >=24.0.0` | 生态的支持运行线（社区检查器亦按 22/24 判定） |
| `prepare` | 含两次类型检查 | `tsc --noCheck`（产物与完整构建**逐字节相同**，已比对） | git 通道的构建在陌生人的机器上执行，类型错误会变成**用户的安装失败** |
| `prepublishOnly` | 无 | `typecheck && test` | 注册表之前的最后一道门 |
| 安装文档 | 只有本地 / git 两条 | 四条通道 + `--dump-config` 验证 + patch 覆盖语义 | 与官方文档一致 |
| README | 无生态标记 | `dsh-plugin` 徽章 | 官方推荐的发现途径 |

`main` 由 `./dist/index.js` 改为 `dist/index.js`，仅因社区检查器不做前导 `./` 归一化，
Node 的解析语义不变。

### R10.3 明确不照抄的一条

社区检查器的 `manifest-peers` 要求「src 中出现的每个 `@deepseek-ai/*` 都声明为 peer」，
并为每类写死 range（`dsh-*` 一律 `>=0.1.2-rc.1 <0.2.0 || …`）。我们**不**照抄：

1. **它在子路径导入上不可满足。** 其正则把 `@deepseek-ai/dsh-api-remotes/client` 整体当作
   包名，于是要求声明一个名为 `@deepseek-ai/dsh-api-remotes/client` 的 peer——那不是合法
   包名。照抄等于把一个假包名写进 `package.json`。
2. **它的 range 比事实更宽。** `>=0.1.2-rc.1` 会放行比本构建所用 API 更旧的 harness，
   而 `form: 'notice'` 这类形状是 0.1.5-rc.2 才有的。

采用的规则因此是：**只把编译产物运行时真正 require 的包声明为 peer**（SPEC §1.5）。
这条差异是刻意保留的，记录于此以免后人「顺手修好」。

### R10.4 残余不确定性

- pnpm 的 `auto-install-peers` 默认开启，理论上会在 profile 树中解析不到 peer 时去 npm 取一份，
  从而装出与 harness 不同版本的重复实例——正是 peer 声明要避免的。**实测否定了这个担忧**：
  `npm run test:e2e` 的打包安装（干净 scratch profile，装的是 0.6.0 的 tarball）之后，
  profile 的 `node_modules` 里只有 `dsh-shift-router` 一个条目，`@deepseek-ai/*` **零副本**，
  且该 profile 启动、路由、卡片与设置回写全部通过。内置组合包名从 dsh 安装目录解析这条官方
  说明（§R10.1）在安装层得到证实。
- 社区 CLI `dsh-plugin-dev check` 未在本机执行（它是要在本机运行第三方代码的工具）。本文引用
  的规则读自其源码，未运行其判定；因此本轮的「对齐」是按**读到的规则**对齐，而非按检查器的
  通过/失败结论对齐。

---

## R11：文档分工、结构，与模型文档

维护者要求：① README 的架构目录移入 CONTRIBUTING 作为唯一权威；② README 徽章补 npm 页面与适配的
DSH 版本；③ 学上游加 `See also`（dsh-plugin-dev-skill、obsidian-llm-wiki、pi-shift-router）；
④ 通读全部文档后**先想分工再正交化**；⑤ 迁移并修订上游 `docs/MODELS.md`（中英），模型事实必须按
来源调研、不能凭记忆。

### R11.1 分工：本轮的第一性原理，已落成规范

七份文档、七个职责，一个事实只有一个家，跨文档只能引用。整张表写进了
`CONTRIBUTING.md` § Documentation ownership —— 成为贡献者可见的规则，而不是只活在本轮对话里：

| 文档 | 拥有 | 不得包含 |
|---|---|---|
| README（中英） | 用户要做的事：安装、配置、命令、示例、徽章 | 规范规则、逐轮理由、仓库结构图 |
| docs/MODELS（中英） | **如何选**档位模型的指导，附来源与日期 | 「你的部署能调用哪些模型」——那由运行时目录拥有 |
| SPEC | 规范契约 | 历史、理由、测量数字、逐轮叙述 |
| ALIGNMENT | 审计：证据、决定、刻意不对齐、残余不确定性 | 规范规则、状态表 |
| ROADMAP | 状态与历史 | 理由细节、测量数字 |
| CHANGELOG | 按版本的变更清单 | 叙述与设计论证 |
| CONTRIBUTING | 贡献者流程：开发循环、仓库结构、闸门、分发、发布 | 面向用户的 how-to |

### R11.2 据此做了什么

- **仓库结构图**从 README（中英）移入 **CONTRIBUTING § Repository layout**，README 只留指针。
- **README 徽章**补两项：npm 版本徽章（指向 npm 包页）与 **DSH 0.1.5-rc.2** 徽章 —— 后者是本项目
  构建与验证所依据的 harness 版本，取自 `dsh --version` 与 npm 上 `@deepseek-ai/dsh` 的
  `dist-tags`（`latest = 0.1.5-rc.2`）。
- **`See also`**：学上游的章节结构，但**不照抄它的链接**。上游 README 指向
  `green-dalii/obsidian-llm-wiki`，而该仓库已迁移到 **`GD4AI/obsidian-llm-wiki`**（维护者确认：新建
  GD4AI org 后迁移），上游那条是 404。三条目的简介均取自各自 GitHub API 的仓库描述，不是回忆。
- **示例模型过时**：README 演示块在用 `deepseek-v4-flash` / `deepseek-v4-pro`（V4 代）。按 harness
  自己的 `@deepseek-ai/dsh-llm-deepseek` 的 `DEFAULT_MODELS` 核对，当前默认是
  **`deepseek-flash`，显示名 `DeepSeek-V41-Flash`**（V4.1，且 `inputModalities: ["text","image"]`）。
  示例已改用 harness 官方目录中的 id（Fast `deepseek-flash` → Smart `deepseek-v4-pro`，故障转移
  落到 `deepseek-v4-flash`），不再出现任何私有 provider 名。

### R11.3 `docs/MODELS.md` 的迁移原则

上游同位置有 `docs/MODELS.md` + `docs/MODELS.zh-CN.md`（各约 10 KB，且与我们的 `.zh-CN.md` 命名
一致）。迁移保留其**结构意图**（Fast/Smart 各自选什么、provider 家族、成本与延迟权衡、链的顺序、
何时让两档共享 provider），替换掉 pi 专有机制（`models.json`、`expandEnv`、`pi.modelRegistry`、
pi 向导语法），并执行维护者的硬要求：**每条模型事实都要有来源与取用日期** —— 取自 harness 自身
adapter 的 `DEFAULT_MODELS`、真实部署的 `~/.dsh/settings.yaml`（标注为「某部署的示例」而非通用
清单）、OpenRouter 公开模型 API 与官方 provider 指南；无法核实的一律不写。

## R12：上游 v1.7.0 —— 可插拔裁判、决策模型与可用性阶梯

上游 v1.7.0（tag `932675d`，「A judge that answers with a number」）有三项 Added：① 可插拔
`routing.judge.mode`（`fast-chain` / `custom` / `decision`）+ `routing.judge.models` 与
`normalizeJudgeMode()`；② 决策模型 Jev（TypeSafe System One 类，Beta、非默认、菜单里排第三）；
③ 判定可用性阶梯（配置的裁判链 → LLM 裁判 → **完全不路由**）。维护者提问：**Jev 能不能作为 Judge
放进本项目？** 结论：能，而且放进本插件才是 DSH 下的正确分层 —— 理由见 R12.1。

### R12.1 分层判断：为什么 decision 传输留在这个插件里

先纠正一个直觉：上游也是把 decision 传输放在**插件内**的。上游 `src/judge.ts`（v1.7.0，480 行）
自己 `await fetch()` 打 `${baseUrl}/v1/systemone`，自己带 `x-api-key` / `Authorization: Bearer` ——
它没有走 pi 的模型 seam。原因是结构性的而非省事：**宿主的 LLM seam 是 chat 形状的**（DSH：
`LlmCallConfig` 进、`StreamChunk` 出）。决策协议是「一个 `choice` 问题 + 一个 `noul` 问题、一次
POST」，没有 chat 编码；要把它塞进 seam，就得把结构化问题编成聊天文本、再让适配器反解，等于**自己
发明一套私有编码** —— 比一条直连、有文档的客户端更差，而且两处都要维护。

因此本项目的选择是：`mode: 'decision'` 的传输留在 `judge.ts` 内，并把上游的 wire 形状**照抄而不是
自创** —— `buildDecisionRequestBody()` / `parseDecisionResponse()` 的字段、`choice ∈ {fast, smart}`
的硬约束（越界不猜，直接交下一级）、`probabilities[choice]` → `confidence`、`noul ≥ 0.5` →
`orchestrate`，全部按上游实测实现。关键是 `probabilities[choice]` 本身就是概率，所以
`pSmartOf()`（EV 规则）与它**零改动**对接：一个没有文本可解析、因而也没有「回复格式坏了」这一类
失败的判定来源。

### R12.2 我们比上游多做的两件事、少做的一件事

- **多做（凭据走 seam + 认证头照抄）**：decision 端点的 `apiType` 是 `typesafe-decisions`，不
  以 `anthropic` 开头，所以上游的传输分支给的是 **`Authorization: Bearer <key>`** 而不是
  `x-api-key`（v1.7.0 `src/judge.ts` 的 fetch 分支；其 README 的 `models.json` 示例把 `baseUrl`
  写成 `https://api.typesafe.ai`，与本项目「末尾拼 `/v1/systemone`」一致）。本项目照抄该分支——
  选错分支是每次调用都 401，而阶梯会把它当成一次安静的中断。上游从 pi 的 models.json / auth 存
  储取 `apiKey`；本项目把密钥交给
  **harness 凭据 seam**（`ctx.credentials.resolve(CredentialRef)`），**每次调用重新解析、不缓存**，
  所以轮换后的 key 下一次判定即生效；settings 里只存**引用名**，不存密钥，卡片的 `apiKeyRef` 字段
  因此是一个不带秘密的字符串。seam 是可选依赖（`ctx.get('credentials')`）：没有凭据提供方时端点
  解析不出来，阶梯自然走 rung 2，插件不会因此加载失败。
- **多做（超时下限来自测量）**：上游实测决策判定 **1.4–6.6 s**（api.typesafe.ai，2026-09-18，8 次
  调用，458–2265 输入 token，与 payload 大小无关即供给侧瓶颈），因此
  `DECISION_MIN_JUDGE_TIMEOUT_MS = 15000`。这一条必须照抄**测量**而不只是照抄功能：我们自己的
  `judgeTimeout` 默认 5000，若不抬高下限，绝大多数决策调用会被路由器自己的超时打断、于是每轮
  release —— 功能看起来在、实际完全不可用。
- **少做（无需目录过滤）**：上游需要 `chatCapableModels()` 把决策端点从 Fast/Smart 选择器里滤掉，
  因为在 pi 里它们与聊天模型同住一个 models 存储。DSH 下决策端点**不是** LLM seam 的 provider、也
  不在运行时目录里，因此天然不可能被选成档位模型 —— 少一项需要维护的过滤。

### R12.3 release：rung 3 改写了「裁判不可用」的语义

阶梯的第三级不是 hold，而是**交还控制权**：不切换、清除编排、不应用任何模型覆盖（本轮改用会话自己
选定的模型，连「首轮初始解析」也不做）、窗口只记一条 hold 条目、并且**每个会话只通知一次**。

旧的「hold 住当前位置」是**没有证据也要做的路由决定**，而且是黏性的 —— 升级到 Smart 之后裁判死掉，
它会用 Smart 跑完整个会话，理由是那个已经不再到达的判定。新语义是「没有裁判就没有路由器」，且它不是
静默降级：上线的是用户自己选的模型，不是路由器挑的档位。这条改写了 SPEC §2 step 2 与 §6.3，属
**刻意的语义修订**，不是等价改写；`RouteDecision` 因此新增 `released`（`released ⊆ held`：低置信度
的 hold 仍保留上线控制权与逐轮通知）。

### R12.4 残余不确定性

- ~~决策协议未在真机验证~~ → **已真机验证（§R13.5）**。拿到部署的 key 后跑了 6 次真实判定：
  HTTP 200、Bearer 被接受、`/v1/systemone` 正确、`jev-latest` 解析为 `jev-1.13.0`，且
  `parseDecisionResponse` 直接吃下了真实响应。原先「未验证」的定位已作废。
- ~~`jev-latest` 是否仍提供 / 计费未核实~~ → **已核实（§R13.5）**：别名可用并回报解析后的
  `jev-1.13.0`；响应带 `usage`（一次小 state 为 input 2275 / output 50），上游 catalog 把 output
  价定为 0，所以「约 $0.0001/次、成本由输入驱动」与观测一致。
- **新增的不确定性（由真机测量产生，见 §R13.5）：tier 判定在实测中完全饱和。** 4 个从「显然简单」到
  「显然复杂」再到「临界」的 prompt 里，`choice` 每次都是硬选择，`probabilities[choice]` 与
  `confidence` 都是 1（有一次 `confidence` 为 0.99）。因此 decision 模式在实践中是**硬分类器**：
  `pSmart ∈ {0, 1}`，θ 实际上由 choice 单独决定，`window.minConfidence` 永不触发 hold；只有 `noul`
  是连续信号。这一条的样本量很小（6 次调用、单部署、单模型版本），但足以说明「Jev 作为 Judge 比
  LLM 裁判更细腻」这一期待在实测中不成立。
- **决策模型的准确率结论是上游引用的第三方研究**（2026-09 独立研究：15 项标注任务中 14 项落后于最好
  的 LLM）。我们没有独立复现，因此沿用上游姿态：Beta、非默认、菜单里非首选。

## R13：把 Jev 接进真实部署 —— 一次配置事故与一次 UI 修正

### R13.1 事故：凭据文件里的空值会让 harness **启动失败**

维护者要求把 Jev 的 key 写进部署。执行时我用的是

```sh
TYPESAFE_API_KEY="$TYPESAFE_API_KEY" python3 - <<'PY'   # ← 该变量在本 shell 从未设置
```

`$TYPESAFE_API_KEY` 展开为**空串**，于是写进 `~/.dsh/.credentials.yaml` 的是
`TYPESAFE_API_KEY:`（空值）。`dsh-credentials-local` 的契约是「空值等于没有 key，因此空串被拒绝」，
且**在启动时拒绝**——harness 因此启动失败。维护者自行填入真实 key 后恢复。

**真正的错误不在那行 shell，而在验证方式**：我当时只用 sed 打印了 ref **名字**，而名字在空值与
有值两种情况下完全一样。**凡是写入密钥的步骤，验证必须是「存在且非空」，绝不能只验证「名字出现了」。**
这条已写成 R13.3 的硬规则；本节保留证据，因为同类事故的代价是"整个 harness 起不来"。

### R13.2 UI 修正：一个模式应当只显示它自己的子表单

维护者反馈三条，全部成立：

1. 选 `fast-chain` 时不该显示任何裁判模型配置——它是惰性的；
2. 选 `custom` 时应当出现一条与 Fast/Smart 同形的模型链表；
3. 选 `decision` 时应当出现 Jev 的端点/模型/凭据名三项。

第一性原理：**控件的相关性由另一个控件的取值决定**，而「哪个子表单属于哪个模式」是关于配置的
事实，不是渲染细节。因此规则落在字段注册表（`visibleWhen`），而不是散在组件里的条件判断——因为
**两个读者需要同一个答案**：卡片要渲染，控制器要决定「保存会写什么」。比较对象是**控件当前显示的值**
（暂存编辑优先于已存值），否则改了模式却要保存后才显示子表单，界面就自相矛盾。

三条随之而来的语义，均已实现并测试：

- **隐藏 ≠ 删除**：保存只写用户看得见的控件；某个控件已被存过的值永不因隐藏而清除，所以模式切回
  去时原值还在。
- **隐藏的编辑不进保存计划**，也不让卡片变「脏」——否则会出现"有未保存改动但界面看不出改了什么"。
- **枚举不再以原始取值示人**：三个模式名与其余四个枚举都补了中英标签；裁判模式每个选项各有
  一句后果说明（成本、速度、失败时回落到谁）。原来的字段级提示只说了 fast-chain 一种情况，
  选到 custom/decision 时用户确实一头雾水。

### R13.3 浏览器检查抓到了单测抓不到的那个 bug（值得记住的一次）

我把可见性加进控制器投影后，**17 个新单测全绿**——但真机浏览器检查一次就红了 3 条：卡片仍然渲染
整个 `CARD_FIELDS` 常量，所以控制器过滤掉的控件照样画在页面上，子表单**从未真正隐藏**。单测断言的是
控制器的投影（过滤正确），DOM 断言的是渲染（照旧全画）；两者之间的接缝只有浏览器能看见。

修正后新增 `publishedFields()`：卡片渲染**控制器发布的那一组**控件，并配 3 条单测钉住这条规则。
这也是「`e2e/browser-check.mjs` 在改动 `ShiftRouterCard.tsx` 时必跑」这条纪律的又一次自我证明。

### R13.4 硬规则（写给下一个往部署里写密钥的人或 agent）

1. 写密钥的步骤必须验证**非空**，并且要能区分「名字存在」与「值存在」。
2. 不要用未设置的 shell 变量做密钥中转；要么由人来填，要么先断言变量非空再写入。
3. 凭据文件被 harness 在**启动时**校验：空值、未知键、非映射根都会让启动失败，不是警告。
4. 改 `ShiftRouterCard.tsx` 后**必须**跑 `e2e/browser-check.mjs`（本次即为此类）。

### R13.5 真机验证：decision 协议对 TypeSafe Jev 的实际观测

用**已构建的 `dist/judge.js`**（而不是重写一份调用）读取部署凭据、按 `buildDecisionRequestBody()`
发请求、用 `parseDecisionResponse()` 解析，共 6 次调用：

| 观测项 | 结果 |
|---|---|
| HTTP / 认证 | `200`，`Authorization: Bearer` 被接受（`x-api-key` 分支会是 401，见 §R12.2） |
| URL | `https://api.typesafe.ai/v1/systemone` 正确（`baseUrl` 末尾不重复 `/v1`） |
| 延迟 | 1.4 s / 1.5 s / 1.8 s / 5.3 s / 5.7 s —— **中位约 5 s，与上游一致** |
| 别名解析 | 请求 `jev-latest`，响应 `model: jev-1.13.0`；`resolvedModelOf()` 正确取出 |
| 响应形状 | `answers.tier.{type,choice,confidence,probabilities}` + `answers.orchestrate.{type,noul}`，与冻结的 fixture 完全一致；越界拒绝与 `noul` 阈值逻辑无需改动 |
| 计费形状 | 响应带 `usage`；一次极短 state 为 `input_tokens: 2275 / output_tokens: 50`（输入被 `JUDGE_PROMPT` 评分标准主导），上游 catalog 把 output 定价为 0 |

**两条对功能有直接影响的结论：**

1. **15 s 下限不是理论值。** 观测到 5.3 s 与 5.7 s 两次调用——我们自己的 `judgeTimeout` 默认 5000 ms
   会把这两次直接掐断，然后每轮 release。这条参数如果只照抄功能清单而不照抄测量，功能会「在但不可用」。
2. **`confidence` 与 `probabilities[choice]` 在实测中一致，且都饱和。** 因为两者一致，本文**刻意不做**
   那个看起来很诱人的改动（把优先级从 `probabilities[choice]` 改成 `confidence`）：它没有任何可观测
   收益，只会制造与上游的差异。真正值得记录的是饱和本身——见 §R12.4 第三条。

## R14：v4 会话格式与一次错误的收尾判断

### R14.1 路由通知不再让 v4 会话拒绝

维护者报「每轮路由都失败」。根因是通知的 `source.kind`：我写的是
`{ kind: 'plugin', plugin: 'shift-router' }`，而 v4 会话格式只接受**生产者自有**的 kind，报错原文
`format v4 message requires a producer-owned source kind`。改成 `dsh-agent` 自己的
`modelSwitchNotice` 用的同一个 kind `'model-selection'` 后，真机不再报错。

### R14.2 我在同一轮把 GUI 问题判错了（必须记住）

看到 `ctx.settingsScope` 在 0.2.0-rc.2 客户端包里 0 命中，我判定「这个 shell 没有设置服务」，
于是给卡片加了 `state.unavailable` 只读态。**这个判断只对了一半**：`settingsScope` 确实没了，
但真正让卡片消失的不是它，而是**槽位被删**（见 R15）。我交了一个"能解释症状"的改动，却没有
验证"症状是否因此消失"——维护者随后反馈「重启后仍然看不到配置界面」。

### R14.3 流程缺陷：测试面 ≠ 目标运行时

那一轮的验证 profile 用的是 `~/.dsh/profiles/node_modules`（0.1.5-rc.3），而维护者的桌面跑
0.2.0-rc.2。0.1.5-rc.3 **有** `settings.plugin.item`，所以我的复现"通过"了。**测试面必须等于
目标运行时**，否则绿灯只是证明了一个不存在的部署。R15.5 是这条的执行结果。

## R15：0.2.0-rc.2 的扩展点迁移——配置界面为什么真的不可见

### R15.1 两个独立根因

维护者问「是不是方向错了」。回头看，问题有两个，互相独立，缺一不可：

| 编号 | 根因 | 证据 |
|---|---|---|
| A | 0.2.0-rc.2 删除了 `settings.plugin.item` 槽位。卡片注册进一个没人声明的槽位；`ctx.slots.inject` 的回调永不运行，所以既无界面也无报错 | `tsc` 原文 `Argument of type '"settings.plugin.item"' is not assignable to parameter of type '"settings.launcher" \| … \| "settings.plugins.tab" \| …'`；全量 grep 打在 0.2.0-rc.2 全部 `@deepseek-ai` 包上 **0 命中** |
| B | 桌面 profile 把 bundle 关掉了。`dsh.profile.bundles` 只有 2 项，插件根本不在跑 | 真机 UI 原文 `包含的组件 / 共 1 个 · 1 已停用 / shift-router / 已关闭`；`readProfileManifest` 输出 `["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app"]` |

只修 A，界面仍然不出现（插件没跑）。只修 B，界面出现但卡片仍然注册进已删除的槽位（空页）。

### R15.2 迁移表（读 0.2.0-rc.2 源码得出，不是猜的）

| 项目 | ≤0.1.5-rc.x | 0.2.0-rc.2 |
|---|---|---|
| 配置界面位置 | 设置 → 内置插件 → 可配置 | 左侧栏「插件」页（`PANEL_ID = "plugins"`） |
| 槽位 | `settings.plugin.item`（keyed，键 = 设置命名空间） | `plugins.row.config`（keyed，键 `` `${包名}#${行 id}` ``）+ `plugins.bundle.config`（keyed，键 = 包名） |
| 传送服务 | `ctx.settingsScope.bind({ namespace })` | `ctx.configForms.get(namespace)` |
| Host 命名空间 | `settings.register(ns, schema, { base })` | **loader entry id**；`describe()` 只列 `Config` 投影出 volatile 表单的条目 |

两条只从源码才能读出的关键事实：

1. **行是否有「配置」按钮由 key 决定。** `dsh-client-ui-plugin-manager/lib/client.js:3357`：
   `has: (row) => ledger.rows.has(rowConfigKey(pkg.name, row.rowId))`。所以
   `dsh-shift-router#shift-router` 这个字面量**就是**那个按钮的存在证明。
2. **`Config` 不投影 volatile 表单，`describe()` 直接跳过该条目。** `dsh-settings/lib/index.js:423`：
   `const form = volatileForm(schema); if (form === void 0) return []`。0.1.5-rc.x 的
   `settings.register(ns, schema)` 没有这个要求，所以这是迁移必须补的一处 schema 改动。
   根节点是**唯一**的 volatile 节点：schemastery 禁止 volatile 套 volatile
   （`volatile fields require a fixed object path without an enclosing volatile field`），
   而卡片本来就是按路径分段写整节，一个引用正合适。

槽位名从**声明方**取，不从本地抄：`plugins.row.config` 来自
`@deepseek-ai/dsh-client-ui-plugin-manager/client`（type-only 导入），
`settings.plugin.item` 由 `src/client/legacy-slot.ts` 按 0.1.5-rc.2 声明方的 kind/scope 复述并
由测试钉住。R6 的教训不是"永不本地声明"，而是"声明所有者声明的那个东西，并且钉住它"。

### R15.3 上游在同一版里还有三处破坏性改动

1. `settingsScope` 服务整个消失（0 命中），由 `configForms` 取代。
2. `dsh-tool-subagent/model-selection-settings` 删除了
   `SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE` 与 `..._SCHEMA` 两个导出，改用
   `static Config`；命名空间变成 Web 组合的行 id `subagent-model-selection-settings`
   （`dsh-web-app/cordis.patch.yml:66`）。我们原来的字面量 `subagent-model-selection`
   已经不存在，`authorizeWorkerRoutes` 会以"本 profile 未挂载"拒绝。
3. `SettingsScope` / `SettingsScopeSnapshot` 类型不再从
   `dsh-client-ui-settings/client` 导出，改为 `ConfigForm` / `ConfigFormSnapshot`
   （字段逐个相同；只有写方法的返回值从 `Promise<void>` 变成 `Promise<boolean>`，而卡片从不读它）。

### R15.4 peer 范围必须覆盖我们真正构建的那一代

`@deepseek-ai/dsh-llm` 的 peer 原来是 `>=0.1.5-rc.2 <0.2.0`。`0.2.0-rc.2 < 0.2.0` 成立，所以
兼容门禁在**当前**桌面版放行；但 `0.2.1-alpha.1` 会被判为不兼容，插件管理器会拒绝启用
bundle——而拒绝原因（"peer 不兼容"）与插件的真实可用性毫无关系。既然本轮已经改为对
0.2.0-rc.2 构建与验证，就把范围放宽到 `<0.3.0`。非 `dsh-*` 名字（`cordis`）不参与门禁，保持不动。

### R15.5 测试面 = 目标运行时（R14.3 的执行结果）

本轮把**全部 17 个 `@deepseek-ai` devDependency 对齐到 0.2.0-rc.2**。直接原因是 npm 拒绝混装：
0.2.0 客户端包 peer `@deepseek-ai/dsh-scope@0.2.0-rc.2`，而 0.1.x 宿主包把它钉在 `0.1.5-rc.2`，
报错原文 `Conflicting peer dependency: @deepseek-ai/dsh-scope@0.2.0-rc.2`。更重要的原因是纪律：
本地类型面必须等于维护者实际运行的那一代。`cordis`、`dsh-llm`、`schemastery` 现在也是显式
devDependency，防止传递依赖把树悄悄拉回旧版。

### R15.6 真机验证（0.2.0-rc.2，隔离 home）

用**桌面载体自己的安装域**（桌面 app 内打包的 0.2.0-rc.2）启动一个隔离 profile，插件用
`link:` 指向本仓库：

| 观测项 | 结果 |
|---|---|
| 组合树 | `{"id":"shift-router","name":"dsh-shift-router"}`；`skippedBundles: []` |
| 兼容门禁 | `compatibility on 0.2.0-rc.2: OK` |
| bundle 页配置区 | `data-plugin-config` 1 处，6 个控件 |
| 行页配置区 | 8 个控件，id 形如 `shift-router-routing-economics-reworkPenalty` |
| 保存往返 | `3 → 7`；保存按钮转灰、无未保存标记、无失败行 |
| 落盘 | profile patch 出现 `routing.economics.reworkPenalty: 7` |
| 重载读回 | `7` |

这次验证同时证明了一件不能靠推理确认的事：插件 `link:` 到本仓库后，会优先解析**仓库自己的**
`node_modules`（`dsh-llm@0.2.0-rc.2`），而不是宿主的同版本副本。跨实例的 `Config`
（schemastery）能被宿主的 `dsh-settings` 正常 `toJSON()`/重建，因此这套混装是可用配置，
不是隐患。

### R15.7 硬规则（写给下一个遇到"功能在但界面不出现"的人或 agent）

1. **槽位消失是静默的。** `ctx.slots.inject(name, cb)` 在 `name` 无人声明时**永不回调，也不报错**；
   直接 `slots.register` 才会抛。所以"升级上游后界面变空"必须先查声明方，而不是查自己的代码。
2. **升级目标运行时后，先 diff 上游的扩展点，再 diff 自己的实现。** 本次五个破坏性改动
   （槽位、服务、命名空间模型、命名空间字面量、volatile 要求）全部能从声明方源码读出，
   一条都不需要猜。
3. **验证 profile 的依赖版本必须打印出来。** 「我验证过了」如果不写清"对哪一代验证"，
   就等于没验证（R14.3）。
4. **`tsc` 是最强的槽位检查器**——前提是类型来自声明方。本轮删掉本地抄写的 `SlotMap`
   条目后，错误第一次出现在编译器里，而不是维护者的屏幕上。

### R15.8 Volatile 粒度——根节点、按顶层分节，还是逐叶子？

R15.2 决定 `Config` 必须投影出 volatile 表单。**选择哪一级 volatile** 是本轮第一次就
答错的细节：

| 方案 | 编译期 | 浏览器值 | 写入路径 | headless boot | 评价 |
|---|---|---|---|---|---|
| **根节点 `z.object({...}).volatile()`** | OK | 完整 config | OK（远程 settings 走 API 层） | **永远不进 `pre-step`** | 弃 |
| **逐叶子 `.volatile()`** | OK | 仅叶子，缺中层对象 | `write()` 拒绝 `[section]` 路径（`Config field "routing" is not volatile`） | 同上 | 弃 |
| **按顶层分节 `enabled/tiers/routing/ux/.../pricing` 各自 `.volatile()`** | OK | 完整 config（`describe()` 输出八把钥匙全有） | OK | OK | **采用** |

第一行是第一次实现：根节点 volatile。`dist/index.js` 跑通真实 web 组合、卡片出现、保存
3→7 写盘——一切看似正常。提交后才发现 R15.7 的 e2e 在 headless 上 hang，原因是 e2e
的 settings 探针在 boot 期间写了一次 `ctx.settings.update(...)`。R15.9 解释了那个
hang 的机制；这条只解释为什么 volatile 不能放在根节点。

**根节点为什么 hang：** `Config` 标 `.volatile()` 后，`Config` 的解析输出从
`ShiftRouterConfig` 变成 `Volatile<ShiftRouterConfig>`（`createVolatile` 的不可变快照）。
`entry.fiber.config` 不再是那个对象，而是一个**带 `.get` 方法的引用**。card 的
`readProvidedConfig` 把它解开成普通对象，所以宿主能跑完 `apply`——但引用本身进入了
Loader 的运行时依赖图：headless 那一支在某处把 `entry.fiber.config` 当作**普通对象**读，
撞上引用就停。现场是 `uv__io_poll` 里等待 I/O、`agent/pre-step` 永不触发。
web 那一支（Playwright 直接命中 serving 的 host）把引用看成 `remote` 上的一个
属性，从不直接读 `fiber.config`，所以那条路跑得通。换言之：同一份二进制，两条装载
路径，行为不一致——这是最危险的形状。**根节点 volatile 不能用。**

**逐叶子为什么不行：** card 写入路径是按顶级分节整体写（`form-model.ts` 的 `buildPlan`
每节出一个 patch；`save()` 一节一写）。`SettingsForms.write` 校验
`isVolatilePath(schema, ['routing'])`——叶子 volatile 时 `schema.dict['routing']`
不是 volatile，返回 false，于是 `Config field "routing" is not volatile`，抛出。
要让叶子行，必须改 `buildPlan` 改成逐叶子 patch——代价大收益小：浏览器拿到的
也是叶子碎片，card 需要自己拼。

**为什么按顶层分节两条都通：** `isVolatilePath(schema, ['routing'])` 走
`schema.dict['routing'].meta.volatile`——true；`isVolatilePath(schema, ['routing','judge','mode'])`
也是 true（嵌套 volatile 的反例不成立，因为 `routing` 节点本身标记了 volatile，
不再递归）。`volatileForm` 把每个 volatile 分节投成 `plainSchema(child)`——`plainSchema`
是 `new z(toJSON())` 然后把 `meta.volatile` 删掉——所以 `projectForm` 仍然递归
出该分节的全字段对象，浏览器拿到的就是完整的 `tiers / routing / ux / …`。和根节点
volatile 形态上相似，差异是字段级而非整树——`entry.fiber.config` 是个普通对象，
仅**它的字段值**是引用。这正好在 Loader 容忍的形状里。

R15.2 的「`Config` 必须 volatile」是真，但真在分节不在根。这一行决定了 R15 能否交付。

### R15.9 Boot 期间写设置会死锁——e2e 的真实事故

R15.7 跑 `npm run test:e2e` 时 headless 那一轮 hang 二十分钟。**最终定位到
`e2e/settings-probe.mjs`**：探针在 boot 期间（`agent/pre-step` 之前）调用
`ctx.settings.update(NS, …)`。0.2.0-rc.2 把设置文档**和** profile patch 合并成
同一份文件（`@deepseek-ai/dsh-settings` 的 `write()` 直接 `configEditor.edit(entry, …)`
写补丁并触发 Loader 重载）。探针在那棵正在加载的树内部发起的写，需要那棵树完成
**下一次**加载才能返回；那棵树又在等探针先跑完。两边互锁。进程表现为：在 `uv__io_poll`
里空闲，`pre-step` 永不触发，没有任何错误日志。

证据（五轮 A/B 跑，原文）：

| 跑法 | 插件 volatile？ | 探针写？ | 结果 |
|---|---|---|---|
| 无 volatile | 否 | 写 | ✓ turn ran on fake/fake-smart |
| 无 volatile | 否 | **不**写 | ✓ turn ran, probe writes file |
| 有 volatile | 是 | 写 | ✗ **hang 240s** |
| 有 volatile | 是 | **不**写 | ✓ turn ran on fake/fake-smart |
| 有 volatile | 是 | **不插**探针 | ✓ turn ran on fake/fake-smart |

第五排是和第四排完全等价的对照：探针本身是死锁的输入，不是 volatile 本身。
第二条把写入路径验证留给了 e2e 的写步骤 / 浏览器检查（已在 R15.6 用真实组合做完整
3→7 往返）。**结论：**「boot 期间写设置」是上游 0.2.0-rc.2 的固有限制，不是本插件
的可变性问题——但本插件要写得避开它，所以 e2e 探针改为**只读**。这条要写进 spec/测试的
口头协议里，否则下个改 e2e 的人会重写一遍。

**给下一个写 e2e 的人：**设置文档的写入只能在两种上下文里发生——(1) 一个已经
**不在 boot 路径**上、有自己事件循环的进程（比如浏览器对一个正在 serving 的 host
发 RPC），或 (2) 一个**在 session 之外**、plugin 树已被卸载 / 重建过一次的窗口。
**绝不要**从一个 `apply()`（无论是 `inject(['settings'])` 子 fiber、还是 boot
阶段被装载的 probe）里直接 `ctx.settings.update()`。R15.7 的 20 分钟就是这么
烧掉的。

### R15.10 CI 的两侧都要对齐目标运行时（推完才看 CI，必须记一笔）

我推完 `2cd6799` 之后**没有看 CI**。维护者看到红灯后立刻问我。这是流程错误：push 之后
先看门禁，再宣布完成。

红灯有两层，两层都红，但性质不同：

**第一层（阻塞）：`gates (node 24)` 在 `npm ci` 一步 7 秒就挂。** 原文 `Missing:
node-addon-require-builtin-darwin-arm64@0.1.7 from lock file`（9 个平台变体全列）。同一次
run 里 `gates (node 22.19)` 与 `e2e` 的 `npm ci` 都通过——所以是 **npm 版本差异**，不是
包问题。用 npx 精确复现：本机 npm `11.6.0` 接受，`11.10.0` 拒绝（同一条错误原文）。CI 的
node 24 在 setup-node 取到的是当前 24.x 自带的新 npm。

根因在 lockfile 的生成方式：`node-addon-require-builtin@0.1.7` 被 `dsh-app-boot@0.2.0-rc.2`
硬依赖，并因本仓的 peer 链被打上 `peer: true`；它的 9 个平台 optionalDependencies
（三平台都在 npmjs 上，可验证）**没有**成为 lockfile 的条目。最小样例（把同一个包作为直接
依赖安装）能记录全部 10 条——差异就是那个 peer 标记。而我此前的增量 `npm install` 一直
沿用这个不完整条目，没有重新推导。**冷启动重新解析即修复**：`rm -rf node_modules
package-lock.json` + `npm install --ignore-scripts` → 10 条全在，`npm ci` 在 11.6/11.10 都
通过（exit 0）。

**复活的坑必须记牢：带 `prepare` 的 `npm install` 会把那 9 条再裁掉一次。** 实测：冷启动
记 10 条 → `npm install --no-audit --no-fund`（跑 prepare）→ 变回 1 条。所以本仓库的正确
依赖复原顺序是：

    rm -rf node_modules package-lock.json
    npm install --ignore-scripts
    npm run build        # 手动，不要让 npm替你跑 prepare

**第二层（非阻塞）：`e2e` 在「packed artifact」一步失败。** 那一步把 tarball 装进一个
`web` profile——那里的 schemastery 是 **3.18.2**，而 `.volatile()` 在 3.18.4 才出现
（实测 `typeof prototype.volatile`: 3.18.2 → `undefined`，3.18.4 → `function`）。
于是 3.18.2 上 `z.object({...}).volatile()` 在**模块求值期**抛出，整个插件树崩，
后四条断言全连坐。注意这是「装包隔离」这一步的正当职责：它正是用来抓"未声明的
运行时依赖"的，这次抓到的真实形态是"schema 调用了库的新方法"。

修法是**探测，不是换版本**。`supportsVolatile()`（纯谓词，可测）探测
`schemastery` 原型上是否存在 `volatile`；没有就保持普通 schema。这是合法降级：
旧 carrier 的 `dsh-settings` 本来就不服务随机命名空间，卡片走旧槽位
（`legacy-slot.ts`）；路由器不受影响。修完之后在同一钉死的旧版本上复跑 e2e：
「the packed install does not abort the plugin tree」✓ —— 崩溃消失，剩下两条失败是
那一代的**合法差异**（`dsh-client-ui-plugin-manager` 在 0.2.0 才出现）。

**同一轮还改了 CI 的 e2e 版本钉死**: `@deepseek-ai/dsh@0.1.5-rc.2` → `0.2.0-rc.2`。
理由：e2e 的价值是"对**用户会装**的那代组合做装包隔离"，而 README/SPEC/ROADMAP 现在
声明的基线就是 0.2.0-rc.2（那个版本可从 npmjs 完整装出，实测 608 个包）。旧钉死意味着
我们对用户不测、对旧版测，正是 R14.3 的盲点在 CI 里重演。

### R15.11 DSH 0.2.1-rc.2 审计：engines.dsh 成为唯一判据，快照少了 mode（2026-10-18）

**触发**：维护者说"DSH 发布了新版，去查开发文档有没有更新"。实测桌面 app
`CFBundleShortVersionString = 0.2.1-rc.2`；asar 里提取的 runtime 家族全部对齐：
`dsh`/`dsh-llm`/`dsh-app-boot`/三个 client-ui 包均为 `0.2.1-rc.2`，
cordis `4.0.5`、schemastery `3.18.5`、cosmokit `1.8.6`、cordis-plugin-loader `1.0.6`。

**上游事实（逐字来源）**：

1. 0.2.1-rc.1 release notes（"其他变更"）：「第三方插件的版本兼容性**优先按
   `engines.dsh` 判断**；未声明时沿用原有规则。」
2. 桌面 asar 里 `dsh-app-boot/lib/index.js` 的实现原文：*Evaluate plugin dsh
   requirements (`engines.dsh`, else dsh peers) without importing plugin code*；
   `satisfies()` 用 `semver.satisfies(runtimeVersion, range,
   { includePrerelease: true })`；判定器逐字注释 *An own `engines.dsh` range
   decides alone and peerDependencies are ignored ... Prereleases participate in
   ranges*。
3. 本地 skill（v0.6.2，与远端一致）仍写着「`engines.dsh` 只是声明性的，不是被强制
   检查的字段」——**与 0.2.1-rc.2 的出厂码相矛盾**。skill 滞后，以出厂码为准。
   （不要据此断言 skill 错——它描述的是旧代；引用时注明版本差。）

**includePrerelease 的语义后果**（用已发布的
`@deepseek-ai/dsh-app-boot@0.2.1-rc.2` 调真函数实测）：`includePrerelease: true`
下 `<0.3.0` **放行** `0.3.0-rc.x`；`<0.3.0-rc.0` 才同时挡住 0.3.0-rc.x 与 0.3.0
stable。评估输出（三行逐条）：

    runtime=0.2.0-rc.2  <0.3.0:ok          <0.3.0-rc.0:ok
    runtime=0.2.1-rc.2  <0.3.0:ok          <0.3.0-rc.0:ok
    runtime=0.3.0-rc.1  <0.3.0:ok          <0.3.0-rc.0:INCOMPAT
    runtime=0.3.0       <0.3.0:INCOMPAT    <0.3.0-rc.0:INCOMPAT

**决策**：声明 `engines.dsh = ">=0.2.0-rc.2 <0.3.0-rc.0"`（紧天板，把未审计的
0.3.0-rc.x 一并挡住——0.7.3 的教训是"保守天板正确"）。声明后 peers 不再参与门禁，
兼容判据与 peer 范围解耦；peers 保留原值不动（旧 host 沿用 peer 规则时仍以它们
为准）。这套判定现在由 `tests/engines-dsh-compat.test.ts` 直接调上游评估器做门禁
（批准集 `0.2.0-rc.2 / 0.2.1-rc.1 / 0.2.1-rc.2`，拒绝集
`0.1.5-rc.2 / 0.3.0-rc.1 / 0.3.0`，含对 `pluginCompatibilityWarning` 文案的对齐）。

**slot 与 API 盘点（0.2.0-rc.2 → 0.2.1-rc.2，对本插件影响）**：

| 面 | 结论 | 证据 |
|---|---|---|
| `plugins.row.config` / `plugins.bundle.config` | 原样保留 | asar 内 `dsh-client-ui-plugin-manager/lib/client.js` 二进制 grep 命中两个槽位名 |
| `settings.*` 槽位 | 彻底不存在（legacy 分支因此保持死码不害） | 同文件 `settings\.` 模式 0 命中 |
| `ctx.configForms` | 仍在服务 | 同文件 `configForms` 命中 |
| `dsh-invariants` 导出移除、`composer-stats` 拆分 | 不影响 | 本仓 src 对两者 0 引用 |
| `ConfigFormSnapshot.mode` | **被删除**（唯一真实 API 破坏） | 新代 `config-form-types.d.ts` 无该字段；`tsc` 报 `TS2353: 'mode' does not exist` |
| 0.2.1 新增槽位（`plugins.item`、`plugins.bundle.activation`、`plugins.detail.*`、`conversation.input.model.label` 等） | 不需要跟随 | 本卡只挂 row/bundle config |

**修法**：`UNAVAILABLE_SNAPSHOT` 删除 `mode: 'host'`（该字段在本代码里无读者），
同步更新原样断言的测试。devDeps 全代齐平 `0.2.1-rc.2`（+ `dsh-app-boot` devDep），
CI e2e 钉死跟进 `0.2.1-rc.2`。

**换代的连锁（§R15.10 顺序再次生效）**：增量 install 在 peer 链上炸
(`Conflicting peer dependency`) → 冷解析 `rm -rf node_modules package-lock.json`
+ `npm install --ignore-scripts` → 手动 `npm run build`。实测 334 包 / 38 s 全绿。
另有 npm 警告 `EBADENGINE required node:'^22.18.0 || >=24.11.0' current v24.9.0`
——来自新代某传递依赖（信息级，不阻塞；CI 在 24.x 上需注意版本）。

**e2e 与 npmmirror 的环境性差异（已确认非代码）**：本机 `~/.npmrc` 默认
`registry=https://registry.npmmirror.com/`（AGENTS §6）；`dsh 0.2.1-rc.2` 的
plugin-manager 在 `dsh plugin add <localTarball>` 时会读某个**已缓存**的
`dsh-shift-router` 旧元数据来跑 post-install compat 检查——本机环境下命中
`0.7.2`（npmmirror 上 0.7.2 的 `peerDependencies["@deepseek-ai/dsh-llm"] =
">=0.1.5-rc.2 <0.2.0"`，对运行时 0.2.1-rc.2 不满足 `includePrerelease: true`
下的 `<0.2.0`），于是 e2e 失败在「packed artifact installs as a bundle」。试过：
向 dsh 命令传 `--registry=https://registry.npmjs.org/`、向 profile 写
`.npmrc`、向 DSH_HOME 写 `.npmrc`、`pnpm store prune`——**0.2.1-rc.2 的
plugin-manager 都不读这些 override**（`configuredRegistries.registry`
取自 `installedFrom` 或 `readProfileRegistry` 的早期缓存）。CI 走
`registry.npmjs.org/`（GitHub-hosted runner 默认），0.7.4 的 e2e 是绿的；0.7.5
在 CI 同样会绿（只是 CI 还没跑过这一代）。本机 e2e 失败的环境是 npmmirror
的**发布-同步延迟**：0.7.5 还没发布到 npmmirror，而 dsh 在做 post-install
检查时把 0.7.2 当成了「最新已知」的 dsh-shift-router 元数据。

**门禁替代方案**：新加的 `tests/engines-dsh-compat.test.ts` 直接调上游
`evaluatePluginCompatibility`，对**已发布的** `0.2.1-rc.2` 评估器跑真实的
package.json。这比 e2e 的 pack-and-install 更尖锐：一旦 manifest 不被
运行时接受，**单测就红**。e2e 保留作"装包隔离"层（其它断言仍在跑：boot
不崩、声明的服务名被读、关键包在 client payload），本机失败的那一条
("packed artifact installs as a bundle") 在 CI 上是绿的，留作待 CI 复跑项
写进本节遗留。


## R16：上游 v1.7.1–v1.9.0 —— 异步委派的记账缺口（2026-11-15）

**触发。** 上游于 2026-11-13 发布 v1.9.0（`98a6a88`，功能提交 `07c3d4b`）。本项目的对齐目标原为
v1.7.0，因此 v1.7.1 / v1.7.2 / v1.8.0 / v1.9.0 四版需要逐项判定。审计材料：上游 tag、CHANGELOG、
SPEC、源码 diff 与测试；下游源码；本机宿主 `0.2.1-rc.5` 的 `asar` 内 `dsh-tool-subagent` /
`dsh-subagent` 契约；devDependency 生成 `0.2.1-rc.2` 的公开类型。

### R16.1 结论：真正要同步的是 v1.9.0 的编排正确性

v1.7.1 的 OpenCode 归属头与 pi-tui peer 机制是 pi 加载器专属，DSH 无对应物。v1.7.2 修的是 pi
`ModelRegistry.refresh()` 的 4.3 秒阻塞，DSH 的 `modelCatalog()` 根本不刷新，问题不存在。
v1.8.0 的 classifier 层依赖 pi 的 `registry.classify()`，`dsh-llm` 没有 classifier 概念，
不可移植；其中 `orchestrate` 传递与 TypeSafe `/v1` 两个修复，DSH 在 R12 已自行覆盖。

**v1.9.0 不同：它修的是"异步子代理的启动收据被当成完成"，而 DSH 的子代理比 pi 更异步。**
DSH 的 `subagent` 工具调用立即返回 `started subagent <name>`，真正的完成信号是另一条
`source.kind === 'subagent-settled'` 的用户消息，带 `stopReason` 与 `senderSessionId`；服务层
`ctx.subagents.startActivation()` 返回的 `result` 才在子代理静默后 settle。

### R16.2 缺陷证据（实测）

| 位置 | 事实 |
|---|---|
| `dsh-tool-subagent`（rc.2 与 rc.5） | 工具结果固定为 `started subagent <id>`；README 明写 "It does not wait for the child's result" |
| `src/index.ts`（R15 前） | `tools/result` 对任何 `subagent` 结果执行 `done += 1`、把收据文本写进 `workerResults`、按 `result.isError` 记成功 |
| `src/audit.ts` | `complete = done >= spawned`，因此审计恒判"每个 worker 都回报了" |
| `src/index.ts` | 轮末 `exitOrchestration()`；下一轮 `agent/pre-step` 清扫泄漏状态。迟到完成既不入账本，也不进审计 |
| `src/orchestrate.ts`（R15 前） | prompt 要求 `run_in_background: false` 并用 `job_output` 收结果；DSH 的 `subagent` 没有这两个参数 |

与上游 #57 同型：**启动收据被计为完成**。上游的实测数字是 152/157 次编排报告"无委派"、4/5 报
$0；DSH 的形状不同（收据被计为成功、审计恒真），后果同样错误。

### R16.3 决策

1. **编排改用插件自带的阻塞 `delegate` 工具（P0）。**
   - 通过 `ctx.subagents.startActivation({ delivery: 'caller' })` 启动子代理，`await activation.result` 拿到
     `output` / `stopReason` 后才返回工具结果。
   - 兼容两代服务签名：rc.2 读 `request.prompt` / `request.parent` / `request.agentOptions`，rc.5 读
     顶层 `prompt` / `parent` / `agentOptions`；一个 spec 同时携带两组字段。见 `src/delegate.ts`。
   - 编排仍是**单轮**（SPEC §7.3）：工具在轮内等待，所以状态、预算、审计都在同一轮内闭环。
   - 编排期间 `subagent` 工具被 `tools/pre-execute` 拒绝，防止绕过记账。
   - 编排门槛由"存在 `subagent` 工具"改为"存在 `delegate` 工具"；没有子代理服务的组合直接退化为
     一次普通 Smart 运行，不再承诺无法兑现的审查。
2. **门槛同时读 Judge 裁决（P1）。** 上游 43/164 次编排的 `judge=fast`；DSH 的 `processRoute` 在
   "保持原位"时返回 `decisionTier: state.currentTier`，同型误触发。新判据：必须运行在 Smart，且
   （Judge 裁决为 Smart 或 Judge 明确 `orchestrate: true`）。保留 DSH 原有的"不能把 CTO 注入
   Fast 运行"约束。
3. **预算默认 3 → 6，范围 0–20，旧默认迁移（P1）。** 上游 v1.9.0 的语义是"一轮 = 一个 worker +
   检查它的 review"；DSH 的 CTO 自己 review，因此一个 `delegate` 调用就是一轮。旧值 3 在加载时
   抬到 6 并记一行日志；其他值不动。DSH 保留 0 作为历史"不委派"状态（上游是 1–20），这是唯一
   的刻意分歧。
4. **打包门禁补两条（P2）。** `dependencies` 不得出现 `@deepseek-ai/*`（宿主包只能 peer）；删除
   `packaged-install.test.ts` 里那条 `|| true` 恒真断言。
5. **lockfile 可移植性（P2，待办）。** 下游 `package-lock.json` 的 334 条 `resolved` 全指向
   `registry.npmmirror.com`；上游 #64 的 `EALLOWREMOTE` 失败模式同样适用。修法是
   `npm install --package-lock-only --registry=https://registry.npmjs.org/`，本轮未执行。

### R16.4 明确不移植

| 上游项 | 理由 |
|---|---|
| OpenCode `x-opencode-session` 归属头 | DSH 的 LLM seam 由宿主适配器负责，没有 session 头概念 |
| pi classifier 层与 53 个 decision 模型 | DSH `dsh-llm` 没有 `classify` / classifier 目录 |
| 向导不 await registry refresh / 立即刷新入口 | DSH 的 `modelCatalog()` 不做网络 refresh |
| `subagent` 的 `action` 管理调用 | DSH 的 `subagent` 没有 `action` 参数，管理是独立工具 |
| pi-tui 降 peer / lazy import 禁令 | pi 的 jiti + host alias 加载器专属；DSH 用 Cordis + tsdown |
| `async: false`、命名 `reviewer` | DSH 没有该参数与角色；DSH 用阻塞 `delegate` + CTO 自审 |
| 上游 receipt 文本 `Async: ... detached` | DSH 收据文本是 `started subagent <name>`；完成是 `subagent-settled` |

### R16.5 effort control（#44/#45/#46）

纯文档：SPEC §9.5 自述 "designed, not implemented"，三个 commit 对上游 `src/` 零改动。DSH 侧
`ReasoningEffortId` 在插件源码出现 0 次；宿主三层都具备该 seam（`agent/request` 的
`reasoningEffort`、`resolveModelInfo().reasoning.efforts`、`subagent` 的 `reasoning_effort`）。
本轮不实现，记录为后续独立事项（ROADMAP Planned）。

### R16.6 残余不确定性

- 完整评估与逐项矩阵：`research/2026-11-15-upstream-sync-v1.9.0.md`（tracked，不随 npm 发布）。
- 本轮未能在本机跑 e2e：宿主没有可执行的 `dsh` CLI（gate 如实失败，不跳过）。
- rc.2 的双形状 spec 只做了类型与代码层核对，未在 rc.2 运行时实测。
- `agentOptions` 的 worker 路由仍以宿主 `subagent-model-selection-settings` 白名单为前置；白名单
  关闭时 worker 继承 Smart（与 R12 的结论一致），`/router status` 会如实说明。
- 真实编排轮（`delegate` → 子代理 → 审查）未在本机 desktop profile 实机跑过；单元测试覆盖了
  工具注册、守卫、结果映射与双形状 spec，端到端仍待下一次安装验证。

---

## R17：DSH 0.2.2 —— 步骤内的模型选择被冻结（2026-11-15）

**触发。** 0.8.0 发布前的 e2e 用 `@deepseek-ai/dsh@0.2.2-rc.2` 跑，三条路由断言全挂，宿主报
`UNKNOWN`，turn 无任何输出。临时 CLI 装在仓库外的临时目录，宿主 App 与 `~/.dsh` 未参与。

### R17.1 结论：0.2.2 起没有"按轮换模型"的钩子

从 `0.2.2-alpha.2` 起，`@deepseek-ai/dsh-agent-loop` 在派发 `agent/pre-step` **之前**就快照本步的
provider/model，并在 `agent/request` 阶段拒绝任何改动：

```
agent "<id>": agent/request proposed "<p>/<m>" after step preparation fixed "<p>/<m>";
use agent.model.select() before step preparation
```

`agent.model.select()` 写入的是会话选择状态，**只对下一步生效**；而"turn 开始前"没有任何插件钩子。
本插件的按轮路由（SPEC §7）依赖 `agent/request` 覆写 wire model，因此在该代上没有载体。

### R17.2 证据

| 项 | 事实 |
|---|---|
| 引入版本 | `0.2.2-alpha.2` 的 `dsh-agent-loop/lib/index.js` 已含该守卫；`0.2.1-rc.5` 不含 |
| 当前版本 | `0.2.2-rc.2`、`0.2.2-rc.3` 代码一致（逐行对比 `lib/index.js:1013`） |
| 官方定位 | `docs/architecture.md:114`：`agent/request` 已 deprecated，"adjusts controls without changing the provider, model, or effort selection" |
| 时序 | `packages/core/agent-loop/src/agent.ts:296-303`：`model.current()` 在 `agent/pre-step` 之前 |
| 生效范围 | `packages/core/agent-loop/README.zh.md:93`：记录的选择"从下一个步骤开始生效" |
| 事件面 | 只有 `agent/pre-step`、`agent/request`、`agent/request-error`、`agent/turn-stopping`、`agent/status`、`agent/inbox/*`；无 turn 开始前钩子 |
| 实测 | `DSH_BIN=…/@deepseek-ai/dsh@0.2.2-rc.2 npm run test:e2e` → 三条路由断言全部失败 |

### R17.3 试过的修法（失败，已回滚）

思路：pre-step 里 `select()` 目标路由 → 把 `payload.messages` 重新入队 → `reject` 本轮，让下一轮用
新路由开步。

实测：会话日志（`session.v4.jsonl.zstd`）只有 1 组 `turn/start` / `turn/end`，**没有 `user/message`**；
CLI 退出码 1、无输出。原因在 `packages/core/agent-loop/src/agent.ts:235-246`：`wakeDriver()` 只对
`maintenance` 或 abort 的 driver 锁存唤醒，运行中的 driver 丢弃这次 wake，重入队的消息无人领取。
该试验已回滚，工作区回到 0.8.0 的内容。

### R17.4 决策

1. **`engines.dsh` 收到 `>=0.2.0-rc.2 <0.2.2-alpha.2`。** 让不兼容宿主在安装时拒绝，而不是装上去后
   每一轮路由都失败。门禁 `tests/engines-dsh-compat.test.ts` 的放行/拒绝集合已同步。
2. **文档写清原因**：README 双语、SPEC §12.1.1、CHANGELOG 0.8.0 的 Known limitations。
3. **不采用** reject + 重入队的 hack，也不做会话级降级：前者依赖未公开的唤醒语义，后者会删掉产品的
   核心能力。等上游提供 turn 开始前的选择钩子（例如 inbox claim 之后、快照之前的 waterfall）再适配。

### R17.5 残余不确定性

- `0.2.1-rc.5` 的 e2e 在发布前跑过一次（记录见 ROADMAP）；更早的 0.2.1 预发布未逐一验证。
- 只对比了 `dsh-agent-loop` 的关键行，没有逐包对比 rc.2 与 rc.3。
- 上游是否把 0.2.2 的冻结视为永久设计，未获确认；需要 issue 追踪。

## R18：DSH 0.2.2 的第二个载体 —— 同步预置 + 异步纠正（2026-12-07）

**触发。** 桌面版升到 `0.2.2-rc.5` 后插件被拒：

```
dsh-shift-router@0.8.0 与 DSH 0.2.2-rc.5 不兼容（要求 engines.dsh >=0.2.0-rc.2 <0.2.2-alpha.2）
```

R17 的结论是"0.2.2 没有载体，钉死上限"。用户要求按 R17 未尝试的第二条路重开：
用 `agent.model.select()` 在快照之前写入选择。本轮核实了那条路确实存在。

### R18.1 结论：预置点在 `agent/inbox/inserted`，不在 `agent/pre-step`

`0.2.2` 的 agent-loop 里，顺序是：

| 步骤 | 位置 | 同步性 |
|---|---|---|
| `send()` → `inbox.splice()` → emit `agent/inbox/inserted` | `agent-loop/src/inbox.ts:223-229` | 同步 |
| `send()` → `wakeDriver()` | `agent-loop/src/agent.ts:171-176` | 同步，晚于上一条 |
| turn 启动 → `preStep` → `this.model.current()` 快照 | `agent-loop/src/agent.ts:294` | 早于 pre-step |
| `agent/pre-step` waterfall | `agent-loop/src/agent.ts:302` | **晚于快照** |

所以 `agent/pre-step` 里 `select()` 只影响下一步；`agent/inbox/inserted` 里 `select()` 影响本步。
这是本轮唯一的新事实，也是 R17 判"无载体"时没测到的点。

### R18.2 双协议设计

不靠版本号分流，靠探测 `typeof agent.model?.select === 'function'`：

| 载体 | DSH 代 | 变更机制 |
|---|---|---|
| `request` | `0.2.0-rc.2` … `0.2.1-rc.x` | `agent/request` 覆写 wire config（原行为，未改） |
| `select` | `0.2.2-alpha.2`+ | `inbox/inserted` 同步预置 + `pre-step` 用 `select()` 纠正下一步 |

同一份产物同时支持两代；`engines.dsh` 抬到 `>=0.2.0-rc.2 <0.2.3-0`。

### R18.3 已实测的能力边界

| 假设 | 结论 | 依据 |
|---|---|---|
| `inserted` 早于快照 | ✅ | `inbox.ts:223-229` 在 `agent.ts:294` 之前；`send()` 里 `splice` 在 `wakeDriver` 之前 |
| `inserted` 是同步 emit | ✅ | `dispatch.ts` 的 `emit` 为 fire-and-forget，监听器抛错只记日志 |
| 重复 `select()` 同一 selection 是 no-op | ✅ | `agent/src/model-selection.ts` 的 `AgentModel.select` 有 `sameModelSelection` 早退 |
| 0.2.2 有 turn 前的异步钩子 | ❌ | `agent.ts:289` 之前只有 `claim` 与 `wakeDriver` |

### R18.4 明确的语义降级（必须写进文档）

`select` 载体上，"异步 Judge 决定本步模型"不成立：

- 单步轮 = 会话级选择。Judge 的判定只作用于下一步。
- 多步工具轮：第 1 步用预置 tier，第 2..n 步用 Judge 的判定。
- `/route-force` 仍精确（走预置路径，能命中第 1 步）。
- 新增 `routing.initialTier`（默认 `smart`；最初提交时写作 `fast`，同节末尾记录了
  改成 `smart` 的原因），作为"尚未有判定"时的起始 tier。

不采用 reject + 重入队：R17.3 已实测 `wakeDriver()` 对运行中的 driver 丢弃唤醒，
重入队的消息无人领取。该路径依赖未公开的唤醒语义，不重试。

### R18.5 验收结果（2026-12-08）

同一份产物，两个宿主代，e2e 全绿，且**模型不同**——这正是载体差异的证据：

| 宿主 | 载体 | 单轮对话实际模型 | 说明 |
|---|---|---|---|
| `0.2.1-rc.5` | `request` | `fake/fake-smart` | Judge 判定升级在本轮生效 |
| `0.2.2-rc.5` | `select` | `fake/fake-fast` | 预置先写，Judge 只作用于下一步 |

e2e overlay 把 `routing.initialTier` 钉成 `fast`。若用默认 `smart`，两代都会打印
`fake-smart`，预置坏掉与 Judge 正常工作就无法区分。

首次在 `0.2.2-rc.5` 上跑 e2e 时三条路由断言全挂，输出 `fake/fake-fast`。那不是缺陷，
是 §2.3 的语义在起作用；因此修的是断言而不是实现。随后补了 `routing.initialTier`：
默认 `fast` 会让未经判定的首轮静默降级，改成 `smart`。

### R18.6 冷缓存竞态与修法（2026-12-08）

初版只从 `apply()` 与 config refresh 预热可用性表，而 `agent/inbox/inserted` 是同步 emit，
读不到未完成的预热。config refresh 会清空该表且不等待重填，因此"刷新后立刻创建的 agent"
可能在首次插入时解析不出任何模型，该轮静默退回会话选择——正是载体要防止的漂移。

修法：在 `agent/created` 里 `await warmAllTiers()`。该事件是 **serial**，上游明确
"awaits serial `agent/created` listeners before releasing queued work"，所以它是唯一
既够早又被 await 的时机。

这条修法由一个可证伪的测试钉住：用可控的 deferred 让 `resolveModelInfo` 挂起，断言
`ctx.serial('agent/created')` 在挂起期间**不 resolve**。把 `await` 改成 `void` 会让两条
用例变红（已实测），因此它验证的是 await 语义，而不是"缓存碰巧是热的"。

### R18.7 文档与实现的偏差（本轮自查发现）

初版提交里有两处**声明先于实现**的问题，本轮修掉：

1. **CHANGELOG 与 SPEC §13.1 都写了"通知会说明判定只作用于下一步"，但 `notice.ts` 根本没有
   carrier 感知。** 补了 `RouteNoticeInput.carrier`，`select` 载体上的切换在正文与 summary
   里都标注 `(next step)`。该字段可选、默认按 `request` 处理，所以既有调用点语义不变。
2. **SPEC §2.3 声称"`/route-force` 仍然精确，够到第 1 步"，但没有任何测试。** 补了三条：
   强制档位、强制 provider/model、以及清除后恢复。它们驱动的是从 `ctx.commands.register`
   捕获的**真实命令处理器**，不是手搭的状态。

教训：规范里每条"仍然可用"的声明都要有对应用例，否则它就是一句祝愿。

### R18.8 release 在 select 载体上原本不成立（本轮自查发现）

SPEC §2 第 2 条要求 release 之后"这一轮跑在会话自己的模型上，如同插件没装"。这个承诺在
`request` 载体上天然成立——不改 wire 就行。`select` 载体上不成立：

预置发生在 `agent/inbox/inserted`，**早于** `agent/pre-step` 得知所有 Judge 梯级都失败。
等这一轮被 release 时，会话选择已经被预置改写成路由器的档位；而 `agent/request` 在该载体上
不允许改 route（§2.2 规则 3），所以没人把它改回去。结果是这一轮带着"无证据的档位"运行，
正是 release 要避免的那件事。

修法三件：

1. 预置首次覆盖前，记下会话自己的 route（`state.sessionRoute`）；
2. release 时把该 route 写回，并置 `state.released`，让预置停止再写；
3. Judge 恢复后（`!result.released`）清除 `released`，预置恢复。

第 2 条同时解决了"每个插入点都写一次"的隐患：release 期间会话处于稳定性状态，不该每插一条
消息就 churn 两个 `model/selection` 事件。

顺带修正一处我自己的测试前提错误：从 `initialTier: smart` 起步时，单个 fast 判定会被
`downgradeMemory` 门槛拦住，因此那一轮**应当**留在 Smart。起初我把这条写成"应当降级"，
是测试错、实现对。

### R18.9 编排门槛在 select 载体上读到错误的档位（本轮自查发现）

SPEC §7.1 条件 4 明写"没有任何配置开关能把编排提示词放到非 Smart 的运行上"。该门槛读
`decisionTier`——**在 `request` 载体上它与实际运行的档位是同一个事实**，因为 wire 在同一步内
稍后才被替换。

`select` 载体上不是：本步的模型在预置时就被快照了，`decisionTier` 只描述下一步。于是停在 Fast
的会话可能进入编排，而 CTO 提示词落在便宜模型上——正是条件 4 承诺不可能发生的事。

修法：门槛额外要求"预置实际写入的档位"是 `smart`。该值必须在写入时记录，不能用
`presetTier(state, cfg)` 现算——那个函数返回 `currentTier`，而预置的 `applyModelSwitch` 已经把它
改成了预置档位，等于用问题回答自己。

随后又发现该记录是跨轮次陈旧的：预置在"无可解析模型""已 release""route 未变"三种情况下都不写，
此时上一轮的档位还在，门槛会读到陈旧答案。改为**读后消费**（读到即清空），并对 release 路径单独清零。

这两处都是先有测试、后有实现，且第一条的实现尝试在第二次错误后才正确——记录在此以免重犯。

### R18.10 本轮补测的三条声明（2026-12-08）

§R18.9 留下的规律——"凡是让决策档位与运行档位在两个载体上碰巧相等的代码，在 `select` 上都是错的"
——本轮据此逐项核对。结果是**三条规范声明此前只有文字、没有用例**，补上后两条确认正确、一条被证伪。

| 声明 | 结果 |
|---|---|
| 预置写入能到达 wire（§2.3） | ✅ 真实路径成立：`prepareRequest` 用 `{ ...controls, ...selection }` 播种 `agent/request`，预置值就是 `incoming` |
| `/router status` 报告决策而非预置（§2.1） | ✅ 成立。预置调用 `applyModelSwitch` 会改 `currentTier`，但 `processRoute` 的判定与降级记忆在两个载体上实测一致 |
| failover 在 `select` 上让步边界（§8.5） | ✅ 成立：返回 `undefined` 而非 `retry`，并把下一步切到同档健康模型；`request` 载体仍返回 `retry` |

被证伪的是我自己的两次推断，不是实现：

1. 我先怀疑"预置改写 `currentTier` 会污染降级记忆"。用 `initialTier` 的两种取值各跑三轮
   `smart→fast→fast`，两个载体的档位迁移完全相同，**不成立**。
2. 我用一个模拟 `agent/request` 直接返回 `session-default` 的探针，得出"选择没到 wire"的结论。
   该探针模拟了一条宿主不存在的路径——真实 loop 会用快照播种。**探针错，实现对**。

教训与 §R18.7 相同：证伪一个推断之前，先确认探针本身走的是宿主的真实路径。

### R18.11 双向通道的核心承诺补测（2026-12-08）

§2.3 接受载体降级的**唯一理由**是"多步工具轮的第 2..n 步仍按判定路由"。这句此前没有用例——
如果判定到不了第 2 步，`select` 宿主上每一轮都退化成会话级路由，双通道设计就毫无价值。

补了两条，驱动真实的时序（预置 → 第 1 步 pre-step → 工具续步插入 → 第 2 步 pre-step）：

| 场景 | 结果 |
|---|---|
| 预置 fast + 判定 smart | 第 1 步跑 fast（快照在前），第 2 步跑 smart ✅ |
| 预置 fast + 判定 fast | 两步都跑 fast ✅ |

另补一条交互用例：failover 把下一步切到健康模型后，工具续步触发的预置**不会**把它覆盖回刚失败的
模型——因为预置与 failover 读的是同一张冷却表。这是双通道最容易互相打脸的地方。

### R18.12 载体对用户不可见（本轮自查发现）

`select` 载体上按轮路由结构性变弱，这是记录在案的取舍。但**用户无从得知**：所有插件日志都进
`ctx.logger` 的环形缓冲，而发布版 DSH 组合不注册任何 exporter（SPEC §13），`/router status`
此前也完全不提载体。

后果是：期待按轮路由的用户会把降级读成"插件坏了"，而诊断里找不到任何反驳的证据。

修法：`formatStats` 增加一行 `Carrier:`。

| 状态 | 输出 |
|---|---|
| 未探测 | `not yet probed (no agent has been routed this session)` |
| `request` | `request (per-turn: the Judge decides this turn's model)` |
| `select` | `select (DSH 0.2.2+: the Judge decides the NEXT step, so a single-turn chat uses the tier chosen in advance)` |

未探测时**不猜**：在探测之前声称任一契约，等于在诊断里写猜测。

两条用例走真实的 `/router status` handler，而不是只测格式化函数——一个存在于格式化器里但被渲染
层丢掉的字符串，和不存在没有区别。

### R18.13 残余风险

- `agent.inbox` / `agent.model` 均为公开类型面（`dsh-agent` 的 `runtime-types.ts`），
  但上游无兼容性承诺。探测失败时降级为"不路由 + 一条日志"，不抛错。
- `inserted` 在每个插入点都触发（含运行时上下文注入、steering、工具
  `additionalContexts`），因此预置必须做等值判断，否则会刷出大量 `model/selection`
  与切换通知。已由 `tests/carrier.test.ts` 的幂等用例钉住。
- `select` 载体上 failover 无法在同一 step 内重试（选择已冻结），只能标记 cooldown
  并把选择指向下一个健康模型。用户可见后果：失败的那一步不会被救回。
- 未在 `0.2.0-rc.2` / `0.2.1-rc.1` 上重跑 e2e；`request` 分支代码未改动，风险低。

### R18.14 `delegate` 在 0.2.2 上必然崩溃（已修）

发布前对抗性审查用**宿主的真实函数**复现：`buildDelegateSpec` 把顶层 `prompt` 发成字符串，
而 `0.2.2-rc.5` 的契约是 `ContentBlock[]`（`dsh-subagent/src/types.ts:156`）。`delivery: 'caller'`
时宿主把它原样交给 `contentHasImage()`，后者执行 `content.some(...)`：

```
TypeError: content.some is not a function
```

（`dsh-subagent/lib/index.js:1557` 取 `spec.prompt`，`dsh-llm/lib/index.js:642` 消费。）

后果：编排一进 delegate 就崩，0.2.2+ 上编排不可用。为什么测试没抓到：`tests/delegate.test.ts`
的 10 个用例全部用 mock 的 `startActivation`，只校验插件自己构造的 spec，从不把它交给宿主。
这正是 R17.3 记过的"探针走的不是宿主真实路径"。

修法：两代 `prompt` 都发 `ContentBlock[]`，且是**同一个数组**。测试改为调用宿主真实的
`contentHasImage`（`@deepseek-ai/dsh-llm` 导出），并加一条反向用例——字符串形状必须仍然抛错，
否则回归测试本身失去意义。

### R18.15 `/route-force` 在 `manual` 模式的 `select` 载体上静默失效（已修）

`agent/inbox/inserted` 的预置要求 `routing.mode === 'auto'`，而 `select` 载体上
`agent/request` 不回写路由。两者相乘的结果：`manual` 模式下 `/route-force` 回
"Forcing Fast"，但模型不动，且无日志。

实测矩阵（修复前）：

| mode | 载体 | 结果 |
|---|---|---|
| `auto` | select | 生效 |
| `manual` | select | **失效** |
| `off` | select | 失效 |
| `manual` | request | 生效 |

`off` 在两个载体上都失效，两边一致，属于"完全被动"的定义，不是缺陷。`manual` 是不对称的那个：
README 明写"only explicit `/route-force` overrides apply"。

修法：预置的门改成 `mode !== 'off' && (mode === 'auto' || manualOverride.active)`。
`agent/created` 的预热同样放宽到 `mode !== 'off'`，否则 `manual` 下 `listModels` 缓存是冷的，
`/route-force` 解析不出可用模型。新增 4 条用例钉住三个模式。

### R18.16 编排仍可能落在 Fast 步（已修）

`presetTier` 只在 `selectStepRoute()` **真的写入**时记录。而 `selectStepRoute()` 在
"目标路由 == 当前选择"时直接 `return false`——那是一个常见状态（会话本来就停在预置要选的
那个模型上），不是边角情况。此时 `presetTier` 为 null，编排门禁退回读 Judge 的
`decisionTier`，而那个值在 `select` 载体上只描述**下一步**。结果：CTO 提示词落到 Fast 步，
违反 SPEC §7.1 条件 4。

实测（修复前，用仓库自己的 harness）：`step2 snapshot = fake/fake-fast` 且 `step2 CTO = true`。

更要注意的是：`tests/plugin-load.test.ts` 原来那条用例把这个行为**写成了期望**
（`expect(afterTurn2).toContain('CTO')`），等于把缺陷钉成了契约。

修法：`selectStepRoute()` 返回四态 `StepRouteOutcome`
（`written` / `already-current` / `failed` / `no-seam`），新增纯函数 `routeInForce()`
把前两者判为"路由已生效"。预置据此记录 `presetTier`——包括 `already-current` 的情况。
原用例按真实语义重写：turn 2 仍跑 Fast 且 CTO 必须关闭，turn 3 预置真正写入 Smart 后才允许编排，
这样同时覆盖"不跨轮泄漏"。

### R18.17 四个测试盲区（已补）

变异测试（逐条改代码、跑全量、还原）发现 4 个变异**零失败**，且都落在 v0.9.0 的核心支柱上：

| 变异 | 修复前失败数 | 修复后 |
|---|---|---|
| 删 `canPreset` 早退 | 0 | 1 |
| 删 `released` latch | 0 | 1（`expected 4 to be 3`） |
| `agent/request` 注入 `sessionRoute` | 0 | 1（`expected mine to be fake`） |
| `request-error` 改重试 | 0 | 1（`expected {kind:'retry'} to be {kind:'inner-default'}`） |

根因是三类弱断言，已逐条加强：

1. **只断言最终值，不断言写入次数。** 释放回退会把会话路由写回去，掩盖"又预置了一次"。
   改为在第二次插入前后比较 `writes.length`。
2. **会话没有初始选择。** `sessionRoute` 永远是 null，注入逻辑等于没被验证。改为给会话一个
   真实初始选择，让预置先记录再覆盖，然后断言 wire 原样返回且**不是**被记住的那个路由。
3. **`next()` 桩返回 `undefined`。** 无法区分"透传"与"吞掉"。改为哨兵值
   `{ kind: 'inner-default' }`，断言 `toBe(DOWNSTREAM)`。

另外给两个纯函数 `canPreset` / `routeInForce` 补了直接用例——它们此前只被间接覆盖，
删掉后全suite 仍然全绿。

### R18.18 `llm-retry` 在 waterfall 外层先接手（宿主行为，已写入文档）

标准 profile 的 `dsh-base` 先挂 `llm-retry`，`shift-router` 后挂。Cordis waterfall 最外层先跑，
而 `llm-retry` 在预算内直接返回 `{ kind: 'retry' }` 且不调 `next()`。实测：

```
attempt 1..5 routerRan = false  action = {"kind":"retry"}
attempt 6      routerRan = true  action = undefined
```

默认策略覆盖 `RATE_LIMIT`/`SERVER`/`TIMEOUT`/`TRANSPORT`/`EMPTY_RESPONSE`，`maxRetries: 5`。

结论：插件的冷却与换路在**重试预算耗尽之后**才执行，不是替代重试。两者顺序正确，但读者不能
预期"第一个 429 就记冷却"。这不是插件缺陷，已写入 SPEC §8.5 的 normative 段落。

同时修正 §8.5 原来的错误理由：返回 `{ kind: 'retry' }` 并不会让 loop 的 guard 报错——`prepareRequest`
用同一个 `decision.selection` 播种（`{ ...controls, ...selection }`），重提的路由与冻结值相等，
guard 沉默。真实理由是"重试只能重打同一个失败模型"。

## R19 轮 — DSH 0.3.0 对齐与「兼容门禁」改形（2026-12-15）

### R19.1 兼容门禁写死了上限，上游一更新插件就死（已修）

**现象**：维护者桌面版升级到 DSH `0.3.0-rc.2` 后，插件在**装载期**被拒，不是运行期崩溃：

```
dsh: installation rejected: Plugin dsh-shift-router@0.9.0 is incompatible with
dsh 0.3.0-rc.2: requirements {"engines.dsh":">=0.2.0-rc.2 <0.2.3-0"}.
```

`npm run test:e2e` 在 DSH 0.3.0-rc.2 上原样复现了同一句话。

**根因**：`engines.dsh` 的上界 `<0.2.3-0` 是一道「只放行已审计代」的栅栏（R15.11 建，
v0.9.0 抬到 0.2.2）。栅栏随每一代 DSH 上移，而**没有跟上**上游 0.3.0 的发布。

**这道栅栏为什么不该留在 manifest 里**（逐条实测）：

- 判定逻辑在 `dsh-app-boot/src/plugin-compatibility.ts` 第 51-53 行：
  `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`；第 57-61 行
  规定 `engines.dsh` 存在即**独占决策**，`peerDependencies` 完全不参与。
- `engines.dsh` **可选**：官方 `dsh-version.md` 写明「A plugin without either declaration
  loads on any version」；实测无 `engines.dsh` 且无 DSH peer 时任何版本都放行。
- DSH 自家的 **392 个第一方包里 0 个**声明 `engines.dsh`（226 个改用
  `peerDependencies` 的同代精确版本，而那些包从不走装载门禁）。
- 栅栏的收益是「在装载期拦下未审计的宿主」，代价是「每次上游发布都要人工抬一次」。
  这道栅栏已经**过期一次**，过期的方式正是用户报障。

**决策**：`engines.dsh` 改为**下界** `">=0.2.0-rc.2"`。下界保留，因为 0.2.0-rc.2 是
第一个带 `plugins.row.config` 面的代，更早的壳没有这个插件用过的面。

**同时暴露的第二道栅栏**：`peerDependencies` 的 `@deepseek-ai/dsh-llm` 上界 `<0.3.0`
会让 pnpm 在宿主是 0.3.0 时解析出 **0.2.x 的副本**（副本分裂，且 npm 默认的
`includePrerelease: false` 让 `0.3.0-rc.2` 不满足 `<0.3.0`）。上界一并去掉。

**门禁从「枚举」改成「性质」**：`tests/engines-dsh-compat.test.ts` 原来断言
`0.3.0` **必须被拒**，所以绿灯并不代表线上能用。现在断言的是性质——
「从下界起的每一代都放行」——于是上游再发一代，这个文件**不需要改**。

### R19.2 DSH 0.3.0 真正改掉的表面（实测）

| 表面 | 0.2.2 | 0.3.0-rc.2 | 插件的处理 |
|---|---|---|---|
| Host 模型目录 | `remote.session.modelCatalog()` | `remote.models.catalog()`，类型改到 `@deepseek-ai/dsh-api-settings-controller/types` | `modelCatalogRemoteOf()` 探测两个命名空间，响应包络（`ok`/`error`）**未变** |
| Client 包 | 包根即浏览器 ESM | 包根是空 Host 入口，浏览器半边在 `/client` 子路径 | 全部改用 `<包名>/client`；Node 侧测试经 vitest alias 解析到包的 TS 源 |
| `@deepseek-ai/dsh-client-store` | npm 包存在 | npm 包**仍存在**（0.3.0-rc.2），但桌面 ASAR 的运行时树里没有它，浏览器模块表仍提供它 | 依赖不变 |
| React | 18.3 | 19.3 | 插件只用 `useState` / `CSSProperties` / `ReactNode`，源码里没有 React 18 已移除的任何 API |
| `ctx.llm` / `ctx.tools` / `ctx.agents` / `agent/*` waterfall | — | **未变** | 逐项实测，无需改动 |

**一处自我更正**：上一轮排查报告称「`@deepseek-ai/dsh-client-store` 在 0.3.0 已下线」，
那是**桌面 ASAR 运行时树**的事实，不是 npm 的事实——`dsh-client-store@0.3.0-rc.2` 在
registry 上发布，`createSnapshotStore` 签名未变。插件因此不需要内联 store。

**e2e 探针也迁了**：它读 Host 目录的方式与卡片相同（同一个 remote），因此同样要处理
命名空间搬家；headless profile 里没有挂 `dsh-api-settings-controller`，按上游升级指南
`v0.2.3-alpha.3/models-remote` 的要求，在 e2e overlay 里补挂该行（它需要的 LLM 注册表
与 Agent 默认模型服务都在 `dsh-base` 里）。

### R19.3 审计栅栏从 manifest 搬到 CI

下界之上，**未审计的新一代 DSH** 由 CI 发现，而不是由用户发现：新增
`.github/workflows/upstream-watch.yml`，定时解析上游最新 `@deepseek-ai/dsh` 版本，
用它跑一遍能力门禁，红了就提醒维护者。这道栅栏因此还在，只是守在了它该守的地方。

**残余风险**：开放下界意味着「上游某代移除了本插件用到的面」时，插件会被**装上**，
然后在那个面上降级（本插件的既有降级路径：卡片说明原因、手填取值），而不是被拒。
核心路径（`ctx.llm`、`agent/*` waterfall、`ctx.tools`、`ctx.agents`）在 0.2→0.3 实测
全部稳定，所以这个交换对本插件划算。若将来核心面被移除，症状会是「路由不生效」，
而 `/router status` 的能力报告会让它可诊断。

### R19.4 skill 复查与浏览器实测发现（2026-12-15）

按 `dsh-plugin-dev-skill` v0.12.0（本地与远端 tag 一致）复查 0.3.0 破坏性变更对照表（12d）：
插件源码中不存在 `ctx.agentLoop.createAgent/resume/createFromData`、`agent-loop/config-start-failed`、
`CONFIGURED_AGENT_IDENTITIES_KEY`、`sessionProjections` 检查点 API、`ArraySessionData`、`prepareContinuable`、
`childSessionMeta`（仅注释，已删）、`dsh-client-ui-rewind`、`dsh-cua-bundle`、环境族包名与 `environment` 字段。
仅有的两处 `clearTimeout` 都在单次调用的 `finally` 里（judge/audit 的每调用超时），不是插件生命周期资源，
不违反铁律 2。工具可见性不使用已删的 `when`/`resolve()`：delegate 靠 `ctx.tools.register` 的作用域贡献进入步骤。

**浏览器实测又抓到一处单测看不见的断裂**：卡片能渲染、注册能成功，但模型目录在 0.3.0 上静默降级。
根因是访问未 inject 的命名空间服务会**抛错**而不是返回 undefined：`remote.models` 没有被 inject 时，
读它抛 `cannot get property without inject`，探测吞掉后整份目录判为不存在。修法是每个命名空间单独 inject
（两个 inject 都注册时以 probe 优先的 models 面为准）+ 探测对单命名空间访问失败做隔离 + 抛错访问的测试。
教训与 R7 同形：换了命名空间没换行为的时刻，症状只有「下拉变文本框」，没有一行报错进日志。

**外壳导航也变了**：0.3.0 把 Plugins 提为侧边栏一级入口，Settings 不再是前置；卡片在 bundle 页的
「查看 -> 配置」后面；预览说明弹窗会拦截真实指针点击（按钮不吃合成点击，Escape 可关）。浏览器检查已改双形态
导航，并挂 e2e 的 fake adapter 使目录断言继续有意义。page 视图根 div 补 `sr-card` 类钩子供布局门禁定位
（行内样式优先于类规则，视觉无变化）。

关于 07b §8.1 的 linked-checkout 建议（peer 路径而非 `engines.dsh`）：本插件取下界的理由是 registry 安装
的门禁语义与「上游发版不需插件发版」目标一致；linked 场景靠开发基线与宿主同代对齐（都已是 0.3.0-rc.2），
realpath 解析到的副本不再是旧代。

## R20 轮 — DSH 0.3.0-rc.5 开发基线（2026-12-26）

### R20.1 起因：单个 `@deepseek-ai/dsh-llm` 的 Dependabot PR 无法成立

Dependabot #23 只把 `package-lock.json` 里的 `@deepseek-ai/dsh-llm` 从 0.3.0-rc.2 改为
0.3.0-rc.4。两条 Node 线的 `npm ci` 都失败：

    npm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync.
    npm error Invalid: lock file's @deepseek-ai/dsh-llm@0.3.0-rc.4 does not satisfy @deepseek-ai/dsh-llm@0.3.0-rc.2

根因：0.3.0-rc.2 家族在 `peerDependencies` 里把 `@deepseek-ai/dsh-llm` 钉在精确的
`0.3.0-rc.2`（`node_modules/@deepseek-ai/dsh-agent` 等 20 个包）。一个包不能单独换代。

### R20.2 协调升级的结果

工具链整理 PR #26 重新生成 `package-lock.json` 时，`^0.3.0-rc.2` 的 caret 范围把整个
`@deepseek-ai/dsh-*` 家族解析到 **0.3.0-rc.5**（比 #23 的 rc.4 新；与维护者桌面载体
0.3.0-rc.5 同代）。本轮把 20 个直接 devDependency 的范围改为 `^0.3.0-rc.5`，并把
`.github/workflows/ci.yml` 的 e2e pin 从 0.3.0-rc.2 改为 0.3.0-rc.5。Dependabot 以
「@deepseek-ai/dsh-llm is up-to-date now」自动关闭 #23。

上游 release notes（`dsh-v0.3.0-rc.3` / `rc.4` / `rc.5`）只列应用层变化：rc.3 默认启用
CUA 插件并改进提醒与截图；rc.4 / rc.5 让 Bash / pwsh 可省略 `description`。本插件用到的面
（`ctx.llm`、`agent/*` waterfall、`ctx.tools`、`ctx.agents`、remote 模型目录）在这些
release notes 里没有改动。

**验证**：在 rc.5 依赖树（69 个 `@deepseek-ai/dsh-*` 包全是 0.3.0-rc.5）上，
`npm ci`、`npm run typecheck`、`npm run build`、`npm run test:coverage` 全绿：
28 文件、550 测试、statements 77.14%、branches 74.8%、functions 77.11%、lines 78.99%。
PR #26 合并后的 main CI run 51893932068（4a567e9）的 e2e success（当时 host pin 仍是
0.3.0-rc.2）。改 pin 后以 main CI 的 e2e 为最终确认。

**没做的**：本轮没有跑浏览器检查；插件源码没有改。`docs/MODELS*.md` 引用的
`@deepseek-ai/dsh-llm-deepseek` / `dsh-tool-fs` 0.3.0-rc.2 数据没有用 rc.5 重新取证，
保留为 2026-12-25 当时读取的来源。

## 明确不对齐（附理由）

规范清单只有一处：**SPEC §16**（每条附理由，含上游开发流程约束这类非产品行为）。本审计不再
维护第二份表格——两份必然漂移。需要新增理由时写回 SPEC §16，这里只保留历史决策编号（D3/D4 等）
的上下文，见上方各轮小节。

---

## 决策记录（R1–R2，仍然生效的部分）

| 问题 | 决定 | 落地 |
|---|---|---|
| EV 是替换还是并存 | **替换**。两套语义并存会长期污染文档与测试 | `router.ts` 只保留 EV 路径；旧规则的代码被删除而非保留 |
| worker 模型注入（C4） | 按建议 (a)+(b)；本轮交付 (b)，(a) 随后以命令形式落地 | SPEC §7.4、§11；C4 现状见 R4 |
| 版本号策略 | 本项目保持**自己的发布线**，另记「对齐到的上游版本」 | README 顶部基线行 + ROADMAP「Upstream alignment」 |
| `/router on\|off` 持久性 | 保持**会话级**（DSH 语义自洽）+ 文档写明 | SPEC §10、README 命令表 |

---

## 下一轮做什么

见 [`ROADMAP.md`](ROADMAP.md) 的 **Planned** 表 —— 它是待办与状态的唯一来源，本审计不再维护
第二份。按该表口径，R12 时仍未闭合的是：GUI（卡片按钮）形态的 worker 路由授权、v1.6.0 的价格
单一事实来源，以及 `agent/request-error` 冷却分支的单测；`mode: 'decision'` 的真机端到端验证在
拿到 TypeSafe 密钥之前同样算未闭合（见 R12.4）。
