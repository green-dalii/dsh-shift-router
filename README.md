**English** · [简体中文](README.zh-CN.md)

<div align="center">

# dsh-shift-router

**A two-tier model router for DeepSeek Harness.** A small LLM Judge reads each prompt and sends the turn to the cheap Fast chain or the strong Smart chain — by expected cost, not by guesswork.

[![npm](https://img.shields.io/npm/v/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![npm downloads](https://img.shields.io/npm/dm/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![npm total downloads](https://img.shields.io/npm/dt/dsh-shift-router?logo=npm)](https://www.npmjs.com/package/dsh-shift-router)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/green-dalii/dsh-shift-router/ci.yml?branch=main&label=CI)](https://github.com/green-dalii/dsh-shift-router/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.0--rc.2-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-green)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-550%20passing-brightgreen)](#development)
[![Coverage](https://img.shields.io/badge/coverage-78.99%25%20lines-yellow)](https://github.com/green-dalii/dsh-shift-router/actions/workflows/ci.yml)
[![DSH plugin](https://img.shields.io/badge/dsh--plugin-✅-green)](https://github.com/topics/dsh-plugin)
[![GitHub stars](https://img.shields.io/github/stars/green-dalii/dsh-shift-router?logo=github)](https://github.com/green-dalii/dsh-shift-router/stargazers)

<br>English is the reference edition. The Simplified Chinese edition is kept in sync.

</div>

Routine turns shouldn't cost flagship money. The turns that matter shouldn't be left to a cheap model.

Before every turn of a top-level agent, a small **LLM Judge** — running on your Fast-tier chain by default (see `routing.judge.mode`) — classifies the user's message as `fast` (routine) or `smart` (consequential). The chosen tier then drives the whole turn: thinking, tool calls, code edits, all through the harness's own `agent/request` pipeline. The Judge only classifies. It never does the work.

```text
🦾 [deepseek-flash]        → fix the failing test
🧭 judging…
🧠 [claude-opus-5.6]       ← "design the auth flow" → upgraded instantly
⚠️ deepseek-flash 429 → cooldown, same-tier failover — retry in 1m
🦾 [qwen4-35b-a3b]         ← next healthy model in the Fast chain
```

*Model names are illustrative — the December 2026 line-up. Your catalog is the source of truth.*

| At a glance | |
|---|---|
| What it does | Sends each turn to a cheap Fast model or a stronger Smart model, by expected cost |
| Built for | People running mixed everyday and hard work on one DeepSeek Harness deployment |
| Supports | DSH `>=0.2.0-rc.2` (no upper bound) · Node `^22.19.0 || >=24.0.0` |
| You need | A DSH profile and a provider offering the models you want routed |
| License | MIT — you pay only your provider usage |
| Upstream | Adapted from [pi-shift-router](https://github.com/green-dalii/pi-shift-router), built for `pi-coding-agent` |

A DSH adaptation of [pi-shift-router](https://github.com/green-dalii/pi-shift-router), forked at its v1.0.0 and realigned through v1.6.0. Per-version status (aligned / adapted / deliberately not ported) is the table in [ROADMAP.md § Upstream alignment](ROADMAP.md#upstream-alignment); the contract is [SPEC.md](SPEC.md).

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Prerequisites](#prerequisites)
- [Install](#install)
- [Managing the plugin](#managing-the-plugin)
- [Configuration](#configuration)
- [Commands](#commands)
- [How it works (DSH integration)](#how-it-works-dsh-integration)
- [Task-level orchestration](#task-level-orchestration)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Hot reload](#hot-reload)
- [Development](#development)
- [Contributing](#contributing)
- [See also](#see-also)
- [License](#license)

## Features

- **Expected-cost routing.** Smart iff `pSmart ≥ θ`, with `θ = 1/reworkPenalty`. The bar is price-independent: the one knob is how badly a wrong downgrade hurts. Upgrades are instant; downgrades need `downgradeMemory` **consecutive** decisive `fast` turns. An unsure verdict is a **hold** — the router keeps its position.
- **A pluggable Judge.** Fast chain by default; `routing.judge.mode` points it at a dedicated chain (`custom`) or a decision model (`decision`). A source that cannot answer falls back to the Fast chain. No usable Judge → the router stops routing and the turn runs on the model you selected.
- **Decision-model mode (Beta).** A typed choice and a probability instead of prose — no reply parsing, no malformed-reply failure class. Measured on this deployment: 1.4–5.7 s per verdict; the tier was fully decided on all four prompts. Only the orchestration signal is graded (0.10–0.83). Set `routing.judge.mode: decision`.
- **Cache-aware routing.** Same-provider tiers divide the decision bar by `sameFamilyPenalty` (default 1.5) and wait out a warm prompt cache. You do not throw away a warm cache to save a little on the next turn.
- **Runtime failover.** 429 / 402 / 5xx / quota / usage-limit / unsupported-model failures cool down exponentially (1m → 4m → 16m → 1h04m → 4h16m → 6h cap; client-side limits start at 16m) and re-resolve the same tier to the next healthy model. Same-turn retry, never cross-tier.
- **Task-level orchestration.** Smart acts as **CTO**: it plans, delegates implementation to Fast workers through the plugin's `delegate` tool, waits for each real result, reviews it, and iterates. Caps are **enforced by the plugin**, not just written in the prompt. The harness-native `subagent` tool returns a launch receipt immediately, so during orchestration it is denied.
- **Cost telemetry.** Per-tier token tracking and an optional USD pricing table. `/router status` shows what this session would have cost on the Smart model.
- **Visible when it acts.** Every tier or model switch writes a `[shift-router] Fast → Smart · …` notice into the transcript. Set `ux.routerLogVerbose` for one notice per judged turn, not just per switch.
- **Zero-config startup.** Every field has a safe default. Nothing happens until you configure tiers; after that, routing follows your settings. Edit them live in the GUI card or with `/router config` — persisted, no restart.

## Quick start

1. **Install the bundle** into a CLI profile — or from the Plugins page in the desktop app:

   ```sh
   dsh plugin --profile web add dsh-shift-router
   ```

2. **Pick two models.** Open the settings card: sidebar **Plugins** → `dsh-shift-router` → the `shift-router` row → *configure*. Set a Fast chain and a Smart chain. Or use `/router config set-fast provider/model` and `/router config set-smart provider/model`.

3. **Run a turn.** `/router status` shows the last decision and why. A switch writes a `[shift-router]` notice into the transcript.

The router does nothing until you configure tiers. After that, it routes every top-level turn.

## Prerequisites

- **DeepSeek Harness 0.2.0-rc.2 or newer.** The gate is a floor: every newer generation loads. Older shells are refused at install — update DSH first.
- **Node.js `^22.19.0 || >=24.0.0`** — the runtime DSH itself needs.
- **A profile.** The CLI commands below target `web`, `tui` or `headless`. The `desktop` profile belongs to the desktop app: install and enable the plugin from the Plugins page of the app instead. The app refuses `dsh plugin --profile desktop add …` on purpose, because it manages that profile itself.
- **At least one provider configured in DSH.** The router only chooses among models your deployment can already call. [docs/MODELS.md](docs/MODELS.md) helps you pick Fast and Smart candidates.

## Install

This package is a DSH **bundle**: its `cordis.patch.yml` inserts the plugin row into any profile that lists it. Every channel below ends in the same `dsh plugin --profile <name> add …`, which forwards to pnpm inside the profile directory. On the desktop app, use the Plugins page (see Prerequisites); the commands below are for CLI profiles — swap `web` for your profile name.

### From npm (recommended)

```sh
dsh plugin --profile web add dsh-shift-router
```

Installs the prebuilt artifact — no build script runs on your machine, so there is nothing to authorize.

### From a tarball

```sh
npm pack      # or download the release tarball
dsh plugin --profile web add ./dsh-shift-router-0.9.2.tgz
```

Prebuilt as well, and the option to reach for when a registry is not available.

### From git

```sh
dsh plugin --profile web add github:green-dalii/dsh-shift-router#v0.9.2
```

A git install fetches **source, not artifacts**, so the package's `prepare` script builds `dist/`. pnpm ≥ 10 refuses a git dependency's `prepare` until you allow it — if the first `add` fails, copy the exact key pnpm prints into the profile's `pnpm-workspace.yaml` and re-run:

```yaml
allowBuilds:
  dsh-shift-router: true
```

> This authorizes the package's code to execute on your machine at install time, outside the agent sandbox. Pin a tag or commit (`…#v0.9.2`, `…#<sha>`) so a later push cannot change what you actually run.

### From a local checkout (development)

```sh
git clone https://github.com/green-dalii/dsh-shift-router.git
cd dsh-shift-router && npm install && npm run build
dsh plugin --profile web add /path/to/dsh-shift-router
```

### Verify the layer landed

```sh
dsh --profile web --dump-config | grep -A3 'id: shift-router'
```

The plugin loads with no configuration at all (every default is safe); tier models come from the settings card (SPEC §12) or from the profile's patch row. Later layers win, and a patch replaces the target row's **whole** `config` value — a row that overrides this one must restate every key it needs (SPEC §10).

## Managing the plugin

### Upgrade

Re-run the install command with the new pin (`dsh plugin --profile <name> add dsh-shift-router@<version>` for npm, `#vX.Y.Z` for git), then restart the profile. Your configuration lives in the `shift-router` settings namespace and carries over; if a release changed the meaning of a key, its [CHANGELOG](CHANGELOG.md) entry says so — check before you roll back across it.

### Uninstall

```sh
dsh plugin --profile <name> remove dsh-shift-router
```

Then restart the profile. The plugin row and its settings-namespace entry go with it; your DSH providers and models are untouched.

### Roll back

Install the previous pin the same way (`dsh-shift-router@0.9.1`, `#v0.9.1`). Keys written by a newer version stay in the settings store, unused by older builds.

## Configuration

Configuration lives in the **`shift-router` settings namespace**: edit it in the GUI (sidebar **Plugins** → `dsh-shift-router` → the `shift-router` row → *configure*), with `/router config` commands, or via the profile patch row. All fields have safe defaults.

Tier models are the only thing you must choose: **[docs/MODELS.md](docs/MODELS.md)** covers how to pick a Fast and a Smart model (the Fast chain also serves the Judge by default), what makes a good fallback, and which models can take images.

| Field | Default | Description |
|-------|---------|-------------|
| `enabled` | `true` | Master switch |
| `tiers.fast.models` | `[]` | Fast-tier chain (`provider/model` + `priority`); also the Judge's default source |
| `tiers.smart.models` | `[]` | Smart-tier chain |
| `routing.mode` | `auto` | `auto`: judge + routing + failover + orchestration; `manual`: no judge, only explicit `/route-force` overrides; `off`: passive model selection (commands and telemetry still work) |
| `routing.initialTier` | `smart` | Tier for a turn the Judge has not judged yet (DSH 0.2.2+ only, SPEC §2.3). `smart` keeps unjudged work off the cheap tier |
| `routing.judgeTimeout` | `5000` | Judge call timeout (ms). `decision` mode floors it at 15000 — measured 1.4–6.6 s per decision verdict |
| `routing.judgeMaxTokens` | `4000` | Max output tokens for one Judge call |
| `routing.judgePromptCap` | `6000` | Max prompt characters sent to the Judge (bounds Judge cost) |
| `routing.judge.mode` | `fast-chain` | Verdict source: `fast-chain` (the Fast chain), `custom` (`routing.judge.models`), `decision` (a decision model). A `models` list with no `mode` migrates to `custom`; an unknown value falls back to `fast-chain` and is logged |
| `routing.judge.models` | `[]` | Dedicated Judge chain for `custom` (`provider/model` + `priority`, priority ascending). Never substituted with a cheaper model — an unusable chain falls back to the Fast chain |
| `routing.judge.decision.baseUrl` | `''` | Decision-model base URL; `/v1/systemone` is appended. Empty = not configured |
| `routing.judge.decision.model` | `jev-latest` | Model requested from a decision endpoint. The response reports the resolved id; a change is logged, so the alias stays observable |
| `routing.judge.decision.apiKeyRef` | `''` | Credential name for this endpoint's key, resolved through the harness credential seam **on every call** (a rotated key reaches the next judgement). Empty = ambient auth |
| `routing.economics.reworkPenalty` | `3` | **R** — how many price-deltas a wrong downgrade costs. Smart iff `pSmart ≥ θ`, `θ = 1/R`: higher R → lower θ → stickier on Smart |
| `routing.economics.downgradeMemory` | `2` | Consecutive decisive `fast` turns required before Smart → Fast (a hold or a `smart` verdict resets the streak) |
| `routing.economics.mode` | *(unset)* | Named gear preset, authoritative over `reworkPenalty`: `eco` (R=2, θ=0.5) / `default` (R=3, θ≈0.33) / `sport` (R=5, θ=0.2) |
| `routing.window.size` | `5` | Decision-memory window size |
| `routing.window.threshold` | *(unset)* | **Legacy** raw-θ override. The pre-EV default `0.6` is inert; only a different value is honoured (and flagged `⚠ legacy` in `/router status`) |
| `routing.window.minConfidence` | `0.5` | Verdicts below this are a **hold** (never a switch, never a streak entry) |
| `routing.cacheAware.enabled` | `true` | Same-provider cache protection |
| `routing.cacheAware.sameFamilyPenalty` | `1.5` | Divisor applied to θ when both tiers share a provider — a smaller bar means fewer downgrades, so the warm prompt cache survives longer |
| `routing.cacheAware.idleBoundaryMs` | `300000` | Idle gap before a warm cache is considered cold |
| `routing.cacheAware.sameFamilyThreshold` | *(unset)* | **Legacy** sentinel. The pre-EV default `0.9` is inert; a different value implies `sameFamilyPenalty = 3.0` |
| `orchestration.mode` | `auto` | `auto`: complex → Smart CTO; `off`: plain two-tier routing |
| `orchestration.maxRounds` | `6` | Delegate→review rounds hard cap (**enforced**: each `delegate` call counts one round at dispatch; at the cap the `delegate` tool is denied). Range 0–20; the legacy default 3 migrates to 6 on load |
| `orchestration.escalationThreshold` | `2` | **Consecutive** worker failures that count as one escalation; a successful worker result resets the streak. At the cap Smart must take over and `delegate` is denied (**enforced**) |
| `orchestration.maxSpendUsd` | `0` | Hard budget for one orchestrated task, in USD; `0` disables it. Part of `capHit`, so reaching it denies further delegation. Needs a `pricing` entry to be meaningful |
| `orchestration.workerLedgerCap` | `20` | Per-worker cost rows kept for the status report (oldest dropped). The task total is authoritative and unaffected |
| `orchestration.audit.enabled` | `true` | After a run that actually delegated, audit the acceptance claim: every worker reported, a CTO summary exists, and (one small Fast-tier call) the claim is grounded in the worker results |
| `orchestration.audit.timeoutMs` | `5000` | Auditor call budget. The free deterministic checks always run |
| `orchestration.audit.promptCap` | `6000` | Character cap for the auditor prompt — the cost bound, and the cap that bounds how much worker evidence is kept |
| `failover.baseMs` | `60000` | Cooldown base delay for 5xx failures (1m) |
| `failover.maxMs` | `21600000` | Hard cap on the backoff ladder (6h) |
| `failover.startAttempts4xx` | `3` | 4xx (429/402/quota) failures start at this attempt (16m); client limits usually outlive server blips |
| `telemetry.callLogCap` | `1000` | Max per-message attribution records kept for baseline cost computation |
| `ux.routerLogVerbose` | `false` | Print router decisions to the plugin's `ctx.logger`, **and** emit a route notice on every judged turn (including a hold; a *release* — no Judge at all — notices once per session). Stock DSH profiles register **no log exporter**, so log lines are visible only where a deployment mounts one — the notice and `/router status` always work |
| `ux.promptSectionOrder` | `150` | Sort position of the orchestrator system-prompt section. DSH allocates prompt order centrally (`SECTION_ORDERS`) and reserves no slot for third-party sections, so this is a setting, not a constant |
| `pricing` | `[]` | Optional `{provider, model, input, output, cacheRead?, cacheWrite?}` USD-per-1M-token table for cost telemetry |

> All numeric fields are range-validated by the schema (e.g. `window.minConfidence` must be in [0,1], `window.size` a positive integer); invalid values are rejected at load / on `set`, never silently accepted.

> **Upgrading from v0.5.0:** routing decisions change immediately with no config edit — the decision rule went from counting window votes to weighing expected cost, and two legacy knobs changed meaning. See [SPEC.md §15](SPEC.md#15-migration-and-removals-v050--v060) and the `[0.6.0]` section of [CHANGELOG.md](CHANGELOG.md).

### GUI configuration card

The package ships a browser-side (client) module that registers a **"Shift-Router"** card in the GUI settings page:

- **Where (DSH 0.2.0-rc.2+)**: the sidebar **Plugins** page → the `dsh-shift-router` card → the `shift-router` row → its configure control. The full form also sits on the bundle's own page, so either route reaches it. The card registers into `plugins.row.config` (keyed `dsh-shift-router#shift-router`) and `plugins.bundle.config` (keyed `dsh-shift-router`), both declared by the official `dsh-client-ui-plugin-manager` (unchanged through 0.2.1-rc.2); the settings transport is `ctx.configForms`.
- **Where (up to 0.1.5-rc.x)**: Settings → Built-in plugins → the configurable tab, where the card occupies the keyed `settings.plugin.item` cell (`key: 'shift-router'`) and the transport is `ctx.settingsScope`. Each generation declares exactly one of the three slots, so the registrations for the other generation stay inert.
- **Supported DSH range**: `engines.dsh = ">=0.2.0-rc.2"` — a **floor, not a ceiling**. Since 0.2.1 that field alone decides compatibility (`engines.dsh` wins and `peerDependencies` no longer gate); the unit gate runs the upstream evaluator itself and asserts the **property** — every generation from the floor on is admitted — so a new DSH release needs no new plugin build, see `tests/engines-dsh-compat.test.ts`. The card adapts by probing what the host offers rather than matching a version, so an un-audited host degrades one control instead of refusing the whole plugin.
- **Two model-selection carriers, one artifact.** DSH 0.2.0/0.2.1 let a plugin replace the wire model in `agent/request`; 0.2.2 snapshots a step's provider/model *before* `agent/pre-step` and rejects a later change. The plugin probes the agent's shape and uses whichever contract the host offers — no version check, no second build.
- **What changes on 0.2.2+.** There the router has to write its choice through `agent.model.select()` before step preparation, and the only public point that early is the synchronous inbox insertion. So a **single-turn chat runs on the tier chosen before the prompt was read**; the Judge's verdict steers the *next* step. `/route-force` is still exact, and multi-step tool turns still get judged routing on every step after the first. `routing.initialTier` (default `smart`) sets that unjudged first turn. SPEC §2.3 states the full contract; ALIGNMENT §R18 records the diagnosis.
- **Failover degrades on 0.2.2+.** A failed step is not retried on another model in the same step (its selection is already frozen); the failure is reported and the *next* step moves to a healthy model of the same tier (SPEC §8.5).
- **What you edit**: every scalar leaf field (booleans, numbers, enums) **plus the model chains** — both tiers and a dedicated Judge chain — grouped into seven sections (General / Models / Routing / Orchestration / Failover / Telemetry / Logs & UX), with Judge / Judge source / Decision window / Cache-aware sub-groups under Routing.
- **How the controls behave**: a control appears only when it is relevant (pick a Judge source and only that source settings show), and no dropdown ever shows a raw config token. Scalar fields use the compact settings-row pattern — label and hint on the left, control right-aligned on the same line — so each field is one tight row.
- **Model lists**: controls carry the host design tokens (toggle switches that read well in light and dark themes, styled selects, unit suffixes like `ms`). Chains edit as ordered rows: the first available model wins, the rest are its fallbacks. Provider/model dropdowns load from **DSH runtime model catalog** (`llm.models`) — only providers with a currently advertised model list appear, nothing is hardcoded, and Custom… covers values outside the catalog. Staged saving, per-field reset to default, and override markers work like the official cards.
- **Boundary**: only `pricing` (the optional USD cost table) stays with `/router config` and the profile patch; the model chains — both tiers and the Judge's — are editable in the card.
- **Build**: `npm run build` emits both the host artifact (`dist/index.js`) and the client bundle (`dist/client.js`). The client module is discovered through the `dsh.client` manifest by `dsh-client-modules`, which requires the plugin to be mounted **by package name (`dsh-shift-router`)** — a source-checkout patch (`name: '/path/dist/index.js'`) does not serve the card.

#### Legacy harnesses only: the Web settings whitelist (≤ 0.1.0-rc.x)

Harness builds up to **0.1.0-rc.x** filtered a third-party settings namespace out of the browser's `settings.describe` response unless it appeared in `WEB_SETTINGS_NAMESPACES` — which is why `scripts/expose-gui-settings.mjs` exists: it patches the profile's installed `dsh-host-apiproxy` (idempotent; re-run after a dependency upgrade). From **0.1.5-rc.2**, this project's baseline, that package and its whitelist are **gone** and the namespace is exposed natively, so the script reports "not needed" and exits 0. It is not part of the published package (`files`), so it is only reachable from a source checkout.

## Commands

| Command | Effect |
|---------|--------|
| `/router` | Compact status |
| `/router status` / `/router stats` | Full status: gear (R → θ), tiers, decision window (holds shown as `h`), the last decision and *why*, the model that actually ran vs the router's intent, worker delegation (`Worker delegation:`), transitions, cooldowns, tokens, cost telemetry |
| `/router on` / `/router off` | Enable / disable (session-scoped) |
| `/router verbose` / `/router log` | Toggle verbose router logging |
| `/router orchestrate auto\|off` | Orchestration mode |
| `/router allow-workers [on\|off]` | Authorize this plugin's Fast-tier routes in the harness `subagent-model-selection-settings` allowlist, so workers can be pinned to Fast (`off` revokes, keeping the routes). Reports exactly what it wrote, or why it could not |
| `/router eco` / `/router default` / `/router sport` | Gear presets: set `routing.economics.mode` (persisted) — cheaper ↔ stickier on Smart |
| `/router config` | Interactive editor: numbered field list with current values + available providers + usage |
| `/router config get <N\|path>` | Show one field's current value, e.g. `get 4` or `get routing.judgeTimeout` |
| `/router config set <N\|path> <value>` | Set one field (persisted), e.g. `set 4 8000`, `set tiers.fast.models [...]` (JSON values auto-parsed) |
| `/router config unset <N\|path>` | Clear a user override — the field reverts to its composition default |
| `/router config diff` | List the overrides the user layer currently holds |
| `/router config set-fast <provider/model>` | Replace the Fast tier chain with one model |
| `/router config set-smart <provider/model>` | Replace the Smart tier chain with one model |
| `/router config reset` | Restore the composition default |
| `/route-force <fast\|smart\|auto\|provider/model>` | Force the next turn to a tier/model (one-shot) |

## How it works (DSH integration)

The mechanism-by-mechanism mapping is normative and lives in [SPEC.md §1.1](SPEC.md#11-dsh-integration-map). Two things are worth stating here because they are *not* in that table:

- **Throughput is deliberately absent.** DSH renders `tok/s` natively (chat footer, trajectory panel) from decode time; the router owns routing decisions and spend, not rate display.
- **Subagents are never routed.** Workers spawned by the `subagent` tool carry `session.header.origin === 'subagent'` and keep their pinned model; the router drives top-level agent turns only.

## Task-level orchestration

Turn-level routing decides *which model* runs a turn. Task-level orchestration decides *how a complex task is executed*. When the Judge says `smart` and `orchestration.mode` is `auto` (the default), the router hands the turn to the Smart tier as a **CTO**: it plans, delegates implementation to Fast workers through the plugin's `delegate` tool, waits for each real result, reviews it, and iterates — then an independent acceptance audit checks the claim. A `fast` verdict never triggers any of this.

### Why `delegate`, not `subagent`

The harness `subagent` tool is **asynchronous**: it returns `started subagent <name>` immediately and delivers the worker's real output later as a `subagent-settled` message. An orchestration loop must review a worker before deciding the next step, so the plugin registers its own `delegate` tool: it calls the subagent service, waits on the activation's `result`, and returns the worker's final output as the tool result. While orchestrating, `tools/pre-execute` denies `subagent` so the accounting cannot be bypassed.

### How an orchestrated turn runs

1. **Enter** — the decision tier is Smart **and the Judge's own verdict is `smart` (or it explicitly answered `orchestrate: true`)**; the `delegate` tool is present and the mode is `auto`; the orchestrator instruction is injected as a system-prompt section (SPEC §7.1, §7.2).
2. **Delegate** — the CTO calls `delegate`, which waits for the worker inside the turn; each call is one round, counted at **dispatch** (a dispatched delegation has already spent budget, so this keeps `maxRounds` a true ceiling).
3. **Review and iterate** — a worker that ends with a non-`completed` stop reason comes back as a tool error and advances the failure streak, and the convergence protocol requires every re-delegation to carry a structured `## Failure report` (what failed, where, which acceptance test re-checks it); repeating the same feedback triggers takeover (SPEC §7.2.1).
4. **Stop** — at the cap the `delegate` tool is **denied** at `tools/pre-execute` and the prompt section becomes a wrap-up notice; `agent/turn-stopping` releases the state. Orchestration is single-turn: the tool waits inside the turn, and a leaked run is swept at the next turn's start.

### Hard caps (enforced, not prompted)

| Setting | Default | Effect |
|---|---|---|
| `orchestration.maxRounds` | 6 | delegations per task (0–20; `0` is the historical "no delegation" state) |
| `orchestration.escalationThreshold` | 2 | **consecutive** worker failures before the Smart agent takes that phase over itself |
| `orchestration.maxSpendUsd` | 0 (no guard) | stop delegating at a USD budget, priced from the `pricing` table |
| `orchestration.workerLedgerCap` | 20 | per-worker cost rows kept for display |

### The acceptance audit (a safety net, never a gate)

Caps stop a run from flying away; they cannot stop a CTO from *claiming* acceptance it never verified. A run that actually delegated is therefore audited: deterministic checks always run (every dispatched worker reported, a CTO summary exists, no cap ended the run), and — when `orchestration.audit.enabled` — one small Fast-tier review reads the goal, the summary and the worker results. It never blocks a turn: the LLM half runs detached and its verdict appears as `Last audit:` in `/router status`.

### Worker models need authorization

Upstream calls the per-worker model pin **mandatory**: a worker that inherits the parent's model runs on Smart mid-orchestration, which collapses the economics. In DSH that pin sits behind the harness's own allowlist (`subagent-model-selection-settings`, default **off**). `/router allow-workers` writes the Fast chain into it for you; when the allowlist is enabled, `delegate` picks a healthy Fast route for the worker's `agentOptions`; when it is not, the worker inherits the CTO's model and the router says so in a `Worker delegation:` line (SPEC §7.4).

### How to tell it happened

`/router status` shows `🪄 active (round x/y, esc a/b, fail streak n)`, then `Orchestration spend: $X · N/M workers reported` once workers settle, and `Last audit: …` after the audit settles. Entry also writes a route notice into the transcript (SPEC §13.1), so the shape of the turn is visible without reading counters.

### When it does not engage

A `fast` verdict; `orchestration.mode: off` (or `/router orchestrate off`); the `delegate` tool absent from the composition (for example, no subagent service); or no Smart model resolvable — in which case the turn runs on Smart without delegation or audit.

## Troubleshooting

**The plugin does not show up in Plugins, or there is no settings card.** The profile does not list the bundle yet — install it with one of the commands above and restart. The card also needs the plugin mounted **by package name**; a source-checkout patch row (`name: '/path/dist/index.js'`) serves the host half but no card (see [GUI configuration card](#gui-configuration-card)). To see what a profile composed, run `dsh --profile web --dump-config | grep -A3 'id: shift-router'` and look for the row.

**Install is refused as incompatible.** Your DSH is older than the floor (`>=0.2.0-rc.2`). Update DSH first; there is no upper bound to bump into.

**The model dropdowns are empty, or show only Custom…** The card could not read the host model catalog, and the empty state says why. Models you type by hand still route normally — check the provider is configured in DSH if you expected a list.

**Everything stays on one tier, or the Judge seems silent.** `/router status` shows the last decision and why. Check `routing.judge.mode` and that its chain resolves — [docs/MODELS.md](docs/MODELS.md) shows how to verify a tier. With no usable Judge the router releases the turn to your own model on purpose.

**Workers run on the expensive model.** Worker pinning sits behind the harness allowlist, off by default. Run `/router allow-workers` and look for the `Worker delegation:` line in `/router status`.

**A provider rate-limited a turn (429).** The model goes into exponential-backoff cooldown and the turn retries on the next healthy model of the same tier; `/router status` lists the cooldowns. On DSH 0.2.2+ a failed step is not retried inside the same step — the next step moves (see the GUI card notes above).

## FAQ

**What does it actually save?** Routine turns stop paying flagship prices, and the turns that matter stop being downgraded to save a little. The Judge makes one small call per turn to decide; `/router status` shows the last decision, the reason, and — with the optional `pricing` table — what the session would have cost on Smart.

**Do I need two providers?** No. One provider with a cheap model and a strong model works. When both tiers share a provider the router also protects the warm prompt cache (see [docs/MODELS.md](docs/MODELS.md#one-provider-or-two)).

**Does it work in the desktop app?** Yes. The compatibility gate is a floor, so current and future DSH generations load. Install from the Plugins page of the app, or use a CLI profile (`web`, `tui`, `headless`) when you prefer commands (see [Prerequisites](#prerequisites)).

**Will it edit my `settings.yaml`?** No. Configuration lives in its own `shift-router` settings namespace, editable in the GUI card or with `/router config`. A profile patch row is used only if you add one yourself.

**Does anything leave my deployment?** Judge calls go to the models in your own deployment. The optional decision-model mode talks to an endpoint you configure yourself; it is off by default.

**What does it cost?** The plugin is MIT-licensed and free. You pay your provider for the tokens your turns actually use — that is the spend the router tries to cut.

**Which DSH versions are supported?** `>=0.2.0-rc.2`, with no upper bound. The audited baseline and per-generation notes are in [ROADMAP](ROADMAP.md) and [ALIGNMENT](ALIGNMENT.md).

## Hot reload

DeepSeek Harness supports hot reload through `@deepseek-ai/cordis-plugin-hmr`, but two things are worth knowing:

1. **The official Web bundle ships the shared HMR row disabled** (`packages/bundle/web-app/cordis.patch.yml` has `- id: hmr, disabled: true`, upstream TODO: "Re-enable shared HMR for Web after its reload lifecycle is tested"). Re-enable it in your profile patch — this is the documented override mechanism:

   ```yaml
   # ~/.dsh/profiles/<name>/cordis.patch.yml
   - id: hmr
     disabled: false
   ```

2. **What hot-reloads and what doesn't** (verified against the current implementation):
   - ✅ **Configuration changes** — editing this profile patch (or the home patch) re-runs the affected plugin's `apply()` with the new config, no restart. The plugin's own config is also hot through the settings namespace (`/router config set` and the GUI card apply live without HMR at all).
   - ❌ **Module (code) changes** — the HMR accepted-dependency graph currently covers the harness's own modules only; editing an external plugin's compiled files (e.g. `dist/index.js`) does not trigger a reload in the current release, so code changes still require a restart. This is the untested "reload lifecycle" the upstream TODO refers to, not a limitation of this plugin.
   - ❌ **Client package metadata** — the `dsh.client` manifest and `exports["./client"]` are cached in-process; adding/fixing them requires a profile restart (only `dist/client.js` content changes ride the client HMR rebuild chain).

   In practice: configure with `/router config` / the settings panel (always live), switch models by editing the patch (live once HMR is on), and restart only when you change plugin code.

## Development

```sh
npm run build       # tsc (host → dist/) + tsc client + tsdown (client bundle → dist/client.js)
npm test            # vitest (550 tests across 28 files: EV routing / failover signatures / judge parsing + prompt contract / judge sources + the availability ladder + the decision protocol / orchestration + blocking delegate / config schema + migration / telemetry / route notices / release wiring / config registries + GUI form model + card UX + model catalog / packaged-install contract)
npm run typecheck
```

### End-to-end test (no credentials)

`e2e/` contains a fake LLM adapter that registers the `fake` provider, so the whole routing pipeline can be exercised without any API key:

```sh
npm run test:e2e
```

That builds a throwaway `DSH_HOME`, installs **this checkout** as a bundle into a derived `headless` profile, runs one turn through the fake adapter, and asserts:

- `ROUTER-E2E: turn ran on fake/fake-smart notice=yes` — the Judge ran, the EV rule escalated, the wire model was actually switched to the Smart tier, and the `[shift-router]` route notice reached the model request (SPEC §13.1);
- the same outcome under `e2e/legacy-config-overlay.yml`, a profile patched with the **pre-alignment** config (the legacy knobs at their old defaults plus the removed `requireSmartModel` key) — i.e. the upgrade path, not just a fresh install;
- the same outcome under `e2e/orchestration-overlay.yml`, which uses the plugin's **default** orchestration mode (`auto`) and mounts the web-only `subagent-model-selection-settings` row beside it — the composition that once aborted the boot;
- the `shift-router` settings namespace round-trips a write, and the Host model catalog advertises the deployment's configured routes (`e2e/settings-probe.mjs`);
- a **packed** install (`npm pack` → tarball → second scratch profile) boots with the plugin loaded, its browser half offered to the client module loader, and no `@deepseek-ai/*` copy installed into the profile — devDependencies are absent there, so a runtime import that is not declared for the consumer fails in the e2e instead of in a user's install.

It never touches your real `DSH_HOME` and cleans up after itself (`--keep` to inspect). To run the same thing by hand, install the bundle into a scratch profile and apply the overlay:

```sh
DSH_HOME=/tmp/scratch dsh plugin --profile tmp add /path/to/dsh-shift-router
DSH_HOME=/tmp/scratch dsh --profile tmp --patch e2e/overlay.yml "design a migration plan"
```

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) owns the dev loop, the gates, the repository layout, and the release process. In short: `src/` is the host half (pure decision modules plus DSH wiring in `index.ts`), `src/client/` is the browser half (the settings card), `tests/` covers both, and `e2e/` boots scratch profiles — including the packed artifact. The module-by-module map is [CONTRIBUTING.md § Repository layout](CONTRIBUTING.md#repository-layout).

Security reports go through [SECURITY.md](SECURITY.md), not the public issue tracker. By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## See also

- **[CHANGELOG.md](CHANGELOG.md)** — what changed in each release, including the migration notes when a release changes how routing decides.
- **[pi-shift-router](https://github.com/green-dalii/pi-shift-router)** — the upstream project this plugin is adapted from: the same two-tier architecture (LLM Judge, fallback chains, exponential-backoff failover, task-level orchestration) for `pi-coding-agent`. Behavior parity and the deliberate divergences are tracked in [ALIGNMENT.md](ALIGNMENT.md).
- **[dsh-plugin-dev-skill](https://github.com/green-dalii/dsh-plugin-dev-skill)** — the agent skill for building DSH plugins: tools (`defineTool`), LLM adapters, services, events, config and packaging, with the Cordis mental model and a verification checklist. This project follows it; install it in DSH, Claude Code or Codex.

## License

[MIT](LICENSE) © 2026 green-dalii and contributors.
