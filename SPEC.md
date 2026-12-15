# dsh-shift-router — Specification

> The normative contract for the DeepSeek Harness adaptation of
> [pi-shift-router](https://github.com/green-dalii/pi-shift-router).
> Implementation, tests, docs and the GUI surface all derive from this file.
>
> **Upstream alignment baseline: `pi-shift-router` v1.6.0** (`69ffb34`, 2026-09-18).
> Sections that intentionally diverge from upstream state the DSH reason inline.

---

## 0. Scope and non-goals

`dsh-shift-router` is a **decision layer**: it classifies each turn, picks the
tier, owns model selection while enabled, fails over to healthy models inside
the owning tier, and accounts for spend. It is not a presentation layer and not
a transport layer.

**Non-goals** (unchanged from upstream SPEC §0 and the project ROADMAP):

- 3-tier routing — execution vs judgment is the only meaningful axis.
- Keyword / regex / heuristic classification — the LLM Judge is the sole
  classifier. Regex appears **only** to parse the Judge's reply and to detect
  provider failure signatures.
- USD budget cap as a product feature (spend is telemetry; the orchestration
  *cap* is a loop guard, not a billing feature).
- Heuristic Judge fallback — the Judge either returns a verdict or the router stops routing (rung 3, §6.3).
- Cross-session persistent routing state — state is per-agent, in-memory.
- Local ML / ONNX inference.
- Runtime npm dependencies beyond the harness's own packages.

---

## 1. Architecture

### 1.1 DSH integration map

| Responsibility | Mechanism |
|---|---|
| Per-turn classification | `agent/pre-step` waterfall (`step === 1`), top-level agents only |
| Wire-model selection (`carrier: request`) | `agent/request` waterfall (returns a replaced `LlmCallConfig`) — §2.2 |
| Wire-model selection (`carrier: select`) | `agent/inbox/inserted` (synchronous pre-set) + `agent.model.select()` (correction) — §2.3 |
| Carrier probe | `typeof agent.model?.select === 'function'`, never a version string — §2.3 |
| Runtime failover | `agent/request-error` waterfall (cooldown + `{ kind: 'retry' }`) |
| Turn teardown | `agent/turn-stopping` serial event |
| Orchestration caps | `tools/pre-execute` (`{ kind: 'deny' }`) + `tools/result` |
| Worker delegation | `ctx.subagents.startActivation()` (optional service, caller delivery, awaited result) — §7.6 |
| Delegate tool | `ctx.tools.register()` — registered only while the subagent service is attached |
| Orchestrator instruction | `ctx.systemPrompt.section()` + `ctx.systemPrompt.variable()` |
| Telemetry | `session/event` (`assistant/message`, `assistant/chunk`) |
| Judge LLM call | `ctx.llm.stream()` |
| Configuration | `shift-router` settings namespace + `cordis.patch.yml` |
| Commands / GUI | `ctx.commands.register()`, client card in `plugins.row.config` / `plugins.bundle.config` (0.2.0-rc.2+, audited through 0.2.1-rc.2) or `settings.plugin.item` (≤0.1.5-rc.x) — §12.1 |
| Optional capabilities | `ctx.get()` probe / `ctx.inject()` subscription — **never** a bare `ctx.<name>` read (§1.4, §7.4) |

### 1.2 Routable agents

Only **top-level** agents are routed: `session.header.origin !== 'subagent'`
and `delegationDepth === 0`. Subagent workers keep the model the harness
assigned them; the router must never re-route a worker.

### 1.3 Terminology

- **step** — one model request plus its tool calls.
- **turn** — 0..n steps, ending when no tool call is outstanding.
- **tier** — `fast` (engineer / execution driver) or `smart` (CTO / judgment driver).
- **decisive** — a Judge verdict whose confidence passes `minConfidence` and
  whose source is the LLM (not a fallback).
- **hold** — a verdict arrived but is too weak to act on: the router keeps the
  current tier **and** the wire (§2 step 3).
- **release** — no verdict arrived at all: the router stops owning the turn and
  gives the wire back to the session's own model (§2 step 2, §6.3).

### 1.4 Cordis plugin invariants

Non-negotiable rules for this plugin's code. Each one has a regression in the
suite, because each one has already been violated once in a way that cost a real
user a boot.

1. **Declare what you need.** Every service read as `ctx.<name>` must appear in
   `export const inject`. A Cordis context is a proxy whose `get` trap throws
   `cannot get property "<name>" without inject` for anything undeclared that is
   not provided *at that moment*.
2. **Probe what is optional.** An optional service is read with
   `ctx.get('<name>')` (returns `undefined` when no provider is ACTIVE) or
   subscribed to with `ctx.inject([...], cb)` (fires when it attaches, disposes
   when it leaves). A structural cast (`ctx as unknown as {…}`) silences
   TypeScript but not the proxy trap — and because the read happens inside
   `apply`, the throw fails the plugin fiber and aborts the whole plugin tree.
3. **Never guess a platform constant.** `ctx.systemPrompt.getSectionOrder(name)`
   returns `undefined` for any name outside the platform's `SECTION_ORDERS`, and
   `section()` throws on a non-finite order — the same boot-abort class. A value
   the platform does not own is configuration, not a literal.
4. **Loadability is not optional.** An optional capability may change behaviour;
   it must never change whether the plugin loads.

### 1.5 Pinned SDK baseline

The plugin builds against the **same SDK the harness runs**, and the pins are a
contract, not a convenience:

| Package | Pin | Runtime |
|---|---|---|
| `@deepseek-ai/cordis` | `4.0.2` | 4.0.2 |
| `@deepseek-ai/dsh-{agent,commands,llm,session,settings,system-prompt,tools}` | `0.1.5-rc.2` | 0.1.5-rc.2 |
| `@deepseek-ai/schemastery` | `^3.18.2` | 3.18.2 |
| `@deepseek-ai/dsh-client-{locale,store,ui-settings,ui-slots,ui-renderer}` | `^0.1.5-rc.2` | browser roster |
| `@deepseek-ai/dsh-api-{remotes,session-controller}`, `dsh-client-connection` | `^0.1.5-rc.2` | type-only in the client half; the browser gets them from the platform seed |
| `@deepseek-ai/dsh-client-ui-settings-plugins` | `^0.1.5-rc.2` | type-only (declares the card's slot contract) |
| `@deepseek-ai/dsh-tool-subagent` | `^0.1.5-rc.2` | type-only |

The five packages the browser module loader must answer are listed once, in
`package.json`'s `dsh.client.inject`: `dsh-client-connection`, `dsh-client-locale`,
`dsh-client-ui-renderer`, `dsh-client-ui-settings`, `dsh-api-remotes`.

A plugin is type-checked against its own dependency tree but **executes against
the harness's**. Any gap between the two is a defect that no amount of green
local gates can see, so a baseline bump is part of the release process whenever
the target harness moves. Two consequences worth stating:

- **How a harness package is declared** (SPEC-level rule; rationale in
  ALIGNMENT §R10). A package the harness provides is a **`peerDependency`**,
  never a runtime `dependency`: the consumer must end up with exactly one
  instance. Shipping a private copy means the plugin and the host can hold two
  different module instances of the same SDK — the `createUserMessage` /
  `BlockAssembler` values this plugin imports would then come from the copy
  rather than from the host that consumes them.

  | Declared as | What goes there | Why |
  |---|---|---|
  | `peerDependencies` | every harness package the **compiled output requires at runtime**: `@deepseek-ai/cordis` (`^4.0.2`), `@deepseek-ai/dsh-llm` (`>=0.1.5-rc.2 <0.2.0`), `@deepseek-ai/schemastery` (`^3.18.2`) | the consumer supplies it, exactly once |
  | `devDependencies` | every other `@deepseek-ai/*` import — the type-only host contracts, the client roster, the test-only packages | compile-time contracts; not required at runtime |
  | `dsh.client.inject` | the browser packages the module loader must answer | the client bundle `require()`s platform seed words (§12.2) |

  The peer range is deliberately **tighter** than the community checker's
  constant (`>=0.1.2-rc.1 <0.2.0 || …`), which would admit harnesses older than
  the API this build uses; the divergence is recorded in ALIGNMENT §R10.
- Runtime **value** imports from these packages are load-bearing
  (`settingsNamespace` used to be one); a rename upstream breaks the plugin at
  boot, not at compile time.
- The client half's contracts are imported from the package that declares them —
  `ctx.slots` from `dsh-client-ui-renderer/client`, the card's slots from
  `dsh-client-ui-plugin-manager/client`, the shared form types
  (`ConfigForm` / `ConfigFormSnapshot`) from `dsh-client-ui-settings/client` —
  **type-only** where only types are needed, and never re-spelled locally
  (§12.1). The one historical exception is `src/client/legacy-slot.ts`, which
  restates the ≤0.1.5-rc.x cell because that release cannot be installed beside
  the 0.2.0 packages in one tree; its kind and scope are copied from that
  declarer and pinned by test. `dsh-client-runtime` does **not** exist at this
  baseline.
- **The devDependency generation equals the target runtime generation.** A
  verification profile whose scope differs from the maintainer's shell proves
  nothing (ALIGNMENT §R14.3, §R15.5).

---

## 2. Decision pipeline

`processRoute(judgeResult, state, config, modelAvailable, now)` returns:

```ts
interface RouteDecision {
  switchTo: ResolvedModel | null
  action: 'upgrade' | 'downgrade' | 'stay' | 'manual'
  decisionTier: Tier   // the tier this turn runs at, after EV + hold + manual
  held: boolean        // no usable verdict; the router did not act on one
  released: boolean    // …and it also let the wire through (no Judge at all)
}
```

Order of evaluation:

1. **Manual override** — `/route-force` wins. `action = 'manual'`, and
   `decisionTier` is the override's tier if one was named, else the forced
   model's **owning** tier (`findTierForModel`), else the current tier. It is
   never taken from the raw verdict: `/route-force <provider/model>` while the
   Judge says `smart` must not report `decisionTier: 'smart'`, or an
   orchestration turn could start on a user-pinned model (§7.1).
2. **No Judge at all** — `judgeResult.source === 'fallback'` is the ladder's
   rung 3 (§6.3), and the router **releases** the turn: `planNoJudge()` returns
   `decisionTier = state.currentTier`, `held = true`, `released = true`,
   `switchTo = null`, `action = 'stay'`. `agent/request` then passes the
   incoming config through untouched — the turn runs on the session's own
   selected model, which is what "as if the plugin were not installed" means;
   no switch is applied and none is resolved either, not even the first-turn
   initial resolution. Orchestration never starts on a released turn (§7.1).
   The turn still pushes a **hold entry** (`hold: true`) to the window: it
   carries no verdict, so it counts toward no downgrade streak and lets no
   earlier fast streak survive (§4).
   *Rationale: "With no Judge there is no router." A hold is a routing decision
   taken without evidence, and it is sticky — after an upgrade it keeps the
   Smart model for the rest of the session on a verdict that has stopped
   arriving. Treating an outage as a decisive `fast` verdict would instead
   downgrade a smart session after two outages. Release is the neutral answer;
   it is deliberately not a silent downgrade, because the wire sees the user's
   own model rather than a tier the router chose.*
3. **EV decision** (§3) — compute `pSmart` and `θ_eff`. A verdict whose raw
   `confidence` is below `window.minConfidence` is a **hold**, not a release:
   `decisionTier = state.currentTier`, `held = true`, `released = false`,
   `switchTo = null`, `action = 'stay'`. A verdict did arrive — it is merely too
   weak to act on — so the router keeps the wire and stays where it is, and the
   verdict is pushed as a hold entry.
4. **Immediate upgrade** — decision `smart` while `currentTier === 'fast'`:
   resolve the Smart tier's best healthy model; on success the window is
   **cleared**, `upgradeCount += 1`, `action = 'upgrade'`.
5. **Push the verdict** to the decision window and trim it to `window.size`.
   (An upgrade returns at step 4 and therefore clears the window instead of
   pushing into it.)
6. **Gated downgrade** — decision `fast` while `currentTier === 'smart'`,
   requiring `economics.downgradeMemory` **consecutive** decisive fast
   decisions (§4) **and** `downgradeAllowedAt()` (§5). On success
   `downgradeCount += 1`, `action = 'downgrade'`.
7. Otherwise `action = 'stay'`, `switchTo = null`.

`decisionTier` is the **single** signal consumed by model switching and by
orchestration entry (§7): consumers must not re-derive a tier from the raw
verdict. Spend attribution is the one exception — it attributes by the *owning
model* (`findTierForModel`), because a model can run outside the router's
decision (§9). Once the switch is applied, `state.currentTier` and
`decisionTier` are identical in every branch.

### 2.1 Strict model authority

While the router is enabled (`enabled && routing.mode === 'auto'`), the router
**owns model selection**:

- Under `carrier: request` (§2.2), `agent/request` re-resolves the current
  tier's best healthy model on **every step** and replaces the incoming config
  when it differs.
- Under `carrier: select` (§2.3), the router writes its choice through
  `agent.model.select()` before step preparation instead of replacing the wire
  config. `agent/request` then only records the wire facts; it never changes
  provider, model, or reasoning effort.
- A tier change is recorded (`state.currentTier`) even when both tiers resolve
  to the same provider/model — the tier identity, not the model id, carries the
  decision.
- `/route-force` is the escape hatch; `/router off` (or `routing.mode` `off`)
  returns control to the harness.
- The Judge's own model is never the Smart tier's model: the default source is
  the fast chain, and a configured source (§6.4) is one the user set for judging
  (§6.3).

### 2.2 Carrier capability (normative)

DSH has shipped two incompatible contracts for "which model serves this step".
The router supports both from one artifact by **probing the runtime**, never by
reading a version string:

```ts
const carrier = typeof (agent as { model?: { select?: unknown } }).model?.select === 'function'
  ? 'select'
  : 'request'
```

| Carrier | DSH generations | How the router selects the model |
|---|---|---|
| `request` | `0.2.0-rc.2` … `0.2.1-rc.x` | `agent/request` waterfall returns a replaced `LlmCallConfig` (§2.1) |
| `select` | `0.2.2-alpha.2` and later | `agent.model.select()` before step preparation (§2.3) |

Rules:

1. **The probe reads structure, not identity.** No `engines.dsh` range is
   consulted at runtime: a version string cannot distinguish a patched host
   from an unpatched one, and the range is a packaging declaration, not a
   capability bit.
2. **The carrier is reported, not inferred by the user.** `/router status` names
   it, and on `select` states that the Judge decides the next step. A user who
   expects per-turn routing would otherwise read the documented downgrade as a
   bug, and §13 forbids relying on a log line for that (no shipped composition
   registers an exporter). Before the first probe the line says so rather than
   guessing a contract.
3. **A missing probe degrades, never throws.** An `agent` without `model.select`
   is a `request` carrier. A listener that throws would abort a turn, so the
   `agent/inbox/inserted` handler is total: every failure path logs and returns.
4. **`agent/request` never proposes a provider/model change on a `select`
   carrier.** `@deepseek-ai/dsh-agent-loop` rejects such a proposal with a hard
   error (`"…after step preparation fixed…"`), which would fail the whole turn.
   On that carrier the handler only records `lastRequestProvider/Model` (§8.4).
5. **Failover on a `select` carrier is step-boundary, not attempt-bound.** The
   step's selection is frozen once preparation starts, so a retry cannot move to
   another model. The router marks the model into cooldown and calls
   `agent.model.select()` for the **next** step instead of returning
   `{ kind: 'retry' }` (§8.5).

### 2.3 The `select` carrier: synchronous pre-set plus asynchronous correction

On a `select` carrier the loop snapshots the step's provider/model **before**
dispatching `agent/pre-step`:

```
agent/inbox/inserted        (synchronous emit, before the driver wakes)
  └─ router pre-sets the tier's model via agent.model.select()
       ↓
turn start → preStep: const selection = this.model.current()   ← snapshot
       ↓
agent/pre-step waterfall   (router runs the Judge here; too late for this step)
```

So the router uses two channels:

1. **Pre-set (synchronous).** On `agent/inbox/inserted`, while `routing.mode ===
   'auto'` and the agent is routable, the router resolves the **current tier's**
   best healthy model and calls `agent.model.select()` — but only when the
   target differs from `agent.model.current()`, so an unrelated insertion
   (runtime-context injection, steering, a tool's `additionalContexts`) is a
   no-op. The tier comes from `/route-force` when set, else `routing.initialTier`
   (`smart` by default; §12.1.1) for a session the Judge has never decided, else
   `state.currentTier`, which every later turn inherits.
2. **Correction (asynchronous).** `agent/pre-step` still runs the Judge and
   still records `state.currentTier`; its effect lands on the **next** step
   through `select()`. A multi-step turn therefore runs step 1 on the pre-set
   tier and steps 2..n on the Judge's verdict; a single-step turn runs entirely
   on the pre-set tier, which makes per-turn routing behave as **session-level**
   routing on this carrier.

**Orchestration entry reads the tier that actually runs (§7.1 condition 4).** On
a `request` carrier `decisionTier` and the running tier are the same fact,
because the wire is replaced later in the same step. On a `select` carrier they
are not: the step's model was snapshotted from the pre-set, so a `smart` verdict
describes only the next step. Entry therefore requires the recorded pre-set tier
to be `smart` as well; without that, a session sitting on Fast would start a CTO
run on a Fast step. The recorded tier is consumed at the turn boundary, never
carried forward.

**A release completes on this carrier too (§2 step 2).** The pre-set runs before
`agent/pre-step` can discover that every Judge rung failed, so by the time the
turn is released the session selection already carries the router's route, and
`agent/request` may not undo it (§2.2 rule 4). The release is therefore finished
in `agent/pre-step`: the router records the session's own route the first time it
overwrites the selection, stops pre-setting while released, and hands that route
back. A working Judge on a later turn resumes pre-setting. Without this, a
released turn would silently run on a tier the router picked with no evidence —
the one outcome release exists to prevent.

Normative consequences, all of them observable:

- The Judge's verdict for the current turn is **not** applied to the current
  turn's first step. `routing.initialTier` — `smart` by default — is what the very
  first turn of a session uses; `/route-force` changes it explicitly.
- `/route-force` remains exact in `auto` and `manual`: it is applied in the
  pre-set path, so it does reach step 1. In `off` the router is fully passive and
  no override is applied on either carrier (§12.1.1, ALIGNMENT §R18.15).
- The route notice (§13.1) reports the tier that **served the turn**, plus the
  tier the Judge selected for the next step when they differ.
- `agent/request` on this carrier must not change provider/model/effort
  (§2.2 rule 4).

**The memo must be warm before the insertion.** The pre-set is synchronous, so it
can only read the memoized availability map (`ctx.llm.resolveModelInfo` results).
That map is cleared on every configuration refresh and refilled without awaiting,
so an agent created while a refill is in flight would resolve nothing and fall
back to the session selection. The plugin therefore warms both chains from
`agent/created` — a **serial** event the factory awaits before releasing queued
work — so the map is warm by the time any message can be claimed. Warming at load
alone is not sufficient; warming only from the insertion is impossible.

**Why not reject-and-requeue.** Making the Judge decide the current turn would
require rejecting the prepared step and re-entering the loop with the new
selection. Measured on `0.2.2-rc.2`: `wakeDriver()` only latches a wake for a
`maintenance` or aborted driver, so a message re-queued from a running driver is
never claimed and the turn closes with no `user/message` at all (ALIGNMENT
§R17.3, §R18.3). The pre-set channel is the only synchronous, public, and
non-destructive point before the snapshot: `agent/inbox/claimed` also fires
before `model.current()` (it is emitted from `inbox.claim()`, which the loop
calls on the line above the snapshot), but a message is already claimed by then
and the write would be a side effect of the claim rather than of the arrival —
and it does not fire for the runtime-context injections that put the step
together. `inserted` is the arrival, so it is the point this contract names.

---

## 3. EV economics (normative)

Replaces the pre-1.4.0 "confidence-weighted window ratio" rule.

```
R      = economics.mode ? ECONOMIC_MODE_PRESETS[mode] : economics.reworkPenalty
θ      = 1 / R
pSmart = (verdict.tier === 'smart') ? c : (1 − c)      // c = verdict.confidence ?? 1.0
θ_eff  = θ / sameFamilyThetaFactor                       // cache-aware, §5
runSmart  ⇔  pSmart ≥ θ_eff
```

`ECONOMIC_MODE_PRESETS = { eco: 2, default: 3, sport: 5 }` → θ = 0.5 / 0.333 / 0.2.

Properties that make this the right rule:

- θ is **price-independent**: the price delta cancels out of the expected-cost
  comparison, so the single knob is *how badly a wrong downgrade hurts*
  (rework multiplier R).
- Higher R → lower θ → more eager escalation (stickier on Smart).
- `pSmart` reads a `fast` verdict as evidence *against* Smart, so a decisive
  fast verdict (`c` near 1) yields `pSmart` near 0.

### 3.1 Legacy migration

- `routing.window.threshold` is **legacy**. It acts as a raw θ override **only**
  when its value differs from the legacy default `0.6`; the default value is
  inert and must not be surfaced as a user override.
- `routing.cacheAware.sameFamilyThreshold` is **legacy**. A value differing from
  its legacy default `0.9` implies `sameFamilyPenalty = 3.0`; the default value
  is inert.
- Both inert-default cases are silent; a *non-default* legacy value is honoured
  and flagged with `⚠ legacy` in `/router status`.

---

## 4. Decision memory (window)

`WindowEntry = { tier, timestamp, confidence?, hold? }`, trimmed to
`window.size` (oldest dropped). Lifecycle:

- **Decisive entries** are appended on every routed turn.
- **Hold entries** (`hold: true`) are appended and are *ignored* by the
  downgrade check; they also **break** the consecutive-fast streak.
- The window is **cleared on upgrade** (fresh start for the new tier).
- The downgrade streak counts **consecutive decisive fast** entries from the
  tail: any hold or smart entry resets it. Downgrade fires at
  `streak ≥ economics.downgradeMemory`.
- An empty window never downgrades.
- The requirement **saturates at the window size**: the streak lives in the
  window, so `downgradeMemory > window.size` could never be satisfied and would
  pin the router to Smart for the rest of the session. The effective requirement
  is `min(downgradeMemory, max(1, window.size))`, and `/router status` says so
  out loud rather than leaving it silent.

`window.minConfidence` (default 0.5) is the decisive/hold boundary for the
Judge's **raw `confidence`** — it is evaluated before `pSmart` is computed, so a
verdict outside the bar is a hold regardless of which tier it names. A missing `confidence` is read as `1.0` (backward-compatible
with prompts that omit it) — the Judge's own outage is the only "no signal"
case the router invents no value for.

---

## 5. Cache-aware routing

A prompt cache belongs to a model; crossing a model boundary is a guaranteed
miss, and cache reads bill well below base input. When the fast and smart tiers
share a provider (`shareProviderFamily()`), a mid-session downgrade forfeits the
warm cache and the cheaper model can cost more overall.

When `cacheAware.enabled` **and** the tiers share a provider:

- **Decision bar**: `θ_eff = θ / sameFamilyThetaFactor`, where the factor is
  `cacheAware.sameFamilyPenalty` (default **1.5**), or **3.0** when the legacy
  `sameFamilyThreshold` carries a non-default value (§3.1). A smaller effective
  θ is easier to satisfy → *fewer* downgrades.
- **Session gate**: `downgradeAllowedAt()` suppresses downgrades while
  `now − lastActivityAt ≤ idleBoundaryMs` (default 300 000 ms = 5 min) — the
  cache is still warm. `lastActivityAt === 0` (no completed message yet) allows
  the downgrade.

Cross-family deployments are unaffected: the factor is 1 and the idle gate is
skipped.

---

## 6. LLM Judge

### 6.1 Contract

The Judge is **one** small LLM call on the fast tier chain, `temperature: 0`.

Output object (all four keys documented to the model):

| Key | Type | Meaning |
|---|---|---|
| `tier` | `"fast"` \| `"smart"` | the role that drives the **whole turn** |
| `confidence` | number ∈ [0,1] | how clearly the signals point to that tier |
| `reason` | string (3–8 words) | the deciding signal; for humans only, never read by routing |
| `orchestrate` | boolean | whether the Smart tier should delegate to Fast workers; absent = no opinion |

`orchestrate` is **optional** in parsing (older prompts / models that omit it
must keep working): absent → the caller falls back to the tier-based default.

### 6.2 Classification signals (priority order)

1. The user's explicit intent about model quality or orchestration. An explicit
   tier / gear / orchestration request is a **certainty, not a hedge**: the
   Judge must report `confidence ≥ 0.9` on it, and it is evaluated **before**
   torn-task signals.
2. Stakes + reversibility (production, security, money, irreversible actions).
3. Task content — including the doc-aware rule: document handling
   (read / check / update / format / translate / cross-doc consistency) and
   tedious bulk batches classify as `fast` **unless** the work sets direction.
4. Ambiguity — multiple valid approaches → `smart`; a clear single path → `fast`.

Explicit intent is **judged, never regex-matched**. There is no keyword gate in
the implementation; adding one would violate §0.

### 6.3 Failure policy

`classify()` walks the **judge chain** in priority order, skipping entries in
cooldown. Every failed call (failover or not) tries the next entry. When **all**
entries fail it returns `{ tier: 'fast', source: 'fallback' }`.

The chain is the **availability ladder** — one ordered list, resolved before the
walk — so a single pass covers both ways an entry can fail: it may not resolve at
all (retired model, removed key, unknown provider) or it may fail *at call time*
(429, 402, 5xx, timeout, cooldown).

| Rung | Source | When |
|---|---|---|
| 1 | the configured judge (§6.4) | `custom` / `decision` modes only |
| 2 | the Fast tier chain | the default source, and what rung 1 falls through to |
| 3 | **no routing at all** | every rung-1 and rung-2 entry failed |

Rung 3 is a **release**, not a hold: the router stops owning the turn (§2 step 2),
orchestration is cleared, and the session is told **once** — not once per turn.
`source === 'fallback'` is the only signal for it; the returned `tier` value is a
type-compatible placeholder and must never be treated as evidence.

Rung 1 falling through to rung 2 is the point of the ladder: an unusable or
transiently failing dedicated judge must not cost the turn its routing while a
working judge is one rung away.

Failover-worthy failures (429 / 402 / 5xx / quota / usage-limit /
unsupported-model) call `onFailure` so the caller cools the model in the shared
map. Network errors, timeouts, auth/config errors and 200-but-unparseable
replies do **not** cool anything down.

### 6.4 Judge source

`routing.judge.mode` selects where the verdict comes from. The default is
`fast-chain` and every other value is opt-in.

| Mode | Chain |
|---|---|
| `fast-chain` | the Fast tier chain — the legacy behaviour |
| `custom` | `routing.judge.models`, in priority order |
| `decision` | `routing.judge.decision` — a decision model (§6.6) |

`normalizeJudgeMode()` is the migration contract: `mode` is honoured when it is
one of the three; `models` present with **no** `mode` migrates to `custom` (the
old merge would have silently discarded the list, and inferring `custom` is the
only reading that does not throw the user's intent away); an absent or unknown
`mode` is `fast-chain`, so a typo or a hand-edit can never brick routing.

An unrecognised `mode` or an inferred `custom` is logged. In `custom` and
`decision` mode rung 1 resolves **only** what the user configured — never a
cheap-model substitution, because judging on a model the user did not choose is
a different decision from the one they asked for. When rung 1 resolves to
nothing the ladder logs that and uses the Fast chain.

Never the Smart tier: the Judge is a one-shot classification, and paying Smart
prices for it on every turn defeats the router.

The Judge's verdict is a `JudgeResult` in both modes, so nothing downstream of
`classify()` knows which source answered.

### 6.5 Parsing

Tolerant, layered, pure:

- tier: JSON object → loose `tier: value` → bare word (in that order).
- confidence: JSON field → loose `confidence[:=]x`; values outside [0,1] are
  rejected (not clamped).
- reason: JSON `reason`/`why` string, collapsed to one line, capped at 120 chars.
- orchestrate: JSON boolean (`orchestrate`/`delegate`/`subagents` aliases).

### 6.6 Decision models (`mode: 'decision'`)

A **decision model** answers with a choice and a calibrated probability instead
of prose — the TypeSafe Jev / System One class. One POST per judgement, with
every question in that one request:

```
POST <routing.judge.decision.baseUrl>/v1/systemone
{ model, state: <prompt>,
  questions: { tier:        { type: 'choice', instructions, criteria: { fast, smart } },
               orchestrate: { type: 'noul',   instructions, criteria: { true, false } } } }
```

- **Parse.** Answers are read from an `answers` envelope or a bare map.
  `tier.choice` must be exactly `fast` or `smart` — **an out-of-set choice is not
  a verdict** and returns null, so the walk continues to rung 2. There is no
  text-parsing step, so the 200-but-unparseable class does not exist here.
- **`confidence` is `probabilities[choice]`** (falling back to a numeric
  `confidence`), which is already probability-shaped: `pSmartOf()` (§3) consumes
  it unchanged, and the verdict's `tier` still fills the EV's `pSmart` with the
  *reported* probability rather than a re-scaled guess.
- **`orchestrate`** is the `noul` number ≥ 0.5 (accepting a nested `.noul`).
- **`reason` does not exist.** The response carries no prose, so `reason` stays
  undefined and verbose logs show the **resolved** model id instead. A decision
  response reports the id behind an alias (`jev-latest` → `jev-1.13.0`), and a
  change between calls is logged: that is what keeps the default alias
  observable rather than quietly shifting the distribution behind θ.
- **Timeout floor.** A decision call is floored at
  `DECISION_MIN_JUDGE_TIMEOUT_MS` (15 s), measured rather than assumed
  (1.4–6.6 s per verdict, dominated by service-side inference). `judgeTimeout`
  alone would abort most decision calls and release every turn.
- **Credentials** come from the credential seam: `apiKeyRef` is a
  `CredentialRef`, resolved **per call** through `ctx.credentials` and never
  cached, so a rotated key reaches the next judgement. An empty or absent ref
  means the endpoint authenticates ambiently. A reference that cannot be
  resolved — absent, or rejected by the seam as an invalid name — is a
  configuration state, not an outage: it cools nothing down. The seam is an
  optional dependency: with no credentials provider the endpoint simply does not
  resolve and the ladder uses rung 2.
- **The key is sent as `Authorization: Bearer <key>`.** The decision API is not
  the Anthropic message shape, so it does not use `x-api-key`; the two are
  different branches of the same transport, and picking the wrong one is a 401 on
  every call that the ladder would otherwise report as a quiet outage.
- **A failure says why.** A non-2xx status, a non-JSON reply, and a JSON reply
  carrying no usable choice each log the status and a bounded slice of what
  actually came back — never the key. Without that, a hand-wired Beta endpoint
  and a provider outage are indistinguishable from the outside.
- **The plugin owns this transport**, because the harness LLM seam is
  chat-shaped (`LlmCallConfig` in, `StreamChunk` out) and a decision request has
  no chat encoding — routing it through the seam would mean inventing a private
  one. Escaping a *provider* seam would be a defect; this is a protocol the seam
  structurally cannot express. Recorded as a deliberate divergence with its
  reasoning in ALIGNMENT §R12.
- **Not a chat model.** A decision endpoint is not registered with the LLM seam
  and is not a catalog entry, so it cannot be selected as a Fast/Smart tier
  model — one less filter to maintain than a catalog that mixes the two.

---

## 7. Task-level orchestration

### 7.1 Entry

`shouldOrchestrate()` requires **all** of:

1. `config.enabled`
2. `orchestration.mode === 'auto'`
3. `decision.held === false`. A turn the router did not decide is not a turn it
   may hand to a CTO: this covers both a **hold** (a verdict too weak to act on)
   and a **release** (no Judge at all, §6.3), which carries `held: true` for
   exactly this reason. Without it, a released turn on a session that had already
   upgraded would start an orchestration loop on the strength of no verdict.
4. `decision.decisionTier === 'smart'` (post-EV, post-hold). Because
   `decisionTier` only reports `smart` when the router actually owns a
   resolvable Smart model for the turn (§2), entry needs no separate "is Smart
   resolvable?" precondition and there is no config knob that can force the
   orchestrator prompt onto a non-Smart run.
5. no Judge veto: `judgeResult.orchestrate !== false`.
6. the Judge's **own verdict** is `smart`, unless it explicitly answered
   `orchestrate: true`. Gating only on `decisionTier` started CTO runs on Fast
   verdicts that merely stayed on Smart (upstream v1.9.0: 43/164 turns); the
   decision-tier condition in (4) still keeps the CTO off a Fast *run*.
7. the blocking `delegate` tool is available (§7.6) — otherwise degrade to a
   plain Smart run instead of promising reviews the plugin cannot perform.

Simple tasks never orchestrate. There is no "always" mode.

### 7.2 Prompt

The orchestrator instruction is a **dynamic system-prompt section** named
`shift-router:orchestrator` (order 150), rendered only while
`orchestration.active`. It carries: the CTO role, the `delegate` tool contract,
worker-model guidance (§7.4), the task-contract rules, the review rules with the
blocking-issues-only rule, the hard caps, the cooldown-filtered tier chains, and
the CTO summary output contract.

The section's sort position is `ux.promptSectionOrder` (default `150`, i.e.
after `DEPLOYMENT_PERSONA_PREFIX` = 0 and before `PLAN_POLICY` = 500). DSH
allocates section order centrally in `SECTION_ORDERS` and reserves no slot for a
third-party section, so the value is configuration rather than a platform
constant (§1.4).

The chains are additionally exposed as prompt variables
`{{shift_router_fast_chain}}` / `{{shift_router_smart_chain}}` for deployment
personas.

### 7.2.1 Convergence protocol

An unstructured "not right yet" is what makes an orchestration loop spend rounds
without progressing, so the prompt states the required shape of every
re-delegation as a **contract**:

- a `## Failure report` block with exactly three parts — *what failed* (observed
  behaviour), *where* (file/line/symbol plus the error text), and *the acceptance
  test to re-run now*;
- **never re-send the same report** — the same failure for the same reason means
  the phase is not converging, and the CTO must take it over instead of spending
  another round;
- takeover after `escalationThreshold` consecutive failures on one phase — the
  same value the router enforces in §7.3, so the prompt cannot promise a
  threshold that differs from the hard cap.

### 7.3 Hard caps (enforced, not prompted)

- `rounds` increments per `delegate` call at dispatch; `maxRounds` (default
  **6**, accepted range 0–20; `0` is the historical "no delegation" state)
  caps them. A config still carrying the v1.0.0 default `3` is raised to `6`
  once, at load, with one log line.
- A worker failure advances `workerFailStreak`; on reaching
  `escalationThreshold` (default 2) `escalations` increments and the streak
  resets. A successful worker result resets the streak to 0.
- `capHit()` = `rounds ≥ maxRounds || escalations ≥ escalationThreshold ||
  (maxSpendUsd > 0 && spend ≥ maxSpendUsd)`. While it holds, `tools/pre-execute`
  **denies** the `delegate` tool outright and the system-prompt section switches
  to the wrap-up notice. `capReason()` words the reason once, so the deny and the
  notice cannot disagree.
- Worker accounting: `spawned` increments at dispatch, `done` at result; `spend`
  is the task's monotonic USD total (§9).
- Orchestration is **single-turn**: state is entered at the turn that triggers it
  and released at `agent/turn-stopping`. Leaked state (a turn that never reached
  its stop boundary, e.g. an abort) is swept at the next turn's start. The
  blocking `delegate` tool (§7.6) keeps that invariant: it waits for the worker
  inside the turn instead of returning a launch receipt.
- While orchestration is active and the `delegate` tool exists, `tools/pre-execute`
  also **denies** the asynchronous Harness `subagent` tool: accepting it would
  return before the worker result exists and bypass the accounting above.

### 7.4 Worker model injection (DSH-specific)

Upstream declares tier injection **mandatory**: without it a worker inherits the parent's
current model, which is Smart mid-orchestration, and the economics collapse. DSH exposes
the same capability under a **host-owned allowlist** — the `subagent` tool's per-call
`provider` / `model` / `reasoning_effort` are honoured only when the deployment enables
the harness's own `subagent-model-selection-settings` setting (default **off**) and lists the exact
routes. That owner is mounted by the `web` composition only, so on `headless` the
capability is **absent**, not disabled. Therefore:

- The plugin **must not promise** that workers run on the Fast tier unless the allowlist
  authorises it; the orchestrator prompt states the condition factually.
- `subagentModelSelection` is an **optional service** (§1.4): probe it with `ctx.get`.
  A direct read aborts the boot whenever it is missing — including the ordinary window in
  which a sibling row is still mounting.
- When model-selectable delegation is unusable the plugin warns, naming the setting and
  the consequence, from exactly two call sites: a reactive
  `ctx.inject(['subagentModelSelection'], …)` callback (fires whenever the service
  attaches, absorbing boot-order races) and the orchestration entry point (race-free: by
  then an absent service is a fact about the deployment, not a mount artefact).
- Stock compositions export no `ctx.logger` sink (§13), so the same fact is also rendered
  by `/router status` as a `Worker delegation:` line (§11) — the surface a user can read.
- The blocking `delegate` tool passes `agentOptions.provider` / `.model` to
  `ctx.subagents.startActivation()` from the same Fast chain, and only while the
  allowlist above reports `enabled` with at least one route. It reads the same
  preference as the model-facing path; it does not widen it.
- `/router allow-workers [off]` writes the Fast chain into the host namespace itself;
  `enabled: false` revokes authorisation while keeping the route list. The write is refused
  with a specific reason when that namespace or the settings service is absent, or when the
  Fast chain is empty, and the command reports the routes it wrote (§11). C4 decision and
  rationale: ALIGNMENT §R4.

### 7.4.1 Acceptance audit (safety net, never a gate)

Hard caps stop a run from flying away; they cannot stop a CTO from *claiming*
acceptance it never verified. The audit is the fallback review, and it is
**advisory by construction**:

- **Deterministic checks (free, always run):** every dispatched worker reported
  back (`done ≥ spawned`), the final assistant message carries a CTO summary,
  and the run did not end at a hard cap. All three are pure functions over
  snapshots the plugin already keeps.
- **LLM review (config-gated, one small Fast-tier call):** the auditor reads the
  goal, the CTO summary and the worker results, and flags ungrounded acceptance,
  goal drift, or placeholder work passed off as done. It runs **only** for a run
  that actually delegated (`spawned ≥ 1`), only when `orchestration.audit.enabled`,
  and only past cooldown-filtered routes — a route this turn just cooled is never
  re-burned, and with every route cooling the pass is skipped.
- **Not blocking, by design.** The deterministic half completes at the turn
  boundary; the LLM half is detached and writes `state.lastAudit` when it
  settles, because awaiting it would delay the user's turn by up to
  `audit.timeoutMs`. The audit never changes a routing decision, never blocks a
  turn, and never throws: a failure becomes a violation, because the run is
  already over and an audit can only add information.
- **Self-executed runs are outside the domain** (`spawned = 0`): the
  delegation-closure invariants never engaged, so no CTO summary is owed and no
  LLM pass runs.
- Evidence is bounded from `audit.promptCap` (≤ 8 worker results, each ≤
  cap/8 and floored at 200 chars, truncation marked) so the auditor's cost is a
  deployment decision rather than a function of transcript size.
- The result is surfaced by `/router status` as `Last audit: …` — the command
  surface, because the stock compositions export no `ctx.logger` sink (§13).

### 7.5 Retry interaction

DSH resolves transport retries **inside** the turn: `agent/request-error` may
return `{ kind: 'retry' }` and the loop rebuilds the request before the stop
boundary is ever reached. Consequently the upstream "delay exit/audit on a
retryable error tail" failure mode cannot occur here, and the plugin does not
implement it. The observable DSH equivalent is the **leaked-state sweep** in
§7.3.

### 7.6 Blocking delegation (DSH-specific)

The Harness `subagent` tool is **asynchronous**: its result is
`started subagent <name>`, and the worker's real output arrives later as a
`subagent-settled` user message. An orchestration loop must review a worker
before delegating the next phase, so this plugin registers its own model-facing
`delegate` tool instead:

- **Service seam.** The tool calls the optional `ctx.subagents` service's
  `startActivation({ delivery: 'caller', ... })` and awaits the returned
  activation's `result`. It never imports the subagent package at runtime; the
  seam is declared in `src/subagents-types.ts` and appears in `inject` only as
  an optional `ctx.inject(['subagents'], …)` subscription.
- **Two service shapes.** `0.2.1-rc.2` reads `request.prompt` (`ContentBlock[]`),
  `request.parent` and `request.agentOptions`; `0.2.1-rc.5` reads the top-level
  `prompt`, `parent` and `agentOptions`. One spec carries both; each generation
  ignores the fields it does not know (§1.5 baseline).
- **Availability.** The tool is registered only while the subagent service is
  attached, and §7.1 requires it. A composition without the service has no
  orchestration; it never falls back to receipt-based accounting.
- **Single-turn.** The tool's `timeoutMs` is 30 minutes and forwards
  `exec.signal`; cancellation disposes the activation. Because the wait happens
  inside the tool call, the round/audit/spend lifecycle of §7.3 stays turn-scoped.
- **Result mapping.** A `completed` stop reason returns the child's text output
  as the tool result. Any other stop reason throws a tool error that carries the
  reason, the diagnostic (if any) and the partial output, so `tools/result`
  records a failed worker and the failure streak advances.
- **Concurrency.** The tool is declared concurrency-safe: independent phases may
  issue several `delegate` calls in one reply; each dispatch already counted a
  round in `tools/pre-execute`.
- **Model routing.** `agentOptions` is populated only when the host allowlist of
  §7.4 is enabled; otherwise the worker inherits the CTO's model and the prompt
  says so.

---

## 8. Runtime failover

### 8.1 Cooldown ladder

`backoff = min(baseMs · 4^(attempts−1), maxMs)`; `baseMs` default 60 000,
`maxMs` default 6 h (21 600 000), `startAttempts4xx` default 3 → 4xx-class
failures start at 16 min. `attempts = max(prev.attempts + 1, is4xx ? startAttempts4xx : 1)`
— escalation persists across natural expiry.

### 8.2 Signatures

Failover-worthy (**trigger** cooldown + same-tier retry):

| Class | Signatures |
|---|---|
| DSH canonical codes | `RATE_LIMIT`, `SERVER`, `QUOTA` |
| HTTP status | `429`; any `5xx` |
| Rate limit / quota text | `rate limit`, `too many requests`, `quota`, `insufficient quota`, `token plan`, `用量上限`, `rate_limit_error`, `exceeded … quota` |
| **Usage-limit exhaustion** | `usage limit has been reached`, `usage_limit_reached` |
| **Insufficient balance** | HTTP `402`, `insufficient balance`, `余额不足` |
| **Model unavailable** | `unsupported_model`, `model_not_found`, `not supported` |
| Embedded status | `(error|http|status|code)… (429|402|50x|51x|52x)` |

**Never** trigger: `400`, `401`, `403`, network/timeout errors, unparseable
responses, context overflow.

The usage-limit and insufficient-balance classes are 429-class
(`code = '429'`) and therefore inherit the 16-minute 4xx start; `402` keeps
`code = '402'` and starts at the 4xx tier via `startsWith('4')`.

### 8.3 Failover scope

Failover stays **inside the tier that owns the failed model**
(`findTierForModel`). A tier with every model cooling keeps the current model
and reports it; the router never crosses tiers to escape a cooldown.
`/route-force` bypasses the cooldown. A successful assistant message on a
provider/model **clears** that model's cooldown.

### 8.4 Attribution

The failure is attributed to the exact provider/model this agent last put on the
wire (`state.lastRequestProvider/Model`, recorded in `agent/request`), falling
back to the router's current model. No transcript archaeology.

### 8.5 Failover on a `select` carrier (normative)

A `select`-carrier step's provider/model is frozen once preparation starts (§2.3),
so a `{ kind: 'retry' }` here cannot rescue the step. The reason is not that the
retry would raise a harness error — it would not: `prepareRequest` seeds the
waterfall from the same `decision.selection`
(`agent-loop/src/agent.ts`, `{ ...controls, ...selection }`), so re-proposing that
route compares equal to the frozen one and the guard stays silent. The real
reason is that the retry can only re-propose **the same failed model**: the
selection it must agree with is the one that just failed, so the retry burns the
same route again instead of moving to a healthy one.

The handler therefore does exactly two things on that carrier, in this order:

1. Mark the failed model into its cooldown ladder (§8.1). This is what makes the
   **next** selection skip it.
2. Call `agent.model.select()` with the same tier's next healthy model, so the
   next step begins on a healthy route.

It returns `next()` untouched, so the loop reports the original failure and closes
the step. The user-visible consequence, stated plainly: on a `select` carrier a
failover does not save the step that failed; it saves the next one. On a
`request` carrier the retry still happens inside the same step.

**Upstream interaction (normative).** A stock profile also mounts
`@deepseek-ai/dsh-llm-retry`, which registers its own `agent/request-error`
listener. Cordis runs a waterfall from the OUTERMOST listener inward, and
`llm-retry` returns a `retry` action without calling `next()` while its budget
lasts (`RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`; default
`maxRetries: 5`). This plugin's listener is therefore reached only once that
budget is spent — the cooldown/steer behaviour above runs after the retries, not
instead of them. Both are correct in that order; a reader must not expect the
cooldown to be recorded on the first 429. ALIGNMENT §R18.18 records the
measurement.

---

## 9. Telemetry and cost

- Every `assistant/message` **of a routed (top-level) agent** with usage
  attributes tokens
  (`input`/`output`/`cacheRead`/`cacheWrite`) to the tier that **actually owns
  the model that ran** (`findTierForModel`, else the current tier) and appends a
  bounded `CallRecord` (`telemetry.callLogCap`, default 1000, oldest dropped).
- Cost is estimated from `pricing` (USD per 1M tokens). DSH usage events carry no
  USD, so with no pricing table the spend is legitimately 0 — the plugin never
  invents prices.
- **Per-worker attribution (C3).** A subagent worker's usage is attributed to the
  delegating task, not to the parent's per-tier ledger. Upstream read one cost
  off the subagent tool result; DSH publishes the child's own usage on the CHILD
  SESSION's `assistant/message` events, and `dsh-subagent` stamps
  `header.parentSession`, so attribution is exact rather than inferred. Each
  worker is **one** ledger row (`orchestration.workerSpends`) accumulated across
  all of its messages, priced with the model the worker actually ran.
  `orchestration.spend` is a monotonic task total; the row list is a bounded
  display window (`orchestration.workerLedgerCap`, oldest dropped) and is
  **never** the source of the total, so a dropped row cannot leak budget.
- **Budget guard (C5).** `orchestration.maxSpendUsd` (default `0` = off) is part
  of `capHit`, so reaching it denies further delegation exactly like the round
  and escalation caps. `capReason()` is the single authority for *which* cap
  fired, shared by the deny reason and the prompt's wrap-up notice.
- **Savings baseline**: every logged call priced at the **Smart tier
  priority-1** model; `savings = baselineTotal − actualTotal`. When that model
  has no pricing entry the baseline is reported as unavailable rather than as
  zero.
- **Throughput is deliberately NOT tracked here.** DSH renders `tok/s` natively (chat
  footer, trajectory panel) from **decode time**, which is a strictly better measurement
  than upstream's wall-clock figure; a second, worse copy would be two competing numbers
  for one fact. The plugin owns routing and spend and leaves throughput to the harness —
  hence no `speedWindowSize`, `minStreamElapsedMs`, `medianSpeed` or TPS state (§16).
- **Display vs authority**: `state.currentProvider/currentModelId` is the router's
  *intended* model; `state.actualProvider/actualModel` mirrors the model that
  actually produced the last assistant message. Display must use the actual
  values when they exist, so a stale intent never masquerades as fact.
- **Last decision**: `state.lastDecision` records the verdict tier, confidence,
  reason, action, `decisionTier` and whether the router held — the input for the
  "why did it route this way" section of `/router status`.

---

## 10. Configuration reference

**The exhaustive list of leaves, types and defaults is the schema itself**
([`src/config.ts`](src/config.ts)); [`README.md`](README.md#configuration) tables
it for users and the GUI card (§12) renders it with per-field hints. Keeping a
third copy here would only add a surface that drifts, so this section states the
*shape* of the contract instead:

- Every leaf has a default **except four that are intentionally unset** —
  `routing.window.threshold` and `routing.cacheAware.sameFamilyThreshold` (legacy
  knobs that must stay inert until a user writes a value, §15),
  `routing.economics.mode` (a preset selector) and `routing.judge.mode`, which
  must stay absent so that a stored `judge.models` list is recognisable as the
  pre-0.7.0 "use these models to judge" shape and migrates to `custom` instead of
  being silently ignored (§6.4). An empty config row is still a working no-op.
- `tiers.<tier>.label` and `.description` are display-only strings; the tier
  chains themselves are `{provider, model, priority}[]`, priority ascending =
  fallback order.
- Judge configuration has exactly two homes and no key appears in both: the flat
  `routing.judgeTimeout` / `judgeMaxTokens` / `judgePromptCap` are the Judge's
  **budget** on every source (§6.6's decision floor is applied on top of
  `judgeTimeout`), while the nested `routing.judge` object is its **source** —
  `mode`, `models` (§6.4) and `decision` (§6.6). The split is deliberate: renaming
  the three budget keys would break every existing config for no gain, and a
  budget is a different fact from a source.
- Invalid values fail plugin load (Schemastery validation), never silently coerce.
- Layering — later wins, and a patch replaces the target row's **whole** `config`
  value: bundles' patches → profile `cordis.patch.yml` → the `shift-router`
  settings document (GUI / `/router config`).
- Command runtime toggles (`/router on|off`, `/router verbose`,
  `/router orchestrate …`) are **session-scoped** and do not rewrite the settings
  document; durable changes go through `/router config` or the persisted
  `routing.economics.mode` presets.
- `pricing` is the one list-of-record that is patch / `/router config` only — the
  card does not render lists (§12.3).

---

## 11. Commands

| Command | Behaviour |
|---|---|
| `/router` | compact status line (tier, model, mode, manual flag) |
| `/router status` \| `/router stats` | full status report |
| `/router on` \| `/router off` | enable/disable routing for this session |
| `/router verbose` \| `/router log` | toggle `ux.routerLogVerbose`: log-ring detail **and** a route notice on every judged turn (§13.1) |
| `/router orchestrate [auto\|on\|off]` | orchestration mode |
| `/router allow-workers [on\|off]` | write/revoke the Fast chain in the host `subagent-model-selection-settings` allowlist (C4(a)) |
| `/router eco` \| `/router default` \| `/router sport` | gear presets → `routing.economics.mode`, **persisted** |
| `/router config …` | numbered registry + `get` / `set` / `unset` / `diff` / `set-fast` / `set-smart` / `reset` |
| `/route-force <fast\|smart\|auto\|provider/model>` | one-turn override; `auto` clears |

`/router status` must surface: routing state and gear (R → θ → θ_eff in plain
language), the decision window, the last decision (verdict, confidence, action,
reason) when available, model health/cooldowns, the actual running model, the
worker-delegation situation (§7.4, `— (orchestration off)` while orchestration
is off), the orchestration spend with its worker completion counts (§9), the
last acceptance audit when one has run (§7.4.1),
per-tier spend + savings baseline, and any legacy-override **or capped-knob**
warning (an inert legacy default is silent; only a non-default legacy value, or
a `downgradeMemory` larger than the window, is reported). It must not render a
throughput figure (§9).

---

## 12. GUI settings card

The card renders every scalar config leaf plus the two tier chains, grouped into
sections. `pricing` is the only CLI/patch-only surface. The GUI registry and the
command registry must expose the same set of editable paths (enforced by test).

### 12.1 The card's slots (normative)

The card has **one surface per shell generation**, because upstream moved the
extension point in `0.2.0-rc.2` and deleted the old one in the same release;
the surface is re-audited through `0.2.1-rc.2` (the two `plugins.*.config`
slots and the `ConfigFormSnapshot` type still in place — ALIGNMENT §R15.11):

| Shell | Surface | Slot | Key |
|---|---|---|---|
| 0.2.0-rc.2+ | sidebar **Plugins** page | `plugins.row.config` | `dsh-shift-router#shift-router` |
| 0.2.0-rc.2+ | sidebar **Plugins** page, bundle page | `plugins.bundle.config` | `dsh-shift-router` |
| ≤0.1.5-rc.x | Settings → Built-in plugins → configurable | `settings.plugin.item` | `shift-router` |

All three are **`keyed`** root slots, so the cell key is what makes the entry
reachable and an `id` is not a near miss — `SlotCore` throws
(`keyed slot "<name>" requires options.key`) and the owner's projection would
drop the entry anyway. The row key is not cosmetic: the Plugins page decides
whether a row grows its configure control from
`ledger.rows.has(rowConfigKey(pkg.name, row.rowId))`
(`dsh-client-ui-plugin-manager/lib/client.js:3357`), so `ROW_CONFIG_KEY` in
`src/client/index.tsx` **is** the affordance's existence proof.

Every registration goes through `ctx.slots.inject()`. That matters for the
cross-generation pairing: `inject` runs its callback only once a slot is
declared, so the registrations for the generation that is not running stay
inert. A direct `slots.register` into an undeclared slot throws instead, and the
silence of `inject` is exactly why 0.2.0-rc.2's deletion produced no diagnostic
anywhere (ALIGNMENT §R15).

The `SlotMap` entries come from the **declarer**, never from a local copy:

- `plugins.row.config` and `plugins.bundle.config` — imported type-only from
  `@deepseek-ai/dsh-client-ui-plugin-manager/client`.
- `settings.plugin.item` — declared in `src/client/legacy-slot.ts` from the
  0.1.5-rc.2 declarer's own kind/scope, because that release is not installable
  beside the 0.2.0 packages in one tree. `tests/client-card-slot.test.ts` drives
  the harness's real `SlotCore` with that declaration chain, so a wrong kind
  fails instead of passing (ALIGNMENT §R6).

The settings transport follows the same split (§11): `ctx.configForms.get(ns)` on
0.2.0-rc.2+, `ctx.settingsScope.bind({ namespace })` on ≤0.1.5-rc.x. The card
holds one `SettingsScopeBinding` across both, so it has one form and one set of
drafts regardless of which service arrived.

#### 12.1.1 The `engines.dsh` declaration (normative)

The bundle declares `engines.dsh = ">=0.2.0-rc.2"`. Since the
`0.2.1` generation this field, when present, decides compatibility **alone** —
the shipped evaluator (`@deepseek-ai/dsh-app-boot`
`evaluatePluginCompatibility`) compares the range against the running version
with `semver.satisfies(..., { includePrerelease: true })` and **ignores
`peerDependencies`**; without the field the rule falls back to the peers.

**The declaration is a FLOOR, not a ceiling.** The earlier range
`>=0.2.0-rc.2 <0.2.3-0` fenced off every generation that had not been audited
yet, and the fence was never moved when the harness moved on: DSH 0.3.0 refused
the bundle at every profile boot and at every `dsh plugin install`, so an
upstream release turned into a dead plugin (ALIGNMENT §R19). A ceiling that
only moves one generation at a time is a maintenance debt with a date on it.
The audit belongs in the audit, not in the manifest.

The floor itself stays, and it is not a formality: `0.2.0-rc.2` is the first
generation that carries the `plugins.row.config` surface this card registers
into, and the shells before it have surfaces the plugin never had. The admitted
set (`0.2.0-rc.2` and **every** later generation, including ones not yet
published) and the rejected set (`0.1.5-rc.2`, `0.2.0-rc.1`) are enforced by
`tests/engines-dsh-compat.test.ts`, which calls the upstream evaluator itself
and asserts the **property** — so a future harness release needs no edit to
this contract. Auditing a new generation is the CI watch job's
(`.github/workflows/upstream-watch.yml`) job, not this file's.

**What replaces the ceiling as a safety net.** The plugin's behaviour on a
host it has never seen is decided by CAPABILITY, not by a version number: the
card probes the host's model-catalog remote and degrades to a stated reason
when the host offers no catalog call (§12.2), and the model-selection carrier
is probed the same way (§2.2). A generation that removes a surface this plugin
uses therefore costs a degraded control, not a refused bundle.

**Why 0.2.2 was previously excluded, and why that is now solvable
(normative).** From `0.2.2-alpha.2` on, `@deepseek-ai/dsh-agent-loop` snapshots
the step's provider/model **before** dispatching `agent/pre-step` and rejects
any provider/model change a later `agent/request` listener proposes:

> `agent "<id>": agent/request proposed "<p>/<m>" after step preparation fixed
> "<p>/<m>"; use agent.model.select() before step preparation`

`agent.model.select()` records session state that governs the **next** step, and
no pre-turn hook exists. v0.8.0 therefore fenced the generation off (§R17). v0.9.0
instead uses the two-channel design in §2.3 — a synchronous pre-set on
`agent/inbox/inserted`, which does run before the snapshot, plus asynchronous
correction through `select()` — and pays the documented per-turn precision loss
on that carrier.

The 0.3.0 generation still needs a UI and event-surface audit before the ceiling
moves again (ALIGNMENT §R15.11).

### 12.2 Where the model lists come from (normative)

The card's provider/model controls are fed by the **Host generation's model
catalog** — `ctx.remote.session.modelCatalog()`, the same remote the `/model`
selector reads (`dsh-api-session-controller`'s `buildModelCatalog()` over the
live LLM registry). Nothing else may be a source: not a hand-kept list, not a
provider directory, and not an invented remote — a wrong guess here fails
silently, because the card's only symptom is that a dropdown is a text box
(ALIGNMENT §R7).

- The remote is read **reactively** (`ctx.inject(['remote', 'remote.session'], …)`),
  so a composition that mounts it late still gets dropdowns, and one that never
  mounts it degrades to manual entry **with a stated reason** rather than a
  silently empty control.
- The catalog is re-read on `llm/adapters-updated`, `settings/document-updated`,
  `credentials/reference-updated` and `connection/reset` — the same triggers the
  canonical selector uses — so a model configured elsewhere appears without a
  page reload.
- Provider-level failures are part of the catalog (`failures`) and are shown
  against the affected rows ("this provider could not list models: …"). A
  capability gap is never rendered as an empty dropdown.
- Manual entry survives in exactly one form: the explicit **Custom…** option, for
  a model the Host cannot enumerate. It is never the default path.

### 12.3 Card UX rules (normative)

The panel is an advanced surface, so these rules are about making consequences
visible rather than about decoration:

- **Controls carry the schema's bounds.** Numeric fields render `type="number"`
  with the `min`/`max`/`step` the config schema enforces, mirrored into
  `CARD_FIELDS` and pinned by a parity test — the client bundle cannot import the
  host schema (`@deepseek-ai/schemastery` is not a platform seed word).
- **Consequences are shown, not implied.** `reworkPenalty` displays the threshold
  it implies (θ = 1/R), the economics preset displays the penalty it applies, an
  empty chain says the tier is disabled, and duplicated routes or an identical
  Fast/Smart primary are called out inline. These are the same facts the plugin
  logs at startup, and §13 says a stock profile exports no logs — so the card is
  where they must be readable.
- **Inert fields are marked.** A `legacy` field is accepted but ignored; the card
  says so instead of presenting it as live configuration.
- **A control appears when it is relevant** (`visibleWhen` in the field
  registry). A selector whose options need different inputs shows one sub-form at
  a time: the Judge's three sources (§6.4) each reveal their own controls and
  hide the others, so a control that is inert under the current mode is never
  drawn as if it were live. Relevance is evaluated against **what the control
  currently displays** — a staged edit wins over the stored value — so choosing a
  mode reveals its sub-form immediately instead of after a save.
  The registry, not the component, owns the rule, and the controller applies it
  to BOTH the render and the save plan: a hidden control is not written, and a
  value already stored for it is never deleted (switching the mode back restores
  it).
- **No enum value reaches a user as a raw config token.** Every value carries a
  translated label, and where the options have different consequences (the
  Judge's sources differ in cost, speed and fallback behaviour) each one carries
  its own explanation, shown in place of the field's general hint.
- **The collapsed header states the effective configuration** (enabled state,
  routing mode, chain sizes), so the panel answers "what is set?" without being
  expanded.
- **Advanced settings are collapsed by default.** The open card holds only what
  changes routing for a typical deployment: the master switch, the two tier
  chains, the routing mode, the economics knob and its preset, and the
  orchestration mode, round budget, spend cap and audit switch. Everything else —
  the Judge's limits **and its source**, window and cache tuning, failover
  timing, telemetry, prompt ordering and the legacy leftovers — sits behind ONE
  *Advanced* disclosure,
  closed on open, sub-grouped by the setting it belongs to. The visible-by-default
  set is pinned by a test, so clutter cannot creep back in one field at a time.
- **Copy is written from the user's side.** A label or hint answers "what does
  this do to my requests, and when would I change it?" — not how it is
  implemented. Internal vocabulary (θ, EV, ledger, ring buffer, sort position) is
  only allowed where the control itself shows it, and a consequence already
  rendered elsewhere (the θ line under the economics knob) is not re-derived in
  prose.

**Deferred** (recorded, not silently dropped): sliders for the 0–1 probability
fields; a filter for the long routing section; and runtime state on the card
(last decision, spend, audit) — which needs a browser↔host channel the card does
not have (§R4, §R6.5).

---

## 13. Diagnostics

- Diagnostics go through `ctx.logger` (`vlog()` gated by `ux.routerLogVerbose`).
  There is no file sink: DSH does not hand the terminal to a plugin, so the
  upstream reason for one (interleaved writes corrupting TUI frames) does not
  apply.
- **Where they are visible.** Cordis's logger fills a 1000-entry in-memory ring
  and hands messages to registered exporters. The shipped DSH compositions
  (`web`, `headless`, `sdk`) register **no exporter**, so a plugin's log lines
  reach neither the terminal nor the UI. That is a property of the deployment,
  not of the plugin: `ctx.logger` remains the correct channel and any deployment
  that mounts a sink sees everything. The consequence for this plugin is a rule,
  not a workaround — **anything a user must be able to read in a stock profile
  has to be surfaced by a command (§11) or a route notice (§13.1), not by a log
  line.**
- Startup logs (where a sink exists): enabled state, orchestration mode; and
  warns on identical tiers, an empty fast tier, and un-authorised worker model
  selection (§7.4).

### 13.1 Route notices (normative)

A decision that changes which model serves the conversation is written **into** the
session. On a `request` carrier the router never changes the session's selected model
(it overrides the wire model per request, §1.1), so nothing else would announce it.
On a `select` carrier the session selection **is** what the router writes, so the
harness emits its own `model changed` notice as well; the router's notice stays,
because it is the only one that names the tier, the Judge's verdict and the reason.

- **Channel.** The `agent/pre-step` waterfall: await `next()`, pass a `reject` decision
  through untouched, and otherwise return it plus one `createUserMessage`
  (`@deepseek-ai/dsh-llm`) carrying
  `source: { kind: 'model-selection', form: 'notice', summary }` — the channel the
  harness's own model-selection notice uses. A rejected or aborted step carries none.
  The `kind` is producer-owned and must not be `'plugin'`: the format-v4 session
  admission rejects that value outright
  (`dsh-session-format-v3-to-v4`, "a format v4 message requires a producer-owned
  source kind"). ALIGNMENT §R14 records the measurement.
- **The text names the plugin.** The notice body starts with a literal `[shift-router]`
  because the Chat client's `NoticeBody` draws the content only and the collapsed row
  draws `summary` — neither renders a producer field, and `source` carries no
  `plugin` member. Rationale: ALIGNMENT §R9, §R14.
- **Emitted** whenever the decision moves the turn to a different tier or model, and on
  every judged turn when `ux.routerLogVerbose` is set — including one that holds
  position, which is what that switch promises. Never for a non-routable agent, a
  rejected step, a disabled router, a non-`auto` mode, or a turn where no model resolved
  at all (nothing reached the wire; that condition is stated at startup and in
  `/router status`).
- **A release notices once per session, not once per turn.** Rung 3 (§6.3) repeats
  every turn the Judge stays unavailable, so a per-turn line would be noise about a
  condition that has not changed; the first release is the news, and `/router status`
  reports it thereafter. A hold — a verdict too weak to act on — is not a release and
  keeps the per-turn rule above.
- **Content.** One line: the prefix, the tier transition with the configured labels, the
  model transition (`model` alone while the provider is unchanged, `provider/model` once
  it differs), the action (`upgrade`/`downgrade`/`stay`), the Judge's `reason` and
  confidence when given, and the decision's wall time. `summary` carries the same
  transition through `boundContextSummary` (the platform's 120-char bound).
- **English**, because the message enters the next request and the Judge's `reason` is
  already an English phrase.
- **Per carrier.** On a `request` carrier the transition is the wire model the current
  step runs on. On a `select` carrier the transition is the model the router selected;
  when the Judge's verdict only reaches the next step (§2.3) the notice states that,
  so the line never claims a step ran somewhere it did not.
- **Not covered (deferred).** A mid-turn failover switch (no message channel inside a
  request attempt; the next turn's notice reports the model it actually runs) and
  `/route-force` (the command itself is the user's visible act).

---

## 14. Testing and release gates

- **Pure logic is unit-tested; behaviour changes are TDD'd.** `router.ts`,
  `failover.ts`, `judge.ts` parsing, `orchestrate.ts`, `audit.ts`, `notice.ts`,
  `config.ts`, `tier.ts`, `stats.ts`, and the client's `form-model.ts` / `card-ux.ts` /
  `model-catalog.ts`. Contract changes may update existing assertions only as a documented
  part of the same change.
- **Wiring is tested against a real Cordis context.** `tests/plugin-load.test.ts` loads
  the plugin through `ctx.plugin()` with the real `inject` gate armed, and drives the real
  `agent/pre-step` waterfall, so an undeclared service read, a non-finite prompt-section
  order or a missing route notice fails in milliseconds instead of aborting a boot.
  Hand-written stubs cannot catch that class of bug: they have no proxy trap to violate.
- **Load safety is tested per configuration** — the empty row, routing disabled, `manual`,
  `off`, orchestration off, an empty Fast chain, and the full costs/audit surface. A load
  failure is not "a feature is off", it is DSH not starting, so these are loaded for real.
- **Install isolation is a gate.** `tests/packaged-install.test.ts` reads the BUILT
  artifacts: every host-half external import is declared for the consumer (in
  `dependencies` or `peerDependencies`, §1.5 — never dev-only); every browser-half
  `require()` is a platform seed word or declared in `dsh.client`; and `files` ships what
  the artifacts and READMEs need.
- **The e2e covers the DEFAULT configuration, the upgrade path and the packaged
  artifact.** It boots scratch profiles for a fresh install, a pre-alignment config and
  the default orchestration mode with the web-only `subagent-model-selection-settings` row
  mounted; it also packs the tarball, installs it into a second profile, **boots it there**
  (where devDependencies are absent, so an undeclared runtime import fails) and drives a
  real routed turn whose request must carry the route notice (§13.1). `--dump-config`
  cannot substitute: it composes configuration without instantiating a single plugin.
- **The card is tested against the real registry and the real catalog.**
  `tests/client-card-slot.test.ts` declares `settings.plugin.item` and the two Plugins-page
  slots as `keyed` through the harness's own `SlotCore`, runs the card's real `apply()` in
  both load orders on each generation, and asserts that the undeclared generation stays
  empty — the type-only contract (§12.1) makes `key` vs `id` a compile error as well.
  `tests/model-catalog.test.ts` drives the mapping from the Host catalog, including
  provider failures, the `ok:false` envelope and a thrown transport error.
- Gates, in order: `npm run typecheck` → `npm run build` → `npm test` → `npm run test:e2e`.
  A red gate is never merged or released.

---

## 15. Migration and removals (v0.5.0 → v0.6.0)

Config is a persisted settings document, so upgrades must be explicit about
what changes meaning and what disappears. Schemastery passes unknown keys
through untouched, so **removed keys are inert leftovers rather than load
failures** — the plugin simply stops reading them.

### Added

| Key | Default | Effect |
|---|---|---|
| `routing.economics.reworkPenalty` | `3` | θ = 1/R — the decision bar |
| `routing.economics.downgradeMemory` | `2` | consecutive decisive fast turns before smart → fast |
| `routing.economics.mode` | *(unset)* | `eco`(R=2) / `default`(R=3) / `sport`(R=5); authoritative over `reworkPenalty` |
| `routing.cacheAware.sameFamilyPenalty` | `1.5` | divisor applied to θ when both tiers share a provider |

### Changed meaning (migration)

- `routing.window.threshold` was the downgrade bar under the old
  confidence-weighted ratio. It is now a **legacy raw-θ override**, honoured
  **only** when it differs from the old default `0.6`. A config carrying the old
  default (the overwhelmingly common case, including every wizard snapshot)
  migrates silently to the EV rule.
- `routing.cacheAware.sameFamilyThreshold` was the raised downgrade threshold.
  It is now a **legacy sentinel**: a non-default value implies
  `sameFamilyPenalty = 3.0`. The old default `0.9` is inert.
- `orchestration.maxRounds` still carrying the v1.0.0 default `3` is raised to
  `6` at load (one log line). Any other value is left alone — the GUI writes the
  whole merged snapshot, so a stored `3` is usually the old default rather than a
  decision. Range accepted by the schema is `0–20`; `0` keeps the historical
  no-delegation state.
- Routing decisions may therefore differ immediately after upgrade even with no
  config edit. This is the point of the change (the old rule counted votes; the
  new rule weighs expected cost) and is called out in `CHANGELOG.md`.

### Removed

| Key | Why |
|---|---|
| `orchestration.requireSmartModel` | `decisionTier` now truthfully reports whether Smart will run, so orchestration already cannot fire without a resolvable Smart model. Keeping the knob only made it possible to inject the CTO prompt onto a Fast-tier run — the upstream "CTO loop on the fast model" bug class. |
| `failover.speedWindowSize` | the plugin no longer tracks throughput (see §9) |
| `failover.minStreamElapsedMs` | never released; the plugin no longer tracks throughput |

---

## 16. Explicitly not aligned (with reasons)

| Upstream mechanism | Why it is not ported |
|---|---|
| pi-tui `StatusPanel`, footer status bar, `ui.setStatus`, `ui.custom` | presentation bound to pi's terminal renderer; semantics live in the DSH card and `/router status` |
| **Footer `tok/s` indicator, `medianSpeed`, `MIN_STREAM_ELAPSED_MS`, turn-scoped throughput fallback** | DSH renders `tok/s` natively (chat footer + trajectory) from **decode time**, which is a better measurement than upstream's wall clock. Porting it would duplicate the harness with a worse figure. The plugin's pre-existing copy of this machinery is removed (§9, §15). |
| **`orchestration.requireSmartModel`** | removing a knob that can only produce a bug beats porting it (see §15) |
| `models.json` custom providers + `expandEnv` (`$VAR`, `$$`, `$!`, `!cmd`) | DSH provides providers/credentials through its adapter and credentials seams |
| `pi.modelRegistry` API surface | only the *principle* (single source of truth) transfers; DSH uses `ctx.llm` |
| `models-store.json` / `auth.json` / three JSON config layers | host-private file layout |
| pi-subagents `runs.all`, `worktree: true`, fork-context thinking workaround | different delegation primitives in DSH |
| `pack:check` / `pi.extensions` / `minPiVersion` | pi packaging contract |
| pi classifier layer, decision-model catalog, `registry.classify()` (upstream v1.8.0) | `dsh-llm` exposes no classifier seam; the plugin's own decision transport is the DSH form (§6.6) |
| OpenCode session-attribution headers for direct provider calls (upstream v1.7.1) | DSH attributes calls in its adapters; the plugin holds no session-header seam |
| Wizard waiting on a host model-registry refresh; explicit catalog-refresh row (upstream v1.7.2) | DSH's `modelCatalog()` performs no refresh, so there is nothing to await |
| pi-tui as a peer / lazy-import ban (upstream v1.7.1) | pi's `jiti` + host-alias loader rules; DSH uses Cordis and `tsdown` |
| pi-subagents `async: false`, named `reviewer` workers (upstream v1.9.0) | DSH has neither parameter nor that role; the blocking `delegate` tool plus CTO self-review is the equivalent (§7.6) |
| `AGENTS.md`'s pi-specific hard-stop rules | upstream *development-process* constraints, not product behaviour |
| Counting a delegation round at the worker's **result** | counting at **dispatch** keeps `maxRounds` a true ceiling: a dispatched call has already spent budget, while a result-time count lets an aborted call slip past the cap (§7.3) |
| Upstream's known doc drift (SPEC §9.1/§9.2/§7.5) | this SPEC aligns to upstream *code behaviour*, not its stale prose |
