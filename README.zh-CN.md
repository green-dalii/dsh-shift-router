[English](README.md) · **简体中文**

<div align="center">

# dsh-shift-router

**面向 DeepSeek Harness 的双档模型路由器。** 一个轻量 LLM 裁判读完提示词，按**期望成本**把这一轮交给便宜的 Fast 链或更强的 Smart 链——不靠猜。

[![npm](https://img.shields.io/npm/v/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![npm downloads](https://img.shields.io/npm/dm/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![npm total downloads](https://img.shields.io/npm/dt/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/green-dalii/dsh-shift-router/ci.yml?branch=main&label=CI)](https://github.com/green-dalii/dsh-shift-router/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.0--rc.2-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-green)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-550%20passing-brightgreen)](#开发)
[![Coverage](https://img.shields.io/badge/coverage-78.99%25%20lines-yellow)](https://github.com/green-dalii/dsh-shift-router/actions/workflows/ci.yml)
[![DSH plugin](https://img.shields.io/badge/dsh--plugin-✅-green)](https://github.com/topics/dsh-plugin)
[![GitHub stars](https://img.shields.io/github/stars/green-dalii/dsh-shift-router?logo=github)](https://github.com/green-dalii/dsh-shift-router/stargazers)

<br>简体中文版与英文版同步维护；如有出入，以英文版为准。

</div>

日常对话不该花旗舰模型的钱；真正重要的对话也不该交给便宜模型。

在每个顶层 Agent 的每一轮开始之前，一个轻量的 **LLM 裁判**（默认运行在你的 Fast 档模型链上，见 `routing.judge.mode`）会把用户消息判定为 `fast`（日常）或 `smart`（重要）。被选中的档随后通过 harness 自身的 `agent/request` 管线驱动整轮：思考、工具调用、代码编辑。裁判只做判定，从不干活。

```text
🦾 [deepseek-flash]        → fix the failing test
🧭 judging…
🧠 [claude-opus-5.6]       ← "design the auth flow" → 立即升级
⚠️ deepseek-flash 429 → 冷却中，同档故障转移 — 1 分钟后重试
🦾 [qwen4-35b-a3b]         ← Fast 链中的下一个健康模型
```

*模型名仅为示例——2026 年 12 月的阵容。你的模型目录才是权威。*

| 一眼看清 | |
|---|---|
| 做什么 | 按期望成本，把每一轮送到便宜的 Fast 档或更强的 Smart 档 |
| 适合谁 | 在同一个 DeepSeek Harness 部署里混跑日常活与硬活的人 |
| 支持版本 | DSH `>=0.2.0-rc.2`（没有上限）· Node `^22.19.0 || >=24.0.0` |
| 需要准备 | 一个 DSH profile，以及至少一个已配置好、能提供待路由模型的 provider |
| 许可证 | MIT——你只需付自己 provider 的用量费 |
| 上游项目 | 由面向 `pi-coding-agent` 的 [pi-shift-router](https://github.com/green-dalii/pi-shift-router) 适配而来 |

本项目适配自 [pi-shift-router](https://github.com/green-dalii/pi-shift-router)：分叉自上游 v1.0.0，此后重新对齐到 v1.6.0。逐版本状态（已对齐／已适配／刻意不移植）见 [ROADMAP.md 的 Upstream alignment 表](ROADMAP.md#upstream-alignment)，契约见 [SPEC.md](SPEC.md)。

## 目录

- [特性](#特性)
- [快速开始](#快速开始)
- [前置条件](#前置条件)
- [安装](#安装)
- [管理插件](#管理插件)
- [配置](#配置)
- [命令](#命令)
- [工作原理（DSH 集成）](#工作原理dsh-集成)
- [任务级编排](#任务级编排)
- [故障排查](#故障排查)
- [常见问题](#常见问题)
- [热重载](#热重载)
- [开发](#开发)
- [参与贡献](#参与贡献)
- [另见](#另见)
- [许可证](#许可证)

## 特性

- **期望成本路由。** 当且仅当 `pSmart ≥ θ` 时走 Smart，其中 `θ = 1/reworkPenalty`。这条门槛与模型价格无关：唯一的旋钮就是「错误降级有多痛」。升级是即时的；降回来需要 `downgradeMemory` 次**连续**的决定性 `fast` 判定。判定不确信时一律**保持原位**。
- **可插拔的裁判。** 默认来自 Fast 链；`routing.judge.mode` 可以把它指向一条专用裁判链（`custom`）或决策模型（`decision`）。已配置的来源答不上来时，回落到 Fast 链。完全没有可用裁判时，路由器停止路由，这一轮跑你选定的模型。
- **决策模型模式（Beta）。** 返回带类型的选项与概率，而不是一段文字——没有解析回复这一步，也没有「回复格式坏了」这类失败。本部署实测：每次判定 1.4–5.7 秒；4 个 prompt 的档位判定全部确定。只有决定是否编排的信号是连续的（0.10–0.83）。把 `routing.judge.mode` 设为 `decision`。
- **缓存感知路由。** 两档共享同一 provider 时，决策门槛除以 `sameFamilyPenalty`（默认 1.5），并在 prompt 缓存仍热时暂缓降级。不至于为了省一点点钱把热缓存扔掉。
- **运行时故障转移。** 429 / 402 / 5xx / 配额 / 用量上限 / 模型下线 等失败会让模型进入指数退避冷却（1 分钟 → 4 分钟 → 16 分钟 → 1 小时 4 分钟 → 4 小时 16 分钟，上限 6 小时；客户端侧限流从 16 分钟起步），并在同一档内重新解析到下一个健康模型。同一轮内重试，绝不跨档。
- **任务级编排。** Smart 档担任 **CTO**：定计划、通过插件的 `delegate` 工具把实现委派给 Fast 档 worker、等真实结果回来、逐个审查并迭代。上限由**插件强制执行**，而不只是写在提示词里。harness 原生的 `subagent` 工具只立即返回启动收据，所以编排期间会被拒绝。
- **成本遥测。** 按档统计 token，可选的 USD 计价表。`/router status` 会显示本次会话若全程使用 Smart 模型将花费多少。
- **动作可见。** 每次切换档位或模型，都会往对话里写一条 `[shift-router] Fast → Smart · …` 通知。把 `ux.routerLogVerbose` 打开，则每一轮判定都会有一条通知，而不只是切换时。
- **零配置启动。** 每个字段都有安全的默认值。还没选好档位模型时完全不起作用；配置完成后路由立即生效。配置可通过 GUI 设置面板 **和** `/router config` 命令实时编辑（持久化，无需重启）。

## 快速开始

1. **安装 bundle** 到 CLI profile——或在桌面应用的「插件」页面安装：

   ```sh
   dsh plugin --profile web add dsh-shift-router
   ```

2. **选两个模型。** 打开设置卡片：左侧栏 **「插件」** → `dsh-shift-router` → `shift-router` 行 → *配置*。设置 Fast 链与 Smart 链。也可以用 `/router config set-fast provider/model` 和 `/router config set-smart provider/model`。

3. **跑一轮。** `/router status` 显示上一次判定及其原因。切换时会往对话里写一条 `[shift-router]` 通知。

还没配置档位模型时，路由器什么都不做。配置完成后，它路由每一个顶层轮次。

## 前置条件

- **DeepSeek Harness 0.2.0-rc.2 或更新版本。** 兼容门槛是下界：从它开始的每一代都放行。更老的版本在安装时会被拒绝，请先升级 DSH。
- **Node.js `^22.19.0 || >=24.0.0`**——这是 DSH 本身的运行时要求。
- **一个 profile。** 下面的 CLI 命令针对 `web`、`tui` 或 `headless`。`desktop` profile 属于桌面应用：请在应用的「插件」页面里安装并启用本插件。应用会拒绝 `dsh plugin --profile desktop add …`，这是故意的——那个 profile 由应用自己管理。
- **至少一个已在 DSH 里配置好的 provider。** 路由器只在你的部署已经能调用的模型之间选择。[docs/MODELS.zh-CN.md](docs/MODELS.zh-CN.md) 帮你挑 Fast 与 Smart 档的候选模型。

## 安装

本包是一个 DSH **bundle**：`cordis.patch.yml` 会把插件行插入任何声明了它的 profile。下面每条通道最后都是同一条 `dsh plugin --profile <name> add …`——它在 profile 目录里转发给 pnpm。用桌面版的话，请在应用的「插件」页面里安装（见前置条件）；下面的命令针对命令行 profile，把 `web` 换成你的 profile 名即可。

### 从 npm 安装（推荐）

```sh
dsh plugin --profile web add dsh-shift-router
```

安装的是**预构建产物**：不会在你的机器上运行任何构建脚本，因此无需任何授权。

### 从 tarball 安装

```sh
npm pack      # 或下载 release 里的 tarball
dsh plugin --profile web add ./dsh-shift-router-0.9.2.tgz
```

同样是预构建产物；无法访问 registry 时用这条。

### 从 git 安装

```sh
dsh plugin --profile web add github:green-dalii/dsh-shift-router#v0.9.2
```

git 安装拉到的是**源码而非构建产物**，因此由包的 `prepare` 脚本构建 `dist/`。pnpm ≥ 10 默认拒绝 git 依赖的 `prepare`——若第一次 `add` 失败，把 pnpm 打印的确切包键复制进 profile 的 `pnpm-workspace.yaml` 后重新执行：

```yaml
allowBuilds:
  dsh-shift-router: true
```

> 这等于允许该包的代码在安装时于你的机器上执行，且不在 agent 沙箱内。请锁定 tag 或 commit（`…#v0.9.2`、`…#<sha>`），避免后续 push 悄悄改变你实际运行的内容。

### 从本地检出安装（开发用）

```sh
git clone https://github.com/green-dalii/dsh-shift-router.git
cd dsh-shift-router && npm install && npm run build
dsh plugin --profile web add /path/to/dsh-shift-router
```

### 确认这一层已生效

```sh
dsh --profile web --dump-config | grep -A3 'id: shift-router'
```

插件无需任何配置即可加载（所有默认值都安全）；档位模型来自设置卡片（SPEC §12）或 profile 的 patch 行。后应用的层胜出，且 patch 会替换目标行的**整个** `config` 值——覆盖本行的 patch 必须重述它需要的每一个键（SPEC §10）。

## 管理插件

### 升级

用新版本钉位重新执行安装命令——npm 用 `dsh plugin --profile <name> add dsh-shift-router@<version>`，git 用 `#vX.Y.Z`——然后重启 profile。配置位于 `shift-router` settings 命名空间，会自动带过去；如果某个版本改了某个键的含义，它的 [CHANGELOG.md](CHANGELOG.md) 条目会写明，回滚前先看一眼。

### 卸载

```sh
dsh plugin --profile <name> remove dsh-shift-router
```

然后重启 profile。插件行和它的命名空间条目会一并去掉；你的 provider 与模型配置不受影响。

### 回滚

用同样的方式装回旧钉位（`dsh-shift-router@0.9.1`、`#v0.9.1`）。新版本写进配置存储的键会留在原地，旧版本不用的键就放着。注意：如果中间某个版本改过键的含义，回滚前先核对它的 CHANGELOG 条目。

## 配置

配置位于 **`shift-router`** settings 命名空间：可在 GUI 的 **左侧栏「插件」 → `dsh-shift-router` → `shift-router` 行 → 配置**中编辑、用 `/router config` 命令修改，或通过 profile patch 行配置。所有字段都有安全的默认值。

唯一必须由你决定的是档位模型：**[docs/MODELS.zh-CN.md](docs/MODELS.zh-CN.md)** 说明如何挑选 Fast 与 Smart 模型（Fast 链默认同时充当裁判链）、什么样的模型适合做回退、以及哪些模型能接收图片。

| 字段 | 默认值 | 说明 |
|------|--------|------|
| `enabled` | `true` | 总开关 |
| `tiers.fast.models` | `[]` | Fast 档模型链（`provider/model` + `priority`）；同时也是裁判的默认来源 |
| `tiers.smart.models` | `[]` | Smart 档模型链 |
| `routing.mode` | `auto` | `auto`：裁判 + 路由 + 故障转移 + 编排；`manual`：无裁判，仅显式 `/route-force` 覆盖；`off`：模型选择完全被动（命令/遥测仍可用） |
| `routing.initialTier` | `smart` | 尚未被裁判判定过的轮次用哪一档（只在 DSH 0.2.2+ 上可触发，SPEC §2.3）。`smart` 保证未判定的工作不落到便宜档 |
| `routing.judgeTimeout` | `5000` | 裁判调用超时（毫秒）。`decision` 模式下下限被抬高到 15000——实测一次决策判定需要 1.4–6.6 秒 |
| `routing.judgeMaxTokens` | `4000` | 单次裁判调用最大输出 token |
| `routing.judgePromptCap` | `6000` | 发送给裁判的最大 prompt 字符数（限制裁判成本） |
| `routing.judge.mode` | `fast-chain` | 判定来源：`fast-chain`（Fast 链）、`custom`（`routing.judge.models`）、`decision`（决策模型）。只写了 `models` 而没有 `mode` 时会迁移为 `custom`；无法识别的取值回落 `fast-chain` 并记日志 |
| `routing.judge.models` | `[]` | `custom` 模式下的专用裁判链（`provider/model` + `priority`，priority 升序）。绝不用更便宜的模型替代——链不可用时回落到 Fast 链 |
| `routing.judge.decision.baseUrl` | `''` | 决策模型的基础 URL，会拼接 `/v1/systemone`。空 = 未配置 |
| `routing.judge.decision.model` | `jev-latest` | 向决策端点请求的模型。响应会回报解析后的真实 id，变化时会记日志——别名正是这样才能保持可观测 |
| `routing.judge.decision.apiKeyRef` | `''` | 保存该端点密钥的凭据名，**每次调用**都通过 harness 凭据 seam 解析（轮换后的密钥下一次判定即可生效）。空 = 使用环境自带认证 |
| `routing.economics.reworkPenalty` | `3` | **R** —— 一次错误降级的返工代价（以价差为倍数）。当且仅当 `pSmart ≥ θ` 时走 Smart，`θ = 1/R`：R 越大 θ 越小，越黏在 Smart |
| `routing.economics.downgradeMemory` | `2` | Smart → Fast 所需的**连续**决定性 `fast` 判定次数（hold 或 `smart` 判定都会打断连击） |
| `routing.economics.mode` | *(未设置)* | 命名挡位预设，优先级高于 `reworkPenalty`：`eco`(R=2, θ=0.5) / `default`(R=3, θ≈0.33) / `sport`(R=5, θ=0.2) |
| `routing.window.size` | `5` | 决策记忆窗口大小 |
| `routing.window.threshold` | *(未设置)* | **遗留**原始 θ 覆盖值。EV 之前的默认值 `0.6` 已失效；只有不同取值才生效（并在 `/router status` 标记 `⚠ legacy`） |
| `routing.window.minConfidence` | `0.5` | 低于此置信度的判定按 **hold** 处理（不切换、不计入连击） |
| `routing.cacheAware.enabled` | `true` | 同 provider 缓存保护 |
| `routing.cacheAware.sameFamilyPenalty` | `1.5` | 两档共享 provider 时对 θ 的除数——门槛更低意味着降级更少，热缓存存活更久 |
| `routing.cacheAware.idleBoundaryMs` | `300000` | 热缓存被认为变冷前的空闲间隔 |
| `routing.cacheAware.sameFamilyThreshold` | *(未设置)* | **遗留**哨兵。EV 之前的默认值 `0.9` 已失效；不同取值等价于 `sameFamilyPenalty = 3.0` |
| `orchestration.mode` | `auto` | `auto`：复杂任务 → Smart CTO；`off`：仅普通双档路由 |
| `orchestration.maxRounds` | `6` | 委派→审查轮次硬上限（**强制执行**：每次 `delegate` 委派计一轮，派发时计数；触顶后拒绝 `delegate` 工具）。允许 0–20；旧默认值 3 在加载时迁移为 6 |
| `orchestration.escalationThreshold` | `2` | **连续** worker 失败计一次升级；worker 成功会清零连击。达到上限后 Smart 必须亲自接管，且 `delegate` 工具被拒绝（**强制执行**） |
| `orchestration.maxSpendUsd` | `0` | 单个编排任务的硬预算（USD）；`0` 表示不启用。它是 `capHit` 的一部分，触顶即拒绝继续委派。需要 `pricing` 才有意义 |
| `orchestration.workerLedgerCap` | `20` | 状态报告保留的每 worker 成本行数（超出丢最旧）。任务总额是权威值、不受影响 |
| `orchestration.audit.enabled` | `true` | 在一次**确实委派过**的运行结束后审计验收声明：每个 worker 是否都回报、是否存在 CTO 总结，以及（一次小的 Fast 档调用）声明是否有 worker 结果支撑 |
| `orchestration.audit.timeoutMs` | `5000` | 审计调用预算。免费的确定性检查总会执行 |
| `orchestration.audit.promptCap` | `6000` | 审计提示词字符上限——既是成本上限，也决定保留多少 worker 证据 |
| `failover.baseMs` | `60000` | 5xx 失败的冷却基础延迟（1 分钟） |
| `failover.maxMs` | `21600000` | 退避阶梯硬上限（6 小时） |
| `failover.startAttempts4xx` | `3` | 4xx（429/402/配额）失败从该尝试次数起步（16 分钟），客户端限流通常比服务端抖动更持久 |
| `telemetry.callLogCap` | `1000` | 基线成本计算保留的最大逐条消息归属记录数 |
| `ux.routerLogVerbose` | `false` | 把路由决策打印到本插件的 `ctx.logger`，**并**在每一轮判定后写一条路由通知（包括保持原位的轮次；而 *release*——完全没有裁判——每个会话只通知一次）。DSH 自带 profile **未挂载任何日志导出器**，所以日志只在额外挂载导出器的部署可见；通知与 `/router status` 才是始终可用的界面 |
| `ux.promptSectionOrder` | `150` | 编排器系统提示词段落的排序位置。DSH 集中分配提示词顺序（`SECTION_ORDERS`），未给第三方段落预留槽位，因此这是配置项而非常量 |
| `pricing` | `[]` | 可选 `{provider, model, input, output, cacheRead?, cacheWrite?}` 每百万 token 的 USD 计价表，用于成本遥测 |

> 所有数字字段都经 schema 范围校验（如 `window.minConfidence` 必须在 [0,1]、`window.size` 必须是正整数）；非法值在加载 / `set` 时被拒绝，绝不静默接受。

> **从 v0.5.0 升级：** 路由决策会立即发生变化（无需改配置）——决策规则从「数窗口票数」改为「权衡期望成本」，另有两个遗留旋钮的含义变更。详见 [SPEC.md §15](SPEC.md#15-migration-and-removals-v050--v060) 与 [CHANGELOG.md](CHANGELOG.md) 的 `[0.6.0]` 段。

### GUI 配置卡片

插件随包构建一个浏览器端（client）模块，在 GUI 的设置页注册一张 **「Shift-Router」** 卡片：

- **位置（DSH 0.2.0-rc.2 及以后）**：左侧栏 **「插件」** 页 → `dsh-shift-router` 卡片 → `shift-router` 行 → 该行的「配置」按钮。完整表单同时出现在 bundle 自己的页面上，两条路径都能到。卡片注册进 `plugins.row.config`（键 `dsh-shift-router#shift-router`）与 `plugins.bundle.config`（键 `dsh-shift-router`），两者都由官方 `dsh-client-ui-plugin-manager` 声明（0.2.1-rc.2 仍原样保留）；设置传输用 `ctx.configForms`。
- **位置（≤ 0.1.5-rc.x）**：设置 → 内置插件 → 可配置页；卡片占用 keyed 的 `settings.plugin.item` 单元格（`key: 'shift-router'`），传输用 `ctx.settingsScope`。每一代只声明三个槽位里的一个，所以面向另一代的注册保持静止。
- **支持的 DSH 范围**：`engines.dsh = ">=0.2.0-rc.2"`——是**下界，不是上限**。0.2.1 起**该字段单独决定兼容性**（上游 `evaluatePluginCompatibility`：`engines.dsh` 声明后 peer 不再参与门禁）；单元门禁直接调用上游评估器，并断言**性质**——从下界起的每一代都被放行——所以上游发新版不需要插件跟着发新版，见 `tests/engines-dsh-compat.test.ts`。卡片按宿主**提供什么**来适配，而不是按版本号匹配，所以遇到没审过的宿主时降级的是单个控件，而不是整包被拒。
- **两种模型选择载体，同一份产物。** DSH 0.2.0/0.2.1 允许插件在 `agent/request` 里替换 wire 模型；0.2.2 则在 `agent/pre-step` **之前**就快照本步的 provider/model，并拒绝之后的改动。插件探测 agent 的结构，用宿主提供的那一套——不查版本号，也不出第二个构建。
- **0.2.2+ 上会变什么。** 那里必须用 `agent.model.select()` 在步骤准备之前写入选择，而唯一够早的公开时机是收件箱的同步插入。因此**单步对话跑在「读到提示词之前」选定的档位上**，裁判的判定作用于**下一步**。`/route-force` 仍然精确；多步工具轮的第一步之后，每一步仍按判定路由。`routing.initialTier`（默认 `smart`）决定这个未经判定的首轮。完整契约见 SPEC §2.3，诊断过程见 ALIGNMENT §R18。
- **0.2.2+ 上的故障转移会降级。** 失败的步骤不会在同一步内换模型重试（它的选择已冻结）；失败会如实上报，由**下一步**换到同档位的健康模型（SPEC §8.5）。
- **能编辑什么**：全部标量叶子字段（开关、数字、枚举）**以及模型链**（两档，外加一条专用裁判链），分七个分组（通用 / 模型 / 路由 / 编排 / 故障转移 / 遥测 / 日志与体验），路由分组下再分裁判 / 裁判来源 / 决策窗口 / 缓存感知子组。
- **控件行为**：控件只在相关时出现——选定裁判来源就只显示该来源自己的设置——且任何下拉都不会出现原始配置取值。标量字段用紧凑的「设置行」版式：左侧标签加说明、右侧同行控件，一行一个字段。
- **模型列表**：控件用宿主设计令牌（双主题下都清楚的拨动开关、带箭头的下拉、数字框内嵌单位后缀）。模型链按有序行编辑：排在最前且可用的模型优先，其余是回退。provider/model 下拉自动载入 **DSH 运行时模型目录**（`llm.models`）：只列当前有模型清单的 provider，插件不硬编码任何模型；目录外取值走「自定义…」。分段保存、单字段恢复默认与覆盖标记，和官方卡片一致。
- **边界**：仅 `pricing`（可选的 USD 计价表）仍由 `/router config` 或 patch 行编辑；模型链——两档以及裁判那条——都可以在卡片中直接编辑。
- **构建**：`npm run build` 会同时产出 host 产物（`dist/index.js`）与 client 产物（`dist/client.js`）。client 模块通过 `dsh.client` manifest 被 `dsh-client-modules` 扫描，**要求插件以包名（`dsh-shift-router`）挂载**——源码检出式 patch（`name: '/path/dist/index.js'`）不会提供卡片。

#### 仅旧版 harness 需要：Web 设置白名单（≤ 0.1.0-rc.x）

**0.1.0-rc.x 及更早**的 harness 会把第三方 settings 命名空间从浏览器的 `settings.describe` 响应里过滤掉，除非它出现在 `WEB_SETTINGS_NAMESPACES` 中——这正是 `scripts/expose-gui-settings.mjs` 存在的原因：它修改 profile 里已安装的 `dsh-host-apiproxy`（幂等；升级依赖后重跑）。从本项目的基线 **0.1.5-rc.2** 起，该包与白名单**均已移除**，命名空间原生暴露，脚本会输出「不需要」并以 0 退出。该脚本不在发布包内（`files`），只能从源码检出获得。

## 命令

| 命令 | 作用 |
|------|------|
| `/router` | 简洁状态 |
| `/router status` / `/router stats` | 完整状态：挡位（R → θ）、分档、决策窗口（hold 显示为 `h`）、上一次判定及其**原因**、实际运行的模型 vs 路由器意图、worker 委派（`Worker delegation:`）、切换记录、冷却、token、成本遥测 |
| `/router on` / `/router off` | 启用 / 停用（会话级） |
| `/router verbose` / `/router log` | 详细日志开关 |
| `/router orchestrate auto\|off` | 编排模式 |
| `/router allow-workers [on\|off]` | 把本插件的 Fast 链写入 harness 的 `subagent-model-selection-settings` 白名单，使 worker 可被固定到 Fast（`off` 只撤销授权、保留路由）。会如实回报写入内容或失败原因 |
| `/router eco` / `/router default` / `/router sport` | 挡位预设：设置 `routing.economics.mode`（持久化）——更省 ↔ 更黏在 Smart |
| `/router config` | 交互式编辑器：带编号的字段列表（含当前值）+ 可用 providers + 用法 |
| `/router config get <N\|path>` | 显示单个字段当前值，如 `get 4` 或 `get routing.judgeTimeout` |
| `/router config set <N\|path> <value>` | 设置单个字段（持久化），如 `set 4 8000`、`set tiers.fast.models [...]`（JSON 值自动解析） |
| `/router config unset <N\|path>` | 清除用户覆盖——字段回退到组合默认值 |
| `/router config diff` | 列出用户层当前持有的覆盖项 |
| `/router config set-fast <provider/model>` | 用单个模型替换 Fast 档模型链 |
| `/router config set-smart <provider/model>` | 用单个模型替换 Smart 档模型链 |
| `/router config reset` | 恢复组合默认值 |
| `/route-force <fast\|smart\|auto\|provider/model>` | 强制下一轮走某档/某模型（一次性） |

## 工作原理（DSH 集成）

机制到机制的逐项映射是**规范**，只在 [SPEC.md §1.1](SPEC.md#11-dsh-integration-map)。这里有两点值得单独说明，因为它们**不在**那张表里：

- **吞吐速率刻意不在此列。** DSH 原生渲染 `tok/s`（消息页脚、trajectory 面板），口径是解码时间；路由器负责路由决策与花费，不负责速率展示。
- **子代理永不被路由。** `subagent` 工具派生出的 worker 带 `session.header.origin === 'subagent'` 并保持其被钉住的模型；路由器只驱动顶层 agent 的轮次。

## 任务级编排

轮次级路由决定**用哪个模型**跑这一轮；任务级编排决定**复杂任务怎么执行**。当裁判判定 `smart` 且 `orchestration.mode` 为 `auto`（默认）时，路由器把这一轮交给 Smart 档担任 **CTO**：它制定计划、用插件的 `delegate` 工具把实现委派给 Fast 档 worker 并等待真实结果、逐个审查并迭代——最后由一次独立的验收审计核对它的说法。`fast` 判定永远不会触发这些。

### 为什么是 `delegate` 而不是 `subagent`

Harness 原生的 `subagent` 工具是**异步**的：工具立即返回 `started subagent <name>`，worker 的真实结果稍后以一条 `subagent-settled` 消息到达。编排必须「先审查、再决定下一步」，所以插件事先注册自己的 `delegate` 工具：它调用 subagent 服务并等待 activation 的 `result`，把 worker 的最终输出直接作为工具结果返回。编排期间 `tools/pre-execute` 会拒绝 `subagent`，防止绕开记账。

### 一轮编排是怎么跑的

1. **进入** —— 决策档位是 Smart，**且裁判自己的裁决是 `smart`（或明确回答 `orchestrate: true`）**；`delegate` 工具存在、模式为 `auto`；编排器指令以系统提示词段落注入（SPEC §7.1、§7.2）。
2. **委派** —— CTO 调用 `delegate`，工具在轮内等待 worker 完成；每次调用算一轮，且**在派发时**计数（派发出去的委派已经花掉了预算，这样 `maxRounds` 才是真正的上限）。
3. **审查与迭代** —— worker 以非 `completed` 结束时工具返回错误，推进失败连击；收敛协议要求每次重派都携带结构化的 `## Failure report`（什么失败、在哪、用哪个验收测试复测），重复同一反馈即触发接管（SPEC §7.2.1）。
4. **停止** —— 触顶后 `tools/pre-execute` **直接拒绝** `delegate` 工具、提示词段落切换为「立即收尾」；`agent/turn-stopping` 释放状态。编排是**单轮**的：工具在轮内等待，泄漏的运行会在下一轮开始时清扫。

### 硬上限（由路由器强制执行，而非仅写在提示词里）

| 设置 | 默认值 | 作用 |
|---|---|---|
| `orchestration.maxRounds` | 6 | 每个任务的委派轮数（0–20；0 是历史的「不委派」状态） |
| `orchestration.escalationThreshold` | 2 | **连续**多少轮 worker 失败后，Smart 档自己接管该阶段 |
| `orchestration.maxSpendUsd` | 0（不设闸） | 达到 USD 预算即停止委派，按 `pricing` 表计价 |
| `orchestration.workerLedgerCap` | 20 | 保留用于展示的每 worker 成本行数 |

### 验收审计（安全网，从不是门禁）

硬上限能防止跑飞，防不住 CTO **声称**验收了却其实没核对。因此真正委派过的运行会被审计：确定性检查总是跑（每个派发出去的 worker 都回报了、存在 CTO 总结、没有被上限截断），并在 `orchestration.audit.enabled` 时追加一次小的 Fast 档复核，读取目标、总结与 worker 结果。它**从不阻塞**轮次：LLM 那一半是分离执行的，结论以 `Last audit:` 出现在 `/router status`。

### worker 的模型需要授权

上游把「每 worker 的模型钉定」称为**强制**：worker 若继承父会话的模型，编排中途那已是 Smart，经济学前提直接崩塌。DSH 里这个钉定居于宿主持有的白名单之后（`subagent-model-selection-settings`，默认**关闭**）。`/router allow-workers` 帮你把 Fast 链写进去；白名单开启时 `delegate` 会从 Fast 链挑一条健康路由作为 worker 的 `agentOptions`，未开启时 worker 继承 CTO 的模型，路由器会在 `Worker delegation:` 行里如实说明（SPEC §7.4）。

### 怎么知道它发生了

`/router status` 会显示 `🪄 active (round x/y, esc a/b, fail streak n)`，worker 完成后追加 `Orchestration spend: $X · N/M workers reported`，审计结束后还有 `Last audit: …`。进入编排时还会往对话里写一条路由通知（SPEC §13.1），所以不必去读计数器也能看出这一轮的形态。

### 什么时候不触发

`fast` 裁决；`orchestration.mode: off`（或 `/router orchestrate off`）；组合里没有 `delegate` 工具（例如没有 subagent 服务）；或解析不到 Smart 模型——这些情况下这一轮就只是跑在 Smart 上，没有委派、也没有审计。

## 故障排查

**插件没有出现在「插件」页面，或者找不到设置卡片。** 说明这个 profile 还没声明这个 bundle——用上面的命令装好后重启。卡片还要求插件**以包名挂载**；源码检出式 patch 行（`name: '/path/dist/index.js'`）能给 host 半边，但给不了卡片（见[GUI 配置卡片](#gui-配置卡片)）。想看一个 profile 到底组合出了什么，运行 `dsh --profile web --dump-config | grep -A3 'id: shift-router'` 找对应行。

**安装被拒，提示不兼容。** 你的 DSH 比下界（`>=0.2.0-rc.2`）还旧。先升级 DSH——上面没有上限，不会撞墙。

**模型下拉是空的，或者只有「自定义…」。** 卡片没能读到宿主模型目录，空状态会写明原因。手填的模型照样能路由；如果你期望看到列表，先确认 provider 已在 DSH 里配置好。

**所有轮次都停在同一档，或者裁判像没在工作。** `/router status` 会显示上一次判定和原因。检查 `routing.judge.mode` 以及它的链能不能解析——[docs/MODELS.zh-CN.md](docs/MODELS.zh-CN.md) 里有验证一档的方法。完全没有可用裁判时，路由器是故意放行本轮、跑你自己选的模型。

**worker 跑在了贵的模型上。** worker 钉定在 harness 白名单之后，默认关闭。运行 `/router allow-workers`，再到 `/router status` 里找 `Worker delegation:` 行确认。

**某个 provider 限流了（429）。** 模型进入指数退避冷却，本轮在同一档内换下一个健康模型重试；冷却列表在 `/router status` 里。DSH 0.2.2+ 上失败的步骤不会在同一步内重试，下一步才会换过去（见上面的 GUI 卡片说明）。

## 常见问题

**它到底省了什么？** 日常轮次不再按旗舰价付费，重要的轮次也不再为了省一点钱被降级。裁判每轮做一次小调用来判定；`/router status` 显示上一次判定、原因，以及（配了 `pricing` 表时）本会话若全程走 Smart 会花多少。

**我需要两个 provider 吗？** 不需要。一个 provider 里有便宜模型和强模型就够了。两档共用同一个 provider 时，路由器还会保护热 prompt 缓存（见 [docs/MODELS.zh-CN.md](docs/MODELS.zh-CN.md#两个档用一个-provider-还是两个)）。

**桌面版里能用吗？** 能。兼容门槛是下界，当前与未来的 DSH 代数都能装进。请在应用的「插件」页面里安装，或者在偏好命令行时用 CLI profile（`web`、`tui`、`headless`），见[前置条件](#前置条件)。

**它会改我的 `settings.yaml` 吗？** 不会。配置在插件自己的 `shift-router` settings 命名空间里，用 GUI 卡片或 `/router config` 编辑。只有你自己往 profile 里加 patch 行时，才会用到 patch。

**有数据离开我的部署吗？** 裁判调用走的都是你部署里已有的模型。可选的决策模型模式（`routing.judge.mode: decision`）会调你自己配置的端点，默认关闭。

**它收费吗？** 插件是 MIT 许可证，免费。你付的是自己 provider 的 token 用量——也就是路由器想帮你削减的那笔支出。

**支持哪些 DSH 版本？** `>=0.2.0-rc.2`，没有上限。审过的基线与每一代的说明在 [ROADMAP](ROADMAP.md) 和 [ALIGNMENT](ALIGNMENT.md) 里。

## 热重载

DeepSeek Harness 通过 `@deepseek-ai/cordis-plugin-hmr` 支持热重载，但有两点需要了解：

1. **官方 Web bundle 默认禁用了共享 HMR 行**（`packages/bundle/web-app/cordis.patch.yml` 中是 `- id: hmr, disabled: true`，上游 TODO：「在 Web 的重载生命周期测试通过后重新启用共享 HMR」）。在 profile patch 中重新启用它——这是文档化的覆盖机制：

   ```yaml
   # ~/.dsh/profiles/<name>/cordis.patch.yml
   - id: hmr
     disabled: false
   ```

2. **哪些能热重载、哪些不能**（已对照当前实现实测）：
   - ✅ **配置改动** —— 编辑 profile patch（或 home patch）会以新配置重新执行受影响插件的 `apply()`，无需重启。插件自身配置也通过 settings 命名空间热生效（`/router config set` 与 GUI 卡片本来就不依赖 HMR）。
   - ❌ **模块（代码）改动** —— 当前 HMR 的 accepted 依赖图只覆盖 harness 自身模块；修改外部插件的编译产物（如 `dist/index.js`）在现行版本中不会触发重载，因此代码改动仍需重启。这正是上游 TODO 所指的未经测试的 "reload lifecycle"，不是本插件的局限。
   - ❌ **client 包元数据** —— `dsh.client` manifest 与 `exports["./client"]` 在进程内缓存，新增/修正后必须重启 profile；仅 `dist/client.js` 内容变化可走 client HMR 重建链。

   实践建议：用 `/router config` / 设置面板做配置（始终实时）；改模型就编辑 patch（开启 HMR 后实时）；只有改动插件代码时才需要重启。

## 开发

```sh
npm run build       # tsc（host → dist/）+ tsc client + tsdown（client bundle → dist/client.js）
npm test            # vitest（28 个文件、550 个测试：EV 路由 / 故障转移签名 / 裁判解析与提示词契约 / 裁判来源与可用性阶梯与决策协议 / 编排与阻塞式 delegate / 配置 schema 与迁移 / 遥测 / 路由通知 / release 装配 / 配置注册表与 GUI 表单模型 + 卡片 UX + 模型目录 / 打包安装契约）
npm run typecheck
```

### 端到端测试（无需凭证）

`e2e/` 里有一个假的 LLM 适配器，它注册了一个名叫 `fake` 的 provider，所以整条路由管线不用任何 API key 就能跑通：

```sh
npm run test:e2e
```

该脚本会建一个临时 `DSH_HOME`，把**本检出**作为 bundle 装进派生出的 `headless` profile，用假适配器跑一轮，并断言：

- `ROUTER-E2E: turn ran on fake/fake-smart notice=yes` —— 裁判确实跑了、EV 规则确实升级了、真的切换了上线模型到 Smart 档，并且 `[shift-router]` 路由通知确实进入了模型请求（SPEC §13.1）；
- 在 `e2e/legacy-config-overlay.yml` 下（**对齐前**配置：遗留旋钮处于旧默认值 + 已被移除的 `requireSmartModel` 键）结果相同 —— 覆盖的是**升级路径**，不只是全新安装；
- 在 `e2e/orchestration-overlay.yml` 下结果相同 —— 使用插件的**默认**编排模式（`auto`），并挂载 web 专属的 `subagent-model-selection-settings` 行，即曾经导致启动失败的那个组合；
- `shift-router` settings 命名空间能完成一次写入并读回，且 Host 模型目录确实列出了该部署配置的路由（`e2e/settings-probe.mjs`）；
- **打包产物**安装（`npm pack` → tarball → 第二个 scratch profile）能带着插件启动，浏览器端被提供给 client 模块加载器，且 profile 里**没有**任何 `@deepseek-ai/*` 副本 —— 那里没有 devDependencies，因此「运行时导入了未向消费者声明的包」会在 e2e 失败，而不是在用户机器上失败。

它不会碰你真实的 `DSH_HOME`，跑完自行清理（加 `--keep` 可保留现场）。手工复现：

```sh
DSH_HOME=/tmp/scratch dsh plugin --profile tmp add /path/to/dsh-shift-router
DSH_HOME=/tmp/scratch dsh --profile tmp --patch e2e/overlay.yml "design a migration plan"
```

## 参与贡献

欢迎提 issue 和 pull request。[CONTRIBUTING.md](CONTRIBUTING.md) 负责开发循环、门禁、仓库结构与发布流程。简而言之：`src/` 是 host 半边（纯决策模块 + `index.ts` 里的 DSH 接线），`src/client/` 是浏览器半边（设置卡片），`tests/` 覆盖两者，`e2e/` 启动 scratch profile——包括打包产物。逐模块地图见 [CONTRIBUTING.md § Repository layout](CONTRIBUTING.md#repository-layout)。

安全问题请走 [SECURITY.md](SECURITY.md)，不要发到公开 issue。参与即表示你同意 [Code of Conduct](CODE_OF_CONDUCT.md)。

## 另见

- **[CHANGELOG.md](CHANGELOG.md)** —— 每个版本的变更清单；某个版本改变了路由决策方式时，迁移说明也写在这里。
- **[pi-shift-router](https://github.com/green-dalii/pi-shift-router)** —— 本插件所适配的上游项目：同一套双档架构（LLM 裁判、回退链、指数退避故障转移、任务级编排），面向 `pi-coding-agent`。行为对齐与刻意不对齐之处记录在 [ALIGNMENT.md](ALIGNMENT.md)。
- **[dsh-plugin-dev-skill](https://github.com/green-dalii/dsh-plugin-dev-skill)** —— 开发 DSH 插件的 Agent 技能：工具（`defineTool`）、LLM 适配器、服务、事件、配置与打包，含 Cordis 心智模型与验证清单。本项目遵循它；可在 DSH、Claude Code 或 Codex 中安装。

## 许可证

[MIT](LICENSE) © 2026 green-dalii and contributors.
