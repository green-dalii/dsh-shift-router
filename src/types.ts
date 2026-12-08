/**
 * dsh-shift-router — Type definitions
 *
 * Two-tier routing: Fast (engineer) ↔ Smart (CTO).
 * Fast: execution-heavy tasks, daily coding, following patterns.
 * Smart: judgment-heavy tasks, architecture, planning, code review.
 *
 * DSH adaptation: models are plain `provider/model` references resolved
 * through the running harness's registered LLM adapters (ctx.llm) instead of
 * pi-agent's models-store.json / auth.json. Everything else mirrors the
 * original pi-shift-router semantics.
 */

/** The two routing tiers */
export type Tier = 'fast' | 'smart'

/**
 * Which model-selection contract the running harness offers (SPEC §2.2). Kept
 * structural here so `types.ts` stays free of a runtime import from
 * `carrier.ts` (which imports `tier.ts`, which imports this module).
 */
export type Carrier = 'request' | 'select'

/** All tier labels */
export const TIERS: readonly Tier[] = ['fast', 'smart'] as const

/** Judge result (tier classification) */
export interface JudgeResult {
  tier: Tier
  source: 'llm' | 'fallback'
  /**
   * LLM's confidence in the tier classification, in [0, 1]. Read as `pSmart`
   * by the EV rule (SPEC §3): a `smart` verdict contributes `c`, a `fast`
   * verdict contributes `1 − c`. A missing value is read as 1.0 for
   * backward-compatibility with prompts that omit it; the only "no signal"
   * case the router invents no value for is its own outage (`source:
   * 'fallback'`), which forces a hold.
   */
  confidence?: number
  /**
   * Ultra-short human-readable reason for the classification (one phrase).
   * Emitted by the Judge as a JSON field and surfaced in verbose logs +
   * `/router status` detail — a debugging aid, never used by routing.
   */
  reason?: string
  /**
   * Judge's explicit orchestration signal. `true` = the task is large or
   * decomposable enough that the Smart tier should delegate to Fast workers
   * instead of running the turn alone. `false` = Smart runs the turn directly.
   * Absent (older prompt, or the model did not emit it) = no opinion — the
   * caller falls back to the tier-based default.
   */
  orchestrate?: boolean
  /**
   * The model that actually answered, as the source reported it. A decision
   * endpoint resolves an alias (`jev-latest` → `jev-1.13.0`) and reports the
   * resolved id, which is what keeps an alias observable instead of quietly
   * shifting the distribution behind θ (SPEC §6.6). Absent from a chat reply,
   * which has no such field.
   */
  resolvedModel?: string
}

/** A reference to a specific model in a specific provider */
export interface ModelRef {
  provider: string
  model: string
  priority: number
}

/** Configuration for one tier */
export interface TierConfig {
  label: string
  models: ModelRef[]
  description: string
}

/** UX configuration (DSH has no status bar; kept for command feedback parity). */
export interface UXConfig {
  /** Verbose logging: print router decisions, judge calls, window state. */
  routerLogVerbose: boolean
  /**
   * Sort order of the orchestrator system-prompt section.
   *
   * A config field rather than a literal because prompt-section placement is a
   * deployment concern: DSH allocates it centrally in `SECTION_ORDERS`
   * (`dsh-system-prompt`) and third-party sections are not in that table, so
   * the value has to be settable without editing this plugin. The default 150
   * sits between `DEPLOYMENT_PERSONA_PREFIX` (0) and `PLAN_POLICY` (500).
   *
   * Do NOT pass a non-platform name to `ctx.systemPrompt.getSectionOrder()`:
   * it returns `undefined` for names outside `SECTION_ORDERS`, and
   * `section()` throws on a non-finite order — which fails the plugin fiber and
   * aborts the boot, the same way an undeclared service read does.
   */
  promptSectionOrder: number
}

/**
 * Runtime failover policy. The exponential-backoff ladder is
 * `baseMs * 4^(attempts-1)`, capped at `maxMs`; 4xx-class failures (429 /
 * quota) skip the first tiers and start at `startAttempts4xx` because
 * client-side limits usually outlive server-side blips. All configurable so
 * deployments can tune recovery to their provider's throttling shape.
 */
export interface FailoverConfig {
  /** Base cooldown delay (first 5xx failure): 1 minute. */
  baseMs: number
  /** Hard cap on the backoff ladder: 6 hours. */
  maxMs: number
  /** Starting attempt count for 4xx failures (baseMs * 4^(n-1) with n = this). */
  startAttempts4xx: number
}

/** Telemetry retention / aggregation policy. */
export interface TelemetryConfig {
  /** Max per-message attribution records kept for baseline cost computation. */
  callLogCap: number
}

/**
 * Named economics presets for `/router eco|default|sport` (SPEC §3).
 * R (reworkPenalty) is the only knob a preset touches: θ = 1/R, and the turn
 * runs smart iff `pSmart ≥ θ`. Higher R → lower θ → more eager escalation.
 */
export type EconomicMode = 'eco' | 'default' | 'sport'

/**
 * Pre-1.4.0 defaults for the two LEGACY knobs. A config carrying exactly these
 * values is a wizard snapshot of the old defaults, not a deliberate
 * customization — it migrates silently to the new rule. Only a *different*
 * value is honoured as an override (and surfaced as `⚠ legacy`).
 */
export const LEGACY_THRESHOLD_DEFAULT = 0.6
export const LEGACY_SAME_FAMILY_THRESHOLD_DEFAULT = 0.9

/** Default θ divisor when both tiers share a provider family. */
export const DEFAULT_SAME_FAMILY_PENALTY = 1.5
/** Divisor implied by a non-default legacy `sameFamilyThreshold`. */
export const LEGACY_SAME_FAMILY_PENALTY = 3.0

/** Routing behaviour config */
export interface RoutingConfig {
  /**
   * `auto` (default): judge + EV routing + failover + orchestration.
   * `manual`: no judge, no auto-switching — only explicit `/route-force`
   * overrides take effect. `off`: the router is fully passive for model
   * selection (like `enabled: false`); commands and telemetry still work.
   */
  mode: 'auto' | 'manual' | 'off'
  /**
   * The tier used for a step the Judge has not judged yet (SPEC §2.3).
   *
   * Only reachable on the `select` carrier, where a step's model is snapshotted
   * before `agent/pre-step` runs. The first turn of a session therefore runs
   * before any verdict exists; `smart` is the safe default because a router
   * must never silently run unjudged work on the cheap tier.
   */
  initialTier: Tier
  /** LLM Judge timeout in ms */
  judgeTimeout: number
  /** Max output tokens for a single Judge call. */
  judgeMaxTokens: number
  /** Max prompt characters sent to the Judge (bounds Judge cost). */
  judgePromptCap: number
  /**
   * Where the verdict comes from (SPEC §6.4). The nested object owns the
   * Judge's *source* while the three flat keys above own its *budget* — one
   * home per fact, and the budget keys keep their pre-0.7.0 names so no
   * existing config changes meaning.
   */
  judge: JudgeConfig
  /**
   * Expected-cost economics (SPEC §3). `reworkPenalty` encodes how many
   * price-deltas a wrong downgrade costs; θ = 1/reworkPenalty.
   * `downgradeMemory` = consecutive decisive fast decisions required before
   * smart → fast. `mode` is a named preset and, when present, is
   * authoritative over `reworkPenalty`.
   */
  economics: { reworkPenalty: number; downgradeMemory: number; mode?: EconomicMode }
  /**
   * Decision memory. Entries below `minConfidence` are holds (never switch,
   * never extend a fast streak). `threshold` is the LEGACY raw-θ override —
   * honoured only when it differs from `LEGACY_THRESHOLD_DEFAULT`.
   */
  window: { size: number; threshold?: number; minConfidence?: number }
  /**
   * Cache-aware routing. When fast and smart resolve to the same provider
   * family, a mid-session model switch forfeits the prompt cache. When
   * enabled:
   *   - the decision bar becomes `θ / sameFamilyPenalty` (a smaller bar →
   *     fewer downgrades, so the warm cache survives longer), and
   *   - downgrades are suppressed within `idleBoundaryMs` of the last
   *     message (the cache is warm) — they only fire after an idle gap long
   *     enough that the cache has already expired.
   * `sameFamilyThreshold` is the LEGACY knob; a non-default value implies the
   * strong penalty `LEGACY_SAME_FAMILY_PENALTY` (3.0).
   */
  cacheAware?: {
    enabled: boolean
    sameFamilyPenalty: number
    idleBoundaryMs: number
    sameFamilyThreshold?: number
  }
}

/**
 * The Judge's verdict source (SPEC §6.4).
 *
 * `fast-chain` is the legacy behaviour and the default; `custom` is a dedicated
 * judge chain; `decision` is a decision model answering with a calibrated
 * probability (SPEC §6.6) instead of prose.
 */
export type JudgeMode = 'fast-chain' | 'custom' | 'decision'

/** Configuration for a `decision`-mode judge endpoint (SPEC §6.6). */
export interface JudgeDecisionConfig {
  /** Endpoint base URL; `/v1/systemone` is appended. Empty = not configured. */
  baseUrl: string
  /** Model to request. An alias is allowed — the response reports the resolved id. */
  model: string
  /**
   * POSIX name of the credential holding this endpoint's key, resolved through
   * the harness credential seam on every call. Empty = ambient authentication.
   * A *reference*, never a secret: the settings document holds no key.
   */
  apiKeyRef: string
}

/**
 * Where the Judge's verdict may come from (SPEC §6.4). `models` is the
 * dedicated chain for `custom`; `decision` configures the decision endpoint.
 * Both are inert under `fast-chain`, which is what an empty config resolves to.
 */
export interface JudgeConfig {
  /**
   * Absent until the user picks one, and on purpose: see `src/config.ts`. The
   * effective value always comes from `normalizeJudgeMode()`.
   */
  mode?: JudgeMode
  models: ModelRef[]
  decision: JudgeDecisionConfig
}

/**
 * One entry of the Judge's availability ladder (SPEC §6.3): what `classify()`
 * walks. The list order is authoritative — a configured judge is rung 1
 * whatever its `priority` says, because `priority` orders it within its rung.
 *
 * `kind` selects the caller: `chat` goes through the harness LLM seam,
 * `decision` through the decision protocol (§6.6).
 */
export interface JudgeChainEntry extends ModelRef {
  kind: 'chat' | 'decision'
}

/**
 * What `classify()` may be handed: a full {@link JudgeChainEntry}, or a bare
 * model reference (read as `chat`), so a caller with a plain tier chain does
 * not have to spell out a default it would only repeat.
 */
export type JudgeChainInput = ModelRef & { kind?: 'chat' | 'decision' }

/**
 * Task-level orchestration. When active AND the Judge says complex, the main
 * agent runs the Smart model with an orchestrator instruction: it plans,
 * delegates implementation to Fast subagents (via the subagent tool), reviews
 * each result, and loops until clean — with plugin-side hard caps.
 */
export interface OrchestrationConfig {
  /**
   * Mode. "auto" (default): Judge-driven — simple tasks (fast verdict) keep
   * the plain router; complex tasks escalate to Smart-orchestrated execution.
   * "off": never orchestrate.
   */
  mode: 'auto' | 'off'
  /**
   * Hard budget for one orchestrated task, in USD. `0` disables the guard.
   * Cost comes from `pricing` (§9): with no pricing table the spend stays 0 and
   * this cap never fires, which is the honest behaviour — the plugin cannot
   * invent prices it was not given.
   */
  maxSpendUsd: number
  /** Per-worker ledger size kept for display (oldest dropped). */
  workerLedgerCap: number
  /** Post-run acceptance audit (C1). */
  audit: OrchestrationAuditConfig
  /** Max review/delegate rounds before Smart takes over (hard cap). */
  maxRounds: number
  /**
   * Consecutive worker failures on one phase that count as one escalation
   * (hard cap: `escalationThreshold` escalations). A successful worker result
   * resets the streak.
   */
  escalationThreshold: number
}

/** Per-model USD pricing (per 1M tokens) for cost telemetry. */
export interface ModelPricing {
  provider: string
  model: string
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
}

/** Full shift-router configuration */
export interface ShiftRouterConfig {
  enabled: boolean
  tiers: {
    fast: TierConfig
    smart: TierConfig
  }
  routing: RoutingConfig
  ux: UXConfig
  orchestration: OrchestrationConfig
  /** Runtime failover policy (exponential-backoff ladder). */
  failover: FailoverConfig
  /** Telemetry retention policy. */
  telemetry: TelemetryConfig
  /**
   * Optional per-model pricing used by `/router stats` cost telemetry. DSH
   * usage events carry token counts but no USD, so the router estimates
   * spend from this table when the user fills it in. Empty by default.
   */
  pricing: ModelPricing[]
}

/**
 * Configuration for the orchestration acceptance audit (C1).
 *
 * All three knobs are deployment decisions: whether to audit at all, how long
 * the auditor may take, and how much evidence it may read (the cost bound).
 */
export interface OrchestrationAuditConfig {
  /** Run the audit after an orchestrated run. Default true. */
  enabled: boolean
  /** Max ms for the auditor LLM call; deterministic checks always run. */
  timeoutMs: number
  /** Character cap for the whole auditor prompt. */
  promptCap: number
}

/**
 * Result of the acceptance audit for one orchestrated run.
 *
 * `violations` is the whole point: an empty list means the loop closed. The
 * deterministic fields are always present; `llm` only when the auditor ran.
 */
export interface OrchestrationAudit {
  /** Epoch ms when the audit ran. */
  auditedAt: number
  /** Workers dispatched / reported, so the record reads on its own. */
  spawned: number
  done: number
  /** Every dispatched worker reported back. */
  complete: boolean
  /** The final assistant message carried a CTO summary. */
  hasCtoSummary: boolean
  /** The run ended at a hard cap. */
  capHit: boolean
  /** Findings, human-readable. Empty = clean. */
  violations: string[]
  /** The run never delegated, so only deterministic checks applied. */
  selfExecuted?: boolean
  /** Auditor verdict, present only when the LLM pass ran and parsed. */
  llm?: { verdict: 'pass' | 'flag'; issues: string[] }
}

/** Orchestration lifecycle state (per-agent, not persisted). */
/**
 * Per-worker cost attribution record (upstream v1.5.0).
 *
 * Upstream read one of these off the subagent tool result; DSH reports a
 * worker's usage on the CHILD SESSION's `assistant/message` events instead, so
 * a record is keyed by the child session and updated in place as the worker
 * emits more messages.
 */
export interface WorkerSpendRecord {
  /** Child session id this record aggregates. */
  workerKey: string
  /** USD attributed to this worker. */
  cost: number
  /** Output tokens the worker produced. */
  outputTokens: number
  /** Child-session creation → last observed usage, or null when unknown. */
  elapsedMs: number | null
  /** Epoch ms of the last contribution. */
  at: number
}

export interface OrchestrationState {
  /** Is the main agent currently running as an orchestrator? */
  active: boolean
  /** Rounds consumed this task (hard cap: maxRounds). */
  rounds: number
  /** Escalations reached this task (hard cap: escalationThreshold). */
  escalations: number
  /** Subagent calls dispatched this task. */
  spawned: number
  /** Subagent results received this task. */
  done: number
  /**
   * Authoritative task spend in USD. Monotonic for the task: deliberately
   * independent of `workerSpends`, which is a bounded DISPLAY window — summing
   * the ledger after it starts dropping entries would understate the total and
   * let the budget cap leak.
   */
  spend: number
  /** Bounded per-worker ledger for `/router status` (oldest dropped). */
  workerSpends: WorkerSpendRecord[]
  /** The user's prompt for this task, captured for the audit's goal-alignment check. */
  goal: string | null
  /** The CTO's latest assistant message during this task (the acceptance claim). */
  ctoSummary: string | null
  /** Worker result texts collected for the auditor, bounded (see appendWorkerResult). */
  workerResults: string[]
  /**
   * Consecutive worker failures. A success resets it to 0; reaching
   * `escalationThreshold` increments `escalations` and resets the streak, so
   * isolated failures do not burn the cap.
   */
  workerFailStreak: number
}

/** Default configuration */
/** Default orchestration budget. One round is one worker plus the review of it. */
export const DEFAULT_ORCHESTRATION_MAX_ROUNDS = 6
/** The v1.0.0-era default. A config that still carries it is migrated on load. */
export const LEGACY_ORCHESTRATION_MAX_ROUNDS = 3

export const DEFAULT_CONFIG: ShiftRouterConfig = {
  enabled: true,
  tiers: {
    fast: {
      label: 'Fast',
      models: [],
      description: 'Daily coding, debugging, following patterns — execution mode',
    },
    smart: {
      label: 'Smart',
      models: [],
      description: 'Architecture, planning, code review, trade-off analysis — judgment mode',
    },
  },
  routing: {
    mode: 'auto',
    initialTier: 'smart',
    judgeTimeout: 5000,
    judgeMaxTokens: 4000,
    judgePromptCap: 6000,
    judge: {
      models: [],
      decision: { baseUrl: '', model: 'jev-latest', apiKeyRef: '' },
    },
    economics: { reworkPenalty: 3, downgradeMemory: 2 },
    window: { size: 5, minConfidence: 0.5 },
    cacheAware: {
      enabled: true,
      sameFamilyPenalty: DEFAULT_SAME_FAMILY_PENALTY,
      idleBoundaryMs: 5 * 60_000,
    },
  },
  ux: {
    routerLogVerbose: false,
    promptSectionOrder: 150,
  },
  orchestration: {
    mode: 'auto',
    maxRounds: DEFAULT_ORCHESTRATION_MAX_ROUNDS,
    escalationThreshold: 2,
    maxSpendUsd: 0,
    workerLedgerCap: 20,
    audit: { enabled: true, timeoutMs: 5000, promptCap: 6000 },
  },
  failover: {
    baseMs: 60_000,
    maxMs: 6 * 60 * 60_000,
    startAttempts4xx: 3,
  },
  telemetry: {
    callLogCap: 1000,
  },
  pricing: [],
}

/** Window entry — one Judge result */
export interface WindowEntry {
  tier: Tier
  timestamp: number
  /**
   * Confidence of this classification (defaults to 1.0 when missing).
   * Below `window.minConfidence` the entry is a hold.
   */
  confidence?: number
  /**
   * This entry is a hold: the Judge was unusable (outage) or the verdict was
   * not decisive. Holds never extend a downgrade streak and never trigger a
   * switch — they keep the current tier.
   */
  hold?: boolean
}

/** The last routing decision, kept for display (`/router status`, GUI card). */
export interface LastDecision {
  verdictTier: Tier
  confidence?: number
  reason?: string
  action: RouteAction
  decisionTier: Tier
  held: boolean
  /** No Judge at all: the router released this turn instead of holding it. */
  released: boolean
  at: number
}

/** What the router did with one turn's verdict. */
export type RouteAction = 'upgrade' | 'downgrade' | 'stay' | 'manual'

/** Router internal state — one per routed (top-level) agent. */
export interface RouterState {
  currentTier: Tier
  currentModelId: string | null
  currentProvider: string | null
  window: WindowEntry[]
  manualOverride: {
    active: boolean
    tier?: Tier
    modelId?: string
    provider?: string
  }
  /** Models in exponential-backoff cooldown after runtime failure. */
  modelCooldowns: CooldownMap
  /** Cumulative output tokens across the session (from assistant/message usage). */
  totalOutputTokens: number
  /**
   * Provider/model the router last put on the wire for this agent. Set in
   * `agent/request`; consumed by `agent/request-error` to attribute a failure
   * to the exact model that served the failed request (no session-event
   * archaeology).
   */
  lastRequestProvider: string | null
  lastRequestModel: string | null
  /** Cumulative count of fast→smart tier transitions. */
  upgradeCount: number
  /** Cumulative count of smart→fast tier transitions. */
  downgradeCount: number
  /**
   * Epoch ms of the most recent assistant message end (any tier). Used by
   * cache-aware routing to detect whether a session boundary has passed.
   * 0 when no message has completed yet.
   */
  lastActivityAt: number
  /**
   * Provider/model that ACTUALLY produced the last assistant message, synced
   * from `session/event` (display only — never drives a switch). `current*`
   * is the router's *intent*; these are the *fact*, so a stale intent can
   * never masquerade as the running model in status output.
   */
  actualProvider: string | null
  actualModel: string | null
  /** The most recent routing decision (display only). */
  lastDecision: LastDecision | null
  /**
   * The model id a decision endpoint reported for the last verdict
   * (`jev-latest` → `jev-1.13.0`), or null. Kept so a version move behind an
   * alias is *visible* in verbose logs instead of quietly shifting the
   * distribution behind θ (SPEC §6.6).
   */
  judgeResolvedModel: string | null
  /**
   * Whether this session has already been told the Judge is unusable. Rung 3
   * repeats every turn the Judge stays unavailable, so its notice is emitted
   * once per session rather than once per turn (SPEC §13.1).
   */
  noJudgeNoticed: boolean
  /**
   * The current turn was released (rung 3): `agent/request` must leave the wire
   * alone for every step of it. Set at turn start, so a multi-step turn cannot
   * be half-released.
   */
  releaseTurn: boolean
  /**
   * Whether a Judge verdict has ever decided this session's tier. Until it has,
   * the `select` carrier's pre-set uses `routing.initialTier` instead of
   * `currentTier` (SPEC §2.3) — unjudged work must not be silently downgraded.
   */
  decided: boolean
  /**
   * The harness's model-selection contract, probed once from the agent's shape
   * (SPEC §2.2). `null` until the first probe.
   */
  carrier: Carrier | null
  /**
   * The route this router last WROTE through `agent.model.select()`, or `null`.
   *
   * Only a `select` carrier writes the session selection, so only it needs this
   * record: it is how a RELEASE (§2 step 2) tells its own write apart from a
   * choice the user made, and how it hands the session back.
   */
  presetWritten: { provider: string; model: string; reasoningEffort?: string } | null
  /**
   * The tier the PRE-SET wrote for the step that is about to run, or `null`.
   *
   * On a `select` carrier this is the tier that actually serves the step, which
   * is not necessarily `currentTier`: `currentTier` follows the Judge's verdict
   * (§2.1) while the step's model was snapshotted earlier. SPEC §7.1 condition 4
   * needs the former, so it is recorded rather than re-derived.
   */
  presetTier: Tier | null
  /**
   * The session's OWN selection, captured before the router first overwrote it.
   *
   * A release must put the turn back on this route — "as if the plugin were not
   * installed" (§2 step 2) — and on a `select` carrier the router cannot recover
   * it from `agent.model.current()` because it replaced it.
   */
  sessionRoute: { provider: string; model: string; reasoningEffort?: string } | null
  /**
   * Every Judge rung failed on the last turn, so the router released (§6.3).
   *
   * While true the pre-set writes NOTHING: a released turn runs on the session's
   * own model, and re-writing it each insertion would both contradict that and
   * churn two `model/selection` events per turn.
   */
  released: boolean
  /** One warning per agent when `agent.model.select()` throws. */
  selectFailureReported: boolean
  /** Result of the last orchestration acceptance audit (C1), or null. */
  lastAudit: OrchestrationAudit | null
  /**
   * Cumulative per-tier spend. Populated from assistant/message usage
   * (token counts) plus estimated USD when the caller supplies pricing.
   */
  tierUsage: Record<Tier, TierUsage>
  /** Per-message attribution record kept for hypothetical baseline calculation. */
  callLog: CallRecord[]
  /** Task-level orchestration lifecycle. */
  orchestration: OrchestrationState
}

/** Token counts for one assistant message (DSH TokenUsage naming). */
export interface TokenUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** Cumulative spend for a single tier. */
export interface TierUsage {
  calls: number
  tokens: TokenUsage
  /** USD summed from pricing estimates. */
  cost: number
}

/** Per-message attribution record kept for hypothetical baseline calculation. */
export interface CallRecord {
  tier: Tier
  provider: string
  modelId: string
  tokens: TokenUsage
  cost: number
}

/** A resolved model reference plus its tier (mirrors pi tier.ts ResolvedModel). */
export interface ResolvedModel {
  provider: string
  modelId: string
  tier: Tier
}

/**
 * Cooldown map: modelKey ("provider/model") → entry. The runtime value comes
 * from failover.ts; this structural alias keeps types.ts free of a circular
 * import.
 */
export type CooldownMap = Map<string, { until: number; attempts: number }>
