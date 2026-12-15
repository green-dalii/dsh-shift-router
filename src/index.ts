/**
 * dsh-shift-router — DeepSeek Harness plugin entry
 *
 * A two-tier model router for DeepSeek Harness (DSH), adapted from
 * pi-shift-router. Before every turn of a top-level agent, a small LLM judge
 * (running on the Fast tier chain) classifies the user's message as `fast`
 * (routine) or `smart` (consequential). The chosen tier then drives the whole
 * turn — the `agent/request` waterfall overrides the wire model per step.
 * Runtime failover marks failing models into an exponential-backoff cooldown
 * and re-resolves the same tier to the next healthy model. Task-level
 * orchestration hands complex tasks to the Smart tier as a CTO with an
 * injected orchestrator system-prompt section.
 *
 * DSH integration points (vs. pi's ExtensionAPI):
 *   - judge call        → ctx.llm.stream() (harness adapters/credentials)
 *   - per-turn hook     → `agent/pre-step` waterfall (turn-start classification)
 *   - model switching   → `agent/request` waterfall (provider/model override)
 *   - runtime failover  → `agent/request-error` waterfall (cooldown + retry)
 *   - orchestrator      → ctx.systemPrompt.section() (dynamic, per agent)
 *   - slash commands    → ctx.commands.register() (`/router`, `/route-force`)
 *   - usage telemetry   → session/event `assistant/message` (TokenUsage)
 *   - GUI configuration → dsh-settings section (`shift-router` namespace)
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision, RequestErrorAction } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContextFormed, type LlmCallConfig } from '@deepseek-ai/dsh-llm'
// The 0.1.5-rc.2 dsh-llm types shipped with this project predate the v4
// session source vocabulary that 0.2.0-rc.2+ enforces on the wire —
// `kind: 'model-selection'` is the producer-owned kind the running host uses
// for model-route notices (dsh-agent's own `modelSwitchNotice`), and we emit
// the same kind for our routing notices. Without this augmentation TS rejects
// the literal, even though the running host accepts it. (ALIGNMENT §R14.)
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'model-selection': { kind: 'model-selection' } & ContextFormed
  }
}
import type SettingsProvider from '@deepseek-ai/dsh-settings'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type { Session, SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
// Type-only: pull in the Context augmentations (`ctx.tools`, `ctx.systemPrompt`)
// and tool-pipeline event types so the plugin compiles against the running
// harness's service surface.
// Type-only: the Loader's event map, which owns `loader/volatile-update` — the
// Host's notification that a volatile config reference moved. Declared by
// `cordis-plugin-loader`, the package that emits it; naming the event without
// this import leaves `ctx.on` with no matching overload.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-tools'
import type { ToolDefinition, ToolExecution, ToolExecutionResult, PreToolDecision } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
// Type-only: the credential seam (`ctx.credentials`) and its branded
// reference. Never a runtime import — a deployment without the credentials
// plugin must load this plugin exactly as before.
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import { Config, deepMergeConfig, migrateLegacyOrchestrationDefaults } from './config.js'
import type { ShiftRouterConfig, RouterState, Tier, ResolvedModel, JudgeResult } from './types.js'
import { DEFAULT_CONFIG, TIERS } from './types.js'
import { findBestModelForTier, tierLabel } from './tier.js'
import { toolAvailable } from './tool-probe.js'
import {
  canPreset,
  detectCarrier,
  modelSeam,
  resolvePresetSelection,
  routeInForce,
  routeOf,
  sameRoute,
  type Carrier,
  type PresetRoute,
  type StepRouteOutcome,
} from './carrier.js'
import { formatRouteNotice, routeChanged, type RouteNoticeInput } from './notice.js'
import {
  createRouterState,
  processRoute,
  applyModelSwitch,
  clearManualOverride,
  setManualOverrideTier,
  setManualOverrideModel,
  recordLastDecision,
} from './router.js'
import {
  classify,
  createDecisionCall,
  defaultJudgeStreamCall,
  judgeChainFor,
  judgeModeWasNormalized,
  normalizeJudgeMode,
  streamAssistantText,
  type JudgeCalls,
  type JudgeStreamCall,
} from './judge.js'
import {
  markModelFailed,
  clearModelCooldown,
  isModelInCooldown,
  cooldownPredicate,
  findTierForModel,
  findFailoverModel,
  detectFailoverError,
  modelKey,
} from './failover.js'
import {
  shouldOrchestrate,
  recordWorkerOutcome,
  recordWorkerSpend,
  capReason,
  workerModelSelectionWarning,
  readWorkerModelSelection,
  type WorkerModelSelection,
  buildOrchestratorPrompt,
  buildCapNotice,
  capHit,
  enterOrchestration,
  exitOrchestration,
  resetOrchestration,
  renderTierChain,
} from './orchestrate.js'
import {
  DELEGATE_TOOL,
  DELEGATE_DESCRIPTION,
  DELEGATE_PARAMETERS,
  DELEGATE_TIMEOUT_MS,
  delegateFailureMessage,
  delegateResultText,
  delegateSucceeded,
  isDelegateRejection,
  startDelegate,
} from './delegate.js'
import { getModelPricing, estimateCost } from './stats.js'
import {
  AUDITOR_SYSTEM_PROMPT,
  appendWorkerResult,
  auditOrchestration,
  type AuditStreamCall,
} from './audit.js'
import { registerCommands } from './commands.js'

export const name = 'shift-router'

export { Config }

/** Services the router needs before apply runs. */
export const inject = ['llm', 'tools', 'commands', 'agents', 'systemPrompt'] as const

/**
 * Settings namespace: the profile entry id, which is also the namespace the
 * GUI settings card binds.
 *
 * A plain literal. Since `@deepseek-ai/dsh-settings` 0.2.0-rc.2 the namespace
 * IS the loader entry id — `SettingsForms.describe()` reports
 * `ns: entry.options.id`, `write()` finds the entry by that exact id, and the
 * per-namespace `settings.register()` binder is gone. `Config` is exported
 * from this module, so the entry's schema is discovered from the fiber; the
 * cordis.patch row declares `id: shift-router` to match.
 */
export const ROUTER_SETTINGS_NAMESPACE = 'shift-router'

/** Subagent tool name registered by dsh-tool-subagent. */
const SUBAGENT_TOOL = 'subagent'

/**
 * Host settings namespace holding the worker-route allowlist (C4(a)).
 *
 * `@deepseek-ai/dsh-tool-subagent` 0.2.0-rc.2 renamed this namespace: the old
 * module-level `SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE` constant and its
 * `installSection()` call are gone, and a namespace is now the *loader entry
 * id* of the row that mounts the plugin. In the Web composition that row is
 *
 *     # dsh-web-app/cordis.patch.yml:66
 *     - id: subagent-model-selection-settings
 *       name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
 *
 * and the module declares the same string as its own plugin `name`, so the two
 * agree by construction. A literal, deliberately: the owning package is a
 * devDependency, and a runtime value import would make it load-bearing. A test
 * pins this literal against the module's exported `name` so drift fails loudly.
 */
const SUBAGENT_MODEL_SELECTION_NS = 'subagent-model-selection-settings'

/**
 * A top-level agent is routable; subagents (orchestration workers) keep their
 * pinned model and are never touched by the router.
 */
function isRoutableAgent(agent: Agent): boolean {
  const header = agent.session.header
  if (header.origin === 'subagent') return false
  if ((header.delegationDepth ?? 0) > 0) return false
  return true
}

/** Concatenate the text content of the claimed user messages (judge input). */
function messagesToText(messages: readonly UserMessage[], cap: number): string {
  const texts: string[] = []
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type === 'text') texts.push(block.text)
    }
  }
  return texts.join('\n').slice(0, cap)
}

/**
 * Read the config the loader handed `apply`, unwrapping every volatile
 * reference.
 *
 * `Config` marks its top-level fields `.volatile()` (see `config.ts`), which is
 * what puts this entry into the Host settings document on
 * `@deepseek-ai/dsh-settings` 0.2.0-rc.2 — and which makes each of those fields
 * arrive as a `Volatile` reference rather than a value. A reference is LIVE: the
 * runtime updates it in place when the profile patch changes, so reading it
 * again is how a Host-side write becomes visible without a reload.
 *
 * The walk is structural on purpose. `@deepseek-ai/cosmokit` owns the `Volatile`
 * protocol and its `isVolatile` test, but this package neither depends on nor
 * peers that module, and a runtime import of a transitive would make the plugin
 * load-bearing on a package it does not declare. The schema has no field named
 * `get`, so the discriminator cannot collide with configuration.
 *
 * Unwrapping is not optional: a reference is an object carrying a function, so
 * leaving one in the config makes the next `structuredClone` in `refreshConfig()`
 * throw `DataCloneError`.
 * @param value - the second `apply` argument, as the loader resolved it.
 * @returns a detached plain config; undefined when nothing was provided.
 */
function readProvidedConfig(value: unknown): ShiftRouterConfig | undefined {
  if (value === undefined) return undefined
  const walk = (node: unknown): unknown => {
    if (typeof node !== 'object' || node === null) return node
    const get = (node as { get?: unknown }).get
    if (typeof get === 'function') return walk((get as () => unknown).call(node))
    if (Array.isArray(node)) return node.map(walk)
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(node)) out[key] = walk(child)
    return out
  }
  return walk(value) as ShiftRouterConfig
}

/**
 * The config `apply` receives. The loader resolves the exported `Config`, so a
 * volatile field arrives as a `Volatile` reference and a plain one as its value;
 * {@link readProvidedConfig} normalises both.
 */
export type ProvidedConfig = ShiftRouterConfig | Record<string, unknown>

export function apply(ctx: Context, rawConfig?: ProvidedConfig): void {
  // Normalize: whatever the loader/settings resolved (possibly undefined when
  // the row carries no config), deep-merge over the defaults so every nested
  // field exists (mirrors pi's loadConfig merge). Volatile fields arrive as live
  // references, so read through them first.
  const config: ShiftRouterConfig = deepMergeConfig(DEFAULT_CONFIG, readProvidedConfig(rawConfig) ?? {})
  migrateLegacyOrchestrationDefaults(config)

  // ── Effective config: cordis.yml entry + GUI settings overrides ──────
  // The loader/settings may hand us a DEEP-FROZEN config object, so commands
  // (/router on|off|...) must never mutate it. Keep a mutable working copy
  // refreshed from the config source whenever settings attach/change; runtime
  // toggles are session-scoped (they do not rewrite cordis.yml), exactly like
  // the original pi plugin's in-memory mutations.
  let configSource: () => ShiftRouterConfig = () => config
  let effectiveConfig: ShiftRouterConfig = structuredClone(config)
  let settingsProvider: SettingsProvider | undefined
  // Model availability memo: "does a registered adapter resolve this
  // provider/model?" — checked once per config and cached. Declared before
  // the settings block because refreshConfig() clears it.
  const modelCache = new Map<string, boolean>()
  let legacyRoundsReported = false
  const refreshConfig = (): void => {
    const next = structuredClone(configSource())
    if (migrateLegacyOrchestrationDefaults(next) && !legacyRoundsReported) {
      legacyRoundsReported = true
      // One line, not per refresh: the GUI writes the whole merged snapshot, so
      // a stored 3 is usually the old default rather than a decision.
      ctx.logger.info(
        '[shift-router] orchestration.maxRounds: %d → %d (legacy default, not a user choice) — change it in the card or /router config',
        3,
        next.orchestration.maxRounds,
      )
    }
    effectiveConfig = next
    // Model availability is resolved against the harness's adapter registry;
    // a config change may point tiers at providers/models that weren't
    // resolvable before (or vice versa), so drop the memoized results.
    modelCache.clear()
    // The synchronous pre-set reads this memo, so refill it after every
    // invalidation rather than waiting for a turn to warm it (SPEC §2.3). This
    // one is deliberately not awaited — a config refresh has no insertion
    // waiting on it, and `agent/created` covers the window it leaves open.
    void warmAllTiers()
  }
  ctx.inject(['settings'], (sctx) => {
    settingsProvider = sctx.settings
    // The live read is the loader's own config object, re-read through its
    // volatile references: a GUI write lands in the profile patch and this
    // activation's runtime updates those references in place, so this is always
    // the accepted document — no cached copy and no separate watch handle
    // (0.2.0-rc.2 removed the scope binder that carried both).
    if (rawConfig !== undefined) {
      configSource = () => {
        const out = deepMergeConfig(DEFAULT_CONFIG, readProvidedConfig(rawConfig) ?? {})
        return out
      }
    }
    refreshConfig()
    sctx.effect(() => () => {
      // Settings provider detached (disposal/reload): fall back to the
      // composition entry so the router keeps working exactly as composed.
      configSource = () => config
      refreshConfig()
    })
    // Watch disposal is registered as an effect so it is torn down with the
    // plugin fiber (HMR reload) instead of relying on implicit cleanup.
    sctx.effect(() => ctx.on('loader/volatile-update', () => {
      refreshConfig()
      if (effectiveConfig.ux.routerLogVerbose) {
        ctx.logger.info('[shift-router] configuration changed')
      }
    }))
  })
  const getConfig = (): ShiftRouterConfig => effectiveConfig

  /** The revision the settings document currently stands at for this namespace. */
  function settingsRevision(): number | undefined {
    if (settingsProvider === undefined) return undefined
    return settingsProvider.describe({}).find((d) => d.ns === ROUTER_SETTINGS_NAMESPACE)?.revision
  }

  /**
   * Persist a partial patch into the shift-router settings namespace.
   * Returns null on success, or a human-readable failure reason (so commands
   * can surface the schema's rejection message instead of a generic error).
   */
  async function updateSettings(patch: Record<string, unknown>): Promise<string | null> {
    if (settingsProvider === undefined) {
      return 'settings service is unavailable — edit the profile cordis.patch.yml row instead'
    }
    try {
      await settingsProvider.update(ROUTER_SETTINGS_NAMESPACE, patch, settingsRevision())
      return null
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      ctx.logger.warn('[shift-router] settings update failed: %o', error)
      return detail
    }
  }

  /**
   * Reset the shift-router settings namespace to the composition base.
   * Returns null on success, or a human-readable failure reason.
   */
  async function resetSettings(): Promise<string | null> {
    if (settingsProvider === undefined) {
      return 'settings service is unavailable — edit the profile cordis.patch.yml row instead'
    }
    try {
      await settingsProvider.replace(ROUTER_SETTINGS_NAMESPACE, {}, settingsRevision())
      return null
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      ctx.logger.warn('[shift-router] settings reset failed: %o', error)
      return detail
    }
  }

  /**
   * Apply path-addressed edits (set/unset) to the user section — the official
   * write path for clearing a single override (`unset`) that a merge-only
   * patch cannot express. Returns null on success or a failure reason.
   */
  async function mutateSettings(ops: readonly SettingsPathOp[]): Promise<string | null> {
    if (settingsProvider === undefined) {
      return 'settings service is unavailable — edit the profile cordis.patch.yml row instead'
    }
    try {
      await settingsProvider.mutate(ROUTER_SETTINGS_NAMESPACE, ops, settingsRevision())
      return null
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      ctx.logger.warn('[shift-router] settings mutate failed: %o', error)
      return detail
    }
  }

  /**
   * The raw user section of the shift-router namespace (the overrides the
   * user actually set, as opposed to the resolved value). Used by
   * `/router config diff`. Undefined while the settings service is absent or
   * the user has never written anything.
   */
  function userSettings(): Record<string, unknown> | undefined {
    if (settingsProvider === undefined) return undefined
    const descriptor = settingsProvider.describe({}).find((d) => d.ns === ROUTER_SETTINGS_NAMESPACE)
    if (descriptor?.user === undefined || descriptor.user === null) return undefined
    if (typeof descriptor.user !== 'object' || Array.isArray(descriptor.user)) return undefined
    return descriptor.user as Record<string, unknown>
  }

  // ── Per-agent router state ───────────────────────────────────────────
  const agentStates = new WeakMap<Agent, RouterState>()

  function stateFor(agent: Agent): RouterState | undefined {
    return agentStates.get(agent)
  }

  function ensureState(agent: Agent): RouterState {
    let state = agentStates.get(agent)
    if (state === undefined) {
      state = createRouterState()
      agentStates.set(agent, state)
    }
    return state
  }

  // ── Model availability probe (ctx.llm-backed, memoized) ─────────────
  // pi's modelRegistry.find is replaced by "does a registered adapter resolve
  // this provider/model?" — checked once per config and cached (see
  // `modelCache` above; cleared on every config refresh). The warmers
  // populate the sync set before the pure routing functions run.
  async function warmModel(provider: string, model: string): Promise<boolean> {
    const key = `${provider}/${model}`
    const cached = modelCache.get(key)
    if (cached !== undefined) return cached
    try {
      await ctx.llm.resolveModelInfo(provider, model)
      modelCache.set(key, true)
      return true
    } catch {
      modelCache.set(key, false)
      return false
    }
  }

  async function warmTier(tier: Tier): Promise<void> {
    for (const ref of getConfig().tiers[tier].models) {
      await warmModel(ref.provider, ref.model)
    }
  }

  function modelAvailable(provider: string, model: string): boolean {
    return modelCache.get(`${provider}/${model}`) === true
  }

  async function resolveBestModel(
    tier: Tier,
    state: RouterState,
  ): Promise<ResolvedModel | null> {
    await warmTier(tier)
    return findBestModelForTier(
      tier,
      getConfig(),
      modelAvailable,
      cooldownPredicate(state.modelCooldowns, Date.now()),
    )
  }

  // ── Model-selection carrier (SPEC §2.2, §2.3) ──────────────────────
  /**
   * Which contract this agent's harness offers, memoized per agent.
   *
   * The probe is cheap, but it runs inside `agent/inbox/inserted`, which fires
   * on every insertion — including runtime-context injection and steering — so
   * the answer is cached and dropped with the state when the agent goes away.
   */
  function carrierFor(agent: Agent): Carrier {
    const state = ensureState(agent)
    if (state.carrier === null) state.carrier = detectCarrier(agent)
    return state.carrier
  }

  /**
   * Warm both tier chains so the SYNCHRONOUS pre-set can read the availability
   * memo (SPEC §2.3). `agent/inbox/inserted` cannot await, so the memo has to be
   * warm before the insertion arrives.
   *
   * @returns a promise that settles when both chains are probed.
   */
  async function warmAllTiers(): Promise<void> {
    await Promise.all([warmTier('fast'), warmTier('smart')]).catch(() => undefined)
  }

  /**
   * Write the router's selection for the NEXT step, when the harness lets us
   * (SPEC §2.3). Equal routes are skipped: `agent.model.select()` appends a
   * durable `model/selection` event and the harness emits its own switch
   * notice, so an unconditional write on every insertion would flood both.
   *
   * @param agent - the routable agent.
   * @param state - its router state.
   * @param route - the route to write; a model still in cooldown was already
   *   filtered by the resolver.
   * @param reason - what put this route on the wire, for verbose logs.
   * @returns how this route stands relative to the step that will run — see
   *   {@link StepRouteOutcome}. Callers that decide anything on the strength of
   *   "this step runs on `route`" must accept `written` AND `already-current`;
   *   treating only `written` as success is what let orchestration start on a
   *   step whose model the pre-set had resolved but not needed to change
   *   (ALIGNMENT §R18.16).
   */
  function selectStepRoute(
    agent: Agent,
    state: RouterState,
    route: ResolvedModel,
    reason: string,
  ): StepRouteOutcome {
    const model = modelSeam(agent)
    if (model === undefined) return 'no-seam'
    const target: PresetRoute = { provider: route.provider, model: route.modelId }
    if (sameRoute(model.current(), target)) {
      // The step already runs on this route. No write is needed, but the route
      // IS in force — that is the fact callers need, and it is not the same as
      // "the pre-set did nothing".
      vlog(`select: ${route.provider}/${route.modelId} already in force (tier ${route.tier}, ${reason})`)
      return 'already-current'
    }
    try {
      model.select(target)
    } catch (error: unknown) {
      // `agent/inbox/inserted` is a fire-and-forget emit and the harness
      // contains listener throws, but a swallowed throw here would mean the
      // pre-set silently stopped working. Report it once per agent.
      if (!state.selectFailureReported) {
        state.selectFailureReported = true
        ctx.logger.warn(
          `[shift-router] agent.model.select() failed (${reason}); routing falls back to the session selection: ${String(error)}`,
        )
      }
      return 'failed'
    }
    vlog(`select: ${route.provider}/${route.modelId} (tier ${route.tier}, ${reason})`)
    return 'written'
  }

  // ── Verbose logging helper ──────────────────────────────────────────
  function vlog(message: string): void {
    if (getConfig().ux.routerLogVerbose) ctx.logger.info(`[shift-router] ${message}`)
  }

  // ── The LLM Judge (fast-tier chain walk via ctx.llm) ────────────────
  const judgeStreamCall: JudgeStreamCall = (provider, model, prompt, signal) =>
    defaultJudgeStreamCall(ctx, prompt, provider, model, signal, getConfig().routing.judgeMaxTokens)

  /**
   * Resolve the decision endpoint's key through the harness credential seam
   * (SPEC §6.6). Optional on purpose: a deployment may mount no credentials
   * provider, and then a `decision` judge simply cannot authenticate — the
   * ladder falls to the Fast chain instead of the plugin failing to load.
   * Resolution is per judgement, so a rotated key reaches the next verdict.
   */
  const resolveCredentialValue = async (ref: string): Promise<string | undefined> => {
    const credentials = ctx.get('credentials')
    if (!credentials) return undefined
    const resolved = await credentials.resolve(ref as CredentialRef)
    return resolved?.value
  }

  /**
   * The two callers the ladder walk uses (SPEC §6.3): the harness stream for a
   * `chat` entry and the decision transport for a `decision` one. The decision
   * call is built per judgement so a live config edit (base URL, key reference)
   * takes effect on the next turn without a reload.
   */
  const judgeCalls: JudgeCalls = {
    chat: judgeStreamCall,
    decision: (entry, prompt, signal) => {
      // Optional-chained throughout: `apply` deep-merges the composition over
    // DEFAULT_CONFIG so this object normally exists, but a hand-edited row can
    // hand us `judge: null`, and no configuration should be able to abort the
    // boot from a diagnostic (ALIGNMENT §R3).
    const judgeCfg = getConfig().routing?.judge
      return createDecisionCall({
        baseUrl: judgeCfg.decision.baseUrl,
        apiKeyRef: judgeCfg.decision.apiKeyRef,
        resolveKey: resolveCredentialValue,
        log: vlog,
      })(entry, prompt, signal)
    },
  }

  // ── Warm the availability memo before the agent can be driven ───────
  //
  // The pre-set below runs in a SYNCHRONOUS emit and can only read the memoized
  // availability map, so that map must already be warm when the first insertion
  // arrives. Two things can empty it: a config refresh (which clears it) and a
  // plugin load that happens after an agent already exists.
  //
  // `agent/created` is a SERIAL event, and the factory awaits it before
  // releasing queued work — so warming here is the one placement that is both
  // early enough and awaited. Warming only from `apply()` would leave the
  // mid-session refresh window open, and the pre-set would silently resolve
  // nothing (SPEC §2.3).
  ctx.on('agent/created', async ({ agent }) => {
    if (!isRoutableAgent(agent)) return
    if (carrierFor(agent) !== 'select') return
    const cfg = getConfig()
    // `manual` still needs a warm memo: a `/route-force` issued later resolves
    // through the same availability predicate (ALIGNMENT §R18.15).
    if (!cfg.enabled || cfg.routing.mode === 'off') return
    await warmAllTiers()
  })

  // ── Pre-set the next step's model (the `select` carrier, SPEC §2.3) ─
  //
  // On a `select` carrier the loop snapshots the step's provider/model BEFORE
  // dispatching `agent/pre-step` (0.2.2 `agent-loop/src/agent.ts:294`), so the
  // Judge — which runs in that waterfall — can only reach the NEXT step. The
  // one public point that runs earlier is the synchronous `agent/inbox/inserted`
  // emit: `agent.send()` splices (emitting) and only then wakes the driver, and
  // the driver's first act is that snapshot.
  //
  // So: pre-set synchronously here, correct asynchronously in `agent/pre-step`.
  // The write is idempotent (an equal route is skipped), because this event
  // fires for EVERY insertion — runtime-context injection, steering, a tool's
  // `additionalContexts` — not once per turn.
  ctx.on('agent/inbox/inserted', ({ agent }) => {
    if (carrierFor(agent) !== 'select') return
    if (!isRoutableAgent(agent)) return
    const cfg = getConfig()
    if (!cfg.enabled || cfg.routing.mode === 'off') return
    const state = ensureState(agent)
    // `manual` means "no Judge, but explicit `/route-force` overrides apply"
    // (README, SPEC §2.3). On the `request` carrier that override is applied in
    // the `agent/request` waterfall; on this carrier the waterfall is forbidden
    // from changing the route, so the override can only land here. Skipping the
    // pre-set in `manual` therefore made `/route-force` answer "Forcing Fast"
    // and change nothing at all (ALIGNMENT §R18.15).
    if (cfg.routing.mode !== 'auto' && !state.manualOverride.active) return
    // A released session runs on its OWN model (§2 step 2), so the pre-set must
    // not keep overwriting what it just handed back.
    if (!canPreset(state)) return
    // Warming cannot be awaited here; the memo is refilled at load and on every
    // config refresh, so a resolvable route is normally already cached.
    const route = resolvePresetSelection(
      state,
      cfg,
      modelAvailable,
      cooldownPredicate(state.modelCooldowns, Date.now()),
    )
    if (route === null) return
    // Remember the session's own choice BEFORE the first overwrite. A release
    // has to put the turn back on it, and after this write `agent.model.current()`
    // no longer holds it.
    if (state.sessionRoute === null) {
      const seam = modelSeam(agent)
      const current = seam?.current()
      if (current !== undefined) state.sessionRoute = { ...current }
    }
    const outcome = selectStepRoute(agent, state, route, 'pre-set')
    if (!routeInForce(outcome)) return
    // The tier that will SERVE the next step. Recorded separately from
    // `currentTier` because that one follows the Judge's verdict, while this
    // step's model was already snapshotted (SPEC §2.3, §7.1 condition 4).
    //
    // Recorded even when no write was needed: `already-current` means the step
    // already runs on `route`, which is exactly the fact the orchestration gate
    // must read. Recording only on `written` left `presetTier` null whenever the
    // resolved route happened to equal the session's current selection — a
    // common state, not an exotic one — and the gate then fell back to the
    // Judge's verdict, which on this carrier describes the NEXT step. That is
    // how a CTO prompt could start on a Fast step (ALIGNMENT §R18.16).
    state.presetTier = route.tier
    state.presetWritten = routeOf(route)
    applyModelSwitch(route, state)
  })

  // ── Turn start: classify + route + (maybe) orchestrate ──────────────
  ctx.on('agent/pre-step', async (
    { agent, messages, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    if (!isRoutableAgent(agent) || step !== 1) return next()
    const cfg = getConfig()

    const state = ensureState(agent)

    // Orchestration is single-turn (SPEC §7.3). If it is still active at the
    // start of a NEW turn, the previous turn never reached its stop boundary
    // (abort, crash) — sweep the leak so the caps and the CTO prompt do not
    // bleed into unrelated turns. Swept before every gate below (disabled,
    // mode) so turning routing off mid-run cannot strand an active loop.
    if (state.orchestration.active) {
      resetOrchestration(state)
      vlog('🪄 swept leaked orchestration state from an interrupted turn')
    }

    if (!cfg.enabled) return next()

    // Mode gate: `manual` skips the judge and auto-switching (only explicit
    // `/route-force` overrides apply); `off` makes the router fully passive
    // for model selection. Both still need router state for `/route-force`.
    if (cfg.routing.mode !== 'auto') return next()

    const prompt = messagesToText(messages, cfg.routing.judgePromptCap)
    if (!prompt.trim()) return next()

    const t0 = Date.now()
    vlog(`turn start — prompt: "${prompt.slice(0, 80).replace(/\n/g, ' ')}${prompt.length > 80 ? '…' : ''}"`)

    // The judge shares the cooldown map with the turn path: a judge-side
    // 429/5xx marks the model so both the next judge call and the turn path
    // skip it without re-burning the failure.
    const failoverPolicy = {
      baseMs: cfg.failover.baseMs,
      maxMs: cfg.failover.maxMs,
      startAttempts4xx: cfg.failover.startAttempts4xx,
    }
    let judgeResult: JudgeResult = { tier: 'fast', source: 'fallback' }
    try {
      judgeResult = await classify(
        prompt,
        judgeChainFor(cfg),
        judgeCalls,
        cfg.routing.judgeTimeout,
        cooldownPredicate(state.modelCooldowns, Date.now()),
        (provider, model, code) => markModelFailed(state.modelCooldowns, provider, model, Date.now(), code, failoverPolicy),
        signal,
      )
    } finally {
      if (cfg.ux.routerLogVerbose) {
        const badges = { fast: 'f', smart: 's' } as const
        const window = state.window
          .map((entry) => (entry.hold ? 'h' : badges[entry.tier]))
          .join('')
        vlog(
          `judge: ${judgeResult.tier} (${judgeResult.source})` +
            (judgeResult.confidence !== undefined ? ` conf=${judgeResult.confidence.toFixed(2)}` : '') +
            (judgeResult.reason !== undefined ? ` reason=${judgeResult.reason}` : '') +
            (judgeResult.orchestrate !== undefined ? ` orchestrate=${judgeResult.orchestrate}` : '') +
            `, window=[${window}]`,
        )
      }
    }

    // Captured before the switch, so the notice can name both ends of the move.
    const previous = {
      tier: state.currentTier,
      provider: state.currentProvider,
      model: state.currentModelId,
    }

    // Routing decision (upgrade is instant; downgrade waits for the window).
    await warmTier('fast')
    await warmTier('smart')
    const result = processRoute(judgeResult, state, cfg, modelAvailable, Date.now())
    if (result.switchTo) {
      applyModelSwitch(result.switchTo, state)
      vlog(`decision: ${result.action} → ${result.switchTo.provider}/${result.switchTo.modelId} (${Date.now() - t0}ms)`)
    } else if (!result.released && !state.currentModelId && state.currentTier) {
      // First turn with no model yet — resolve one for the current tier,
      // skipping models in cooldown (mirrors pi's first-turn behavior).
      const m = await resolveBestModel(state.currentTier, state)
      if (m) {
        applyModelSwitch(m, state)
        vlog(`decision: initial → ${m.provider}/${m.modelId}`)
      }
    }
    // A verdict — decisive or held — is what makes `currentTier` authoritative
    // for the pre-set instead of `routing.initialTier` (SPEC §2.3). A RELEASE is
    // not a verdict, so it leaves the session on its own selection.
    if (!result.released) {
      state.decided = true
      // A working Judge means the router owns selection again, so the pre-set
      // resumes writing on the next insertion.
      state.released = false
    }
    recordLastDecision(state, judgeResult, result)
    // Consumed by `agent/request` for every step of this turn; the next turn's
    // pre-step overwrites it.
    state.releaseTurn = result.released
    if (result.released) {
      // SPEC §2 step 2, on the `select` carrier. The pre-set already wrote this
      // router's route BEFORE this waterfall learned there is no Judge, and
      // `agent/request` cannot undo it either (it may not propose a route
      // there). So the release is completed here: stop the pre-set from writing
      // again, and hand the session back the route it had.
      state.released = true
      const sessionRoute = state.sessionRoute
      if (carrierFor(agent) === 'select' && sessionRoute !== null) {
        const seam = modelSeam(agent)
        if (seam !== undefined && !sameRoute(seam.current(), sessionRoute)) {
          try {
            seam.select(sessionRoute)
          } catch (error: unknown) {
            if (!state.selectFailureReported) {
              state.selectFailureReported = true
              ctx.logger.warn(`[shift-router] restoring the session model failed: ${String(error)}`)
            }
          }
        }
      }
      state.presetWritten = null
      state.presetTier = null
      vlog(
        'decision: RELEASE — every judge rung failed, so this turn runs on the ' +
          'session\'s own model (no switch, no orchestration)',
      )
    } else if (result.held) {
      vlog('decision: HOLD — the verdict is below minConfidence, keeping the current tier')
    }
    // A decision endpoint resolves an alias and reports the real id
    // (`jev-latest` → `jev-1.13.0`). Logging the move is what makes an alias
    // safe to default to: without it a vendor-side version change would shift
    // the distribution behind θ invisibly (SPEC §6.6).
    if (judgeResult.resolvedModel !== undefined && judgeResult.resolvedModel !== state.judgeResolvedModel) {
      const previousJudgeModel = state.judgeResolvedModel
      state.judgeResolvedModel = judgeResult.resolvedModel
      vlog(
        previousJudgeModel === null
          ? `judge model: ${judgeResult.resolvedModel}`
          : `judge model moved: ${previousJudgeModel} → ${judgeResult.resolvedModel}`,
      )
    }

    // SPEC §13.1 — decide what the session is told. The router overrides the wire
    // model per request and never touches the session's selected model, so
    // without this message a stock profile cannot see the router act at all.
    // Read once: the field decides both the correction below and whether the
    // notice must say the verdict only reaches the next step (SPEC §13.1).
    const selectCarrier = carrierFor(agent) === 'select'
    const notice: RouteNoticeInput = {
      action: result.action,
      fromTier: previous.tier,
      fromProvider: previous.provider,
      fromModel: previous.model,
      toTier: state.currentTier,
      toProvider: state.currentProvider,
      toModel: state.currentModelId,
      judgeTier: judgeResult.tier,
      judgeSource: judgeResult.source,
      held: result.held,
      released: result.released,
      elapsedMs: Date.now() - t0,
      ...(judgeResult.confidence !== undefined ? { confidence: judgeResult.confidence } : {}),
      ...(judgeResult.reason !== undefined ? { reason: judgeResult.reason } : {}),
      ...(judgeResult.orchestrate !== undefined ? { orchestrate: judgeResult.orchestrate } : {}),
      carrier: selectCarrier ? 'select' : 'request',
    }

    // Task-level orchestration needs BOTH signals: the turn actually runs Smart
    // (so the CTO prompt never lands on a Fast model) and the Judge's own
    // verdict is complex (a Fast verdict that merely stayed on Smart is not
    // evidence — upstream v1.9.0's 43/164 defect). A blocking delegate tool is
    // the third precondition, because the Harness `subagent` tool returns before
    // the worker result exists (SPEC §7.1, §7.6).
    const delegateAvailable = toolAvailable(ctx.tools, DELEGATE_TOOL)
    // SPEC §7.1 condition 4 promises the CTO prompt never lands on a non-Smart
    // RUN. That gate was written against `decisionTier`, which is what the Judge
    // decided — and on a `request` carrier that is also what runs, because the
    // wire is replaced later in the same step. On a `select` carrier it is not:
    // the step's model was snapshotted from the PRE-SET, so the Judge's `smart`
    // verdict reaches only the next step. Gating on the verdict alone would
    // start a CTO run on a Fast step, so the tier that actually serves this
    // step must agree before the orchestrator prompt is switched on.
    // Consumed, not carried forward: the pre-set records the tier that serves
    // THIS step's request, and a turn whose pre-set wrote nothing must not
    // inherit the previous turn's answer (SPEC §2.3, §7.1 condition 4).
    const runTier = selectCarrier ? (state.presetTier ?? result.decisionTier) : result.decisionTier
    state.presetTier = null
    const orchestrationDecision = {
      decisionTier: runTier,
      held: result.held,
      judgeTier: judgeResult.tier,
    }
    if (shouldOrchestrate(cfg, orchestrationDecision, delegateAvailable, judgeResult.orchestrate)) {
      // The prompt IS the task goal for the audit's goal-alignment check; it is
      // captured here because this is the moment the task starts.
      enterOrchestration(state, prompt)
      // Race-free self-check: this is the first moment the router really is
      // about to delegate, so an absent selection service is now a fact about
      // the deployment rather than a mount-ordering artefact (SPEC §7.4).
      checkWorkerModelSelection(readWorkerModelSelection(ctx))
      vlog(
        `🪄 orchestrating: decisionTier=${result.decisionTier} verdict=${judgeResult.tier}` +
          (judgeResult.orchestrate !== undefined ? ` judgeOrchestrate=${judgeResult.orchestrate}` : '') +
          ' — orchestrator prompt active',
      )
    }

    // ── The `select` carrier: the Judge's verdict reaches the NEXT step ──
    //
    // This waterfall already ran AFTER the loop snapshotted this step's
    // selection (SPEC §2.3), so writing it here can only steer step 2..n. That
    // is the documented trade-off, not an oversight: a single-step turn runs on
    // the tier the synchronous pre-set chose. A RELEASE writes nothing at all,
    // because "no routing" means the session keeps its own model.
    if (selectCarrier && !result.released) {
      const next = await resolveBestModel(state.currentTier, state)
      if (next !== null) {
        selectStepRoute(agent, state, next, 'verdict')
        applyModelSwitch(next, state)
      }
    }

    const decision = await next()
    if (decision.kind === 'reject') return decision
    // A notice is news when the route moved. In verbose mode every judged turn
    // reports, because that is what `ux.routerLogVerbose` promises — a promise a
    // log ring no stock profile exports cannot keep (SPEC §13).
    //
    // A RELEASE is the one exception: it repeats every turn the Judge stays
    // unavailable, so a per-turn line would be noise about a condition that has
    // not changed. The session hears it once, on the turn routing actually
    // stopped (SPEC §13.1).
    if (result.released) {
      if (state.noJudgeNoticed) return decision
      state.noJudgeNoticed = true
    } else if (!routeChanged(notice) && !cfg.ux.routerLogVerbose) {
      return decision
    }
    const { text, summary } = formatRouteNotice(notice, {
      fast: tierLabel('fast', cfg),
      smart: tierLabel('smart', cfg),
    })
    // The router's job IS model selection: pick which model runs this turn.
    // v4 session admission rejects the v3 `{ kind: 'plugin', plugin: '...' }`
    // wrapper outright ("format v4 message requires a producer-owned source
    // kind"). The producer-owned analogue — the one upstream `dsh-agent` uses
    // for its own model-switch notice (modelSwitchNotice, dsh-agent/lib/index.js)
    // — is `{ kind: 'model-selection', form: 'notice', summary }`. Sharing the
    // kind keeps the durable log a single producer-owned vocabulary; the
    // `summary` and the `[shift-router]`-prefixed text make the origin
    // unambiguous in any consumer that distinguishes them. (ALIGNMENT §R14.)
    return {
      ...decision,
      messages: [
        ...decision.messages,
        createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: 'model-selection', form: 'notice', summary },
        }),
      ],
    }
  })

  // ── Per-step model override (the `request` carrier, SPEC §2.2) ──────
  //
  // On a `select` carrier this handler must NOT propose a provider/model
  // change: the loop snapshotted the step's selection before `agent/pre-step`
  // and rejects a later change with a hard error, which would fail the whole
  // turn. There the wire already carries the router's choice — it was written
  // through `agent.model.select()` before the snapshot — so this handler only
  // records the facts `agent/request-error` attributes against.
  ctx.on('agent/request', async (
    { agent },
    next,
  ): Promise<LlmCallConfig> => {
    if (!isRoutableAgent(agent)) return next()
    const cfg = getConfig()
    if (!cfg.enabled || cfg.routing.mode === 'off') return next()
    const state = stateFor(agent)
    if (!state) return next()

    const incoming = await next()

    const recordWire = (wire: LlmCallConfig): LlmCallConfig => {
      state.lastRequestProvider = wire.provider ?? null
      state.lastRequestModel = wire.model ?? null
      return wire
    }

    if (carrierFor(agent) === 'select') {
      // The manual override already reached the wire through the pre-set
      // (SPEC §2.3), so re-applying it here would be a rejected no-op at best.
      // A release passes through untouched, exactly as on the other carrier.
      return recordWire(incoming)
    }

    const recordLastRequest = (wire: LlmCallConfig): void => {
      recordWire(wire)
    }

    // Manual override: user forced a tier/model for this turn.
    if (state.manualOverride.active) {
      let wire: LlmCallConfig = incoming
      if (state.manualOverride.provider && state.manualOverride.modelId) {
        wire = { ...incoming, provider: state.manualOverride.provider, model: state.manualOverride.modelId }
      } else if (state.manualOverride.tier) {
        const m = await resolveBestModel(state.manualOverride.tier, state)
        if (m) wire = { ...incoming, provider: m.provider, model: m.modelId }
      }
      recordLastRequest(wire)
      return wire
    }

    // Manual mode never auto-switches models; it only honors overrides.
    if (cfg.routing.mode !== 'auto') {
      recordLastRequest(incoming)
      return incoming
    }

    // Rung 3 released this turn (SPEC §2 step 2): with no Judge there is no
    // router, so the request keeps the model the session already had. This is
    // what "as if the plugin were not installed" means on the wire — and it is
    // not a downgrade, because the model is the user's own selection rather
    // than a tier this plugin chose. Checked after the manual override, so
    // `/route-force` keeps working with a dead Judge.
    if (state.releaseTurn) {
      recordLastRequest(incoming)
      return incoming
    }

    // Steady state: keep the router's current tier model, re-resolving for
    // cooldown health — after `agent/request-error` marks a model down, the
    // retry lands on the next healthy model in the SAME tier.
    const m = await resolveBestModel(state.currentTier, state)
    if (!m) {
      recordLastRequest(incoming)
      return incoming
    }
    if (incoming.provider === m.provider && incoming.model === m.modelId) {
      recordLastRequest(incoming)
      return incoming
    }
    vlog(`model: ${incoming.provider}/${incoming.model} → ${m.provider}/${m.modelId} (tier ${m.tier})`)
    const wire = { ...incoming, provider: m.provider, model: m.modelId }
    recordLastRequest(wire)
    return wire
  })

  // ── Runtime failover: 429/5xx → cooldown + same-tier retry ──────────
  ctx.on('agent/request-error', async (
    { agent, provider, failure },
    next,
  ): Promise<RequestErrorAction> => {
    if (!isRoutableAgent(agent)) return next()
    const cfg = getConfig()
    // Failover is an auto-mode behavior: manual mode hands control to the
    // user, off mode is fully passive.
    if (!cfg.enabled || cfg.routing.mode !== 'auto') return next()
    const state = stateFor(agent)
    if (!state) return next()
    if (state.manualOverride.active) return next() // user forced a model — don't override

    const det = detectFailoverError(failure)
    if (!det) return next() // auth/config/network — not failover-worthy

    // Attribute the failure to the exact model this agent last put on the
    // wire for the failed provider (recorded in `agent/request`), falling
    // back to the router's current model. No session-event archaeology.
    let model: string | null = null
    if (state.lastRequestProvider === provider) model = state.lastRequestModel
    if (!model && state.currentProvider === provider) model = state.currentModelId
    if (!model) return next()

    const now = Date.now()
    markModelFailed(state.modelCooldowns, provider, model, now, det.code, {
      baseMs: cfg.failover.baseMs,
      maxMs: cfg.failover.maxMs,
      startAttempts4xx: cfg.failover.startAttempts4xx,
    })

    // Fail over within the tier that owns the failed model.
    const failTier = findTierForModel(cfg, provider, model) ?? state.currentTier
    const fallback = findFailoverModel(
      failTier,
      cfg,
      modelAvailable,
      state.modelCooldowns,
      now,
      modelKey(provider, model),
    )

    if (!fallback) {
      // Tier exhausted — every model in cooldown. Keep current (the loop
      // closes the step with the failure); the next turn re-resolves.
      vlog(`⚠ ${provider}/${model} failed (${det.code}) — all ${failTier} models in cooldown, keeping current`)
      return next()
    }

    if (carrierFor(agent) === 'select') {
      // SPEC §8.5. The step's selection is frozen once preparation starts, so a
      // retry would re-propose the same route and the loop's guard would fail
      // the turn with a harness error instead of the model error the user needs
      // to see. Record the cooldown (done above) and steer the NEXT step onto
      // the healthy route instead; the current step closes with its real cause.
      const moved = routeInForce(selectStepRoute(agent, state, fallback, 'failover'))
      vlog(
        `⚠ ${provider}/${model} failed (${det.code}) → cooldown; ` +
          (moved
            ? `next step moves to ${fallback.provider}/${fallback.modelId}`
            : `next step keeps the session selection`),
      )
      return next()
    }

    vlog(`⚠ ${provider}/${model} failed (${det.code}) → cooldown, retry on ${fallback.provider}/${fallback.modelId}`)
    // `{ kind: 'retry' }` makes the loop rebuild the request; the
    // `agent/request` waterfall above picks the fallback model.
    return { kind: 'retry' }
  })

  // ── Turn end: release one-turn state ────────────────────────────────
  ctx.on('agent/turn-stopping', async ({ agent }): Promise<void> => {
    const state = stateFor(agent)
    if (!state) return
    if (state.manualOverride.active) clearManualOverride(state)
    if (!state.orchestration.active) return

    // ── Acceptance audit (C1) ──────────────────────────────────────────
    // Snapshot the evidence BEFORE releasing the orchestration state, then run
    // the audit. The deterministic half is free and completes here; the LLM
    // half is deliberately DETACHED — awaiting an auditor call at the turn
    // boundary would delay the user's turn by up to `audit.timeoutMs`, and the
    // whole point of the audit is that it is a safety net, not a gate. The
    // result lands in `state.lastAudit` for `/router status` whenever it
    // settles, and a failure can only ever add a violation.
    const cfg = getConfig()
    const orch = state.orchestration
    const auditInput = {
      spawned: orch.spawned,
      done: orch.done,
      rounds: orch.rounds,
      maxRounds: cfg.orchestration.maxRounds,
      escalations: orch.escalations,
      escalationThreshold: cfg.orchestration.escalationThreshold,
      capReason: capReason(state, cfg),
      finalText: orch.ctoSummary ?? '',
      workerResults: orch.workerResults.join('\n\n--- worker result ---\n\n'),
      goal: orch.goal ?? undefined,
      enabled: cfg.orchestration.audit.enabled,
    }
    // The auditor runs on the Fast tier, cooldown-filtered by the same
    // predicate the router uses, so it can never re-burn a route this turn
    // just cooled down (and is skipped entirely when all of them are cooling).
    const auditEndpoints = (cfg.tiers.fast.models ?? [])
      .slice()
      .sort((a, b) => a.priority - b.priority)
      .map((ref) => ({ provider: ref.provider, model: ref.model }))
    const now = Date.now()
    const auditOptions = {
      endpoints: auditEndpoints,
      isCool: cooldownPredicate(state.modelCooldowns, now),
      timeoutMs: cfg.orchestration.audit.timeoutMs,
      promptCap: cfg.orchestration.audit.promptCap,
    }
    const auditStreamCall: AuditStreamCall = (provider, model, prompt, signal) =>
      streamAssistantText(
        ctx,
        AUDITOR_SYSTEM_PROMPT,
        prompt,
        provider,
        model,
        signal,
        1000,
      )

    const cappedEarlier = capHit(state, cfg)
    exitOrchestration(state)
    vlog('🪄 orchestration turn ended — exited orchestrator state')
    if (cappedEarlier) {
      vlog('🪄 orchestration cap hit — turn closed, orchestrator state released')
    }

    // Detached on purpose (see above). It touches only the captured snapshot
    // plus `state.lastAudit`, so a reload mid-audit cannot break anything.
    void auditOrchestration(auditInput, auditOptions, auditStreamCall)
      .then((audit) => {
        state.lastAudit = audit
        if (audit.violations.length > 0) {
          // A stock profile has no log sink (§13), so the command surface is
          // what makes this readable — but log it too where a sink exists.
          ctx.logger.warn(
            '[shift-router] acceptance audit flagged %d issue(s): %s',
            audit.violations.length,
            audit.violations.join(' | '),
          )
        } else if (cfg.ux.routerLogVerbose) {
          vlog(`✓ acceptance audit clean (workers ${auditInput.done}/${auditInput.spawned})`)
        }
      })
      .catch((error) => {
        // Belt and braces: auditOrchestration already converts failures into
        // violations, so reaching here means a bug in the audit itself.
        ctx.logger.warn('[shift-router] acceptance audit failed: %s', String(error))
      })
  })

  // ── Orchestration hard caps (enforced, not just prompted) ──────────
  // While an orchestration turn is active, the router counts each `delegate`
  // call as one round and each failed worker result as one escalation. Once
  // `capHit()` is true the delegate tool is denied outright and the system-prompt
  // section switches to a "wrap up" notice. The asynchronous `subagent` tool is
  // denied too, so a model cannot bypass the accounting with a launch receipt.
  ctx.on('tools/pre-execute', async (exec: ToolExecution, next): Promise<PreToolDecision> => {
    if (exec.name === DELEGATE_TOOL) {
      const agent = exec.agent
      const state = agent ? stateFor(agent) : undefined
      const cfg = getConfig()
      if (!state?.orchestration.active || !cfg.enabled || cfg.routing.mode !== 'auto') {
        return { kind: 'deny', reason: `${DELEGATE_TOOL}: available only during an orchestrated turn` }
      }
      if (capHit(state, cfg)) {
        return {
          kind: 'deny',
          reason: `dsh-shift-router: ${capReason(state, cfg) ?? 'orchestration cap reached'} — stop delegating and wrap up the task now`,
        }
      }
      state.orchestration.rounds += 1
      state.orchestration.spawned += 1
      vlog(`🪄 orchestration delegation ${state.orchestration.rounds}/${cfg.orchestration.maxRounds} (${DELEGATE_TOOL} call)`)
      return next()
    }
    if (exec.name !== SUBAGENT_TOOL) return next()
    const agent = exec.agent
    const state = agent ? stateFor(agent) : undefined
    if (!state?.orchestration.active) return next()
    const cfg = getConfig()
    if (!cfg.enabled || cfg.routing.mode !== 'auto') return next()
    if (toolAvailable(ctx.tools, DELEGATE_TOOL)) {
      // `subagent` returns before the worker finishes; accepting it here would
      // bypass the accounting the delegate tool exists for.
      return {
        kind: 'deny',
        reason: 'dsh-shift-router: use the delegate tool while orchestrating — subagent returns before the worker result exists',
      }
    }
    if (capHit(state, cfg)) {
      // One authority for the reason (capReason) so this deny and the prompt's
      // wrap-up notice can never disagree about which cap fired.
      return {
        kind: 'deny',
        reason: `dsh-shift-router: ${capReason(state, cfg) ?? 'orchestration cap reached'} — stop delegating and wrap up the task now`,
      }
    }
    // Rounds count at DISPATCH (a deliberate divergence: a dispatched
    // delegation has already spent budget, so this keeps maxRounds a true
    // ceiling), and `spawned` tracks the same event for the audit's
    // completeness check.
    state.orchestration.rounds += 1
    state.orchestration.spawned += 1
    vlog(`🪄 orchestration delegation ${state.orchestration.rounds}/${cfg.orchestration.maxRounds} (subagent call)`)
    return next()
  })

  ctx.on('tools/result', (exec: ToolExecution, result: Readonly<ToolExecutionResult>): undefined => {
    if (exec.name === DELEGATE_TOOL) {
      const agent = exec.agent
      const state = agent ? stateFor(agent) : undefined
      if (!state?.orchestration.active) return undefined
      const text = result.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      // A denied call (cap, not-orchestrating) never counted a dispatch; it must
      // not advance `done` or the failure streak.
      if (result.isError && isDelegateRejection(text)) return undefined
      const cfg = getConfig()
      state.orchestration.done += 1
      appendWorkerResult(state.orchestration.workerResults, text, cfg.orchestration.audit.promptCap)
      recordWorkerOutcome(state, cfg, !result.isError)
      vlog(
        `🪄 worker ${result.isError ? 'failed' : 'succeeded'} — done ${state.orchestration.done}/${state.orchestration.spawned}`,
      )
      return undefined
    }
    if (exec.name !== SUBAGENT_TOOL) return undefined
    const agent = exec.agent
    const state = agent ? stateFor(agent) : undefined
    if (!state?.orchestration.active) return undefined
    const cfg = getConfig()
    state.orchestration.done += 1
    // Collect the worker's own words as audit evidence (C1). Bounded from the
    // audit's prompt cap, and only for orchestration runs — this is the
    // grounding the deterministic half cannot check on its own.
    appendWorkerResult(
      state.orchestration.workerResults,
      result.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n'),
      cfg.orchestration.audit.promptCap,
    )
    recordWorkerOutcome(state, cfg, !result.isError)
    if (result.isError) {
      vlog(
        `🪄 worker failed (streak ${state.orchestration.workerFailStreak}/${cfg.orchestration.escalationThreshold},` +
          ` escalations ${state.orchestration.escalations}/${cfg.orchestration.escalationThreshold})`,
      )
    } else {
      vlog('🪄 worker succeeded — failure streak reset')
    }
    return undefined
  })

  // ── Telemetry + recovery from assistant messages ────────────────────
  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    if (event.type !== 'assistant/message') return

    // ── Worker usage → the delegating task's ledger (C3) ────────────────
    // Upstream read a worker's cost off the subagent tool result; DSH reports
    // the child's own usage on ITS session events, and `dsh-subagent` stamps
    // `header.parentSession`, so attribution is exact
    // rather than inferred. A worker is one ledger row, accumulated across all
    // of its messages.
    if (session.header.origin === 'subagent') {
      const usage = event.data.usage
      const parentId = session.header.parentSession
      if (!usage || parentId === undefined) return
      const parent = ctx.agents.get(parentId)
      const parentState = parent ? stateFor(parent) : undefined
      if (!parentState?.orchestration.active) return
      const workerCfg = getConfig()
      const workerTokens = {
        input: usage.inputTokens,
        output: usage.outputTokens,
        cacheRead: usage.cacheReadTokens ?? 0,
        cacheWrite: usage.cacheWriteTokens ?? 0,
      }
      const { provider: workerProvider, model: workerModel } = event.data.message.source
      const workerCost = estimateCost(
        getModelPricing(workerCfg.pricing, workerProvider, workerModel),
        workerTokens,
      )
      // Wall time the worker has been alive; the session's own creation time is
      // the spawn instant, so no separate spawn bookkeeping is needed.
      const startedAt = session.header.createdAt
      const elapsedMs = startedAt > 0 ? Date.now() - startedAt : null
      recordWorkerSpend(
        parentState.orchestration,
        session.header.id,
        workerCost,
        workerTokens.output,
        elapsedMs,
        workerCfg.orchestration.workerLedgerCap,
      )
      vlog(
        `🪄 worker ${session.header.id} spent $${workerCost.toFixed(4)}` +
          ` (task total $${parentState.orchestration.spend.toFixed(4)})`,
      )
      return
    }

    const agent = ctx.agents.get(session.id)
    const state = agent ? stateFor(agent) : undefined
    if (!agent || !state) return

    const msg = event.data.message
    const provider = msg.source.provider
    const model = msg.source.model
    const usage = event.data.usage
    const now = Date.now()

    // The acceptance audit (C1) reads the CTO's latest message as the claim it
    // must verify. Last assistant message of an ACTIVE orchestration wins:
    // earlier ones are intermediate narration, not the acceptance report.
    if (state.orchestration.active) {
      const finalText = msg.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
        .trim()
      if (finalText.length > 0) state.orchestration.ctoSummary = finalText
    }

    // Sync what ACTUALLY ran (display only): `current*` is the router's
    // intent, these are the fact. Never lets a stale intent be shown as the
    // running model, and — deliberately — never triggers a switch.
    state.actualProvider = provider
    state.actualModel = model
    // Every completed assistant message ages the prompt cache, whether or not
    // it carried usage. Setting this only when usage exists left the state at
    // "no message has completed yet", which is what lets cache-aware routing
    // permit a downgrade while the cache is still warm.
    state.lastActivityAt = now

    // A 2xx response clears the cooldown (mirrors pi's after_provider_response).
    if (isModelInCooldown(state.modelCooldowns, provider, model, now)) {
      clearModelCooldown(state.modelCooldowns, provider, model)
      vlog(`✓ ${provider}/${model} recovered — cooldown cleared`)
    }

    if (!usage) return
    const tokens = {
      input: usage.inputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cacheReadTokens ?? 0,
      cacheWrite: usage.cacheWriteTokens ?? 0,
    }
    state.totalOutputTokens += tokens.output

    // Attribute the message to the tier that actually owns this model (a
    // manual override or a same-provider switch can run a model that isn't
    // the router's current tier).
    const cfg = getConfig()
    const tier = findTierForModel(cfg, provider, model) ?? state.currentTier
    const pricing = getModelPricing(cfg.pricing, provider, model)
    const cost = estimateCost(pricing, tokens)
    const tierUsage = state.tierUsage[tier]
    tierUsage.calls += 1
    tierUsage.tokens.input += tokens.input
    tierUsage.tokens.output += tokens.output
    tierUsage.tokens.cacheRead += tokens.cacheRead
    tierUsage.tokens.cacheWrite += tokens.cacheWrite
    tierUsage.cost += cost
    state.callLog.push({
      tier,
      provider,
      modelId: model,
      tokens,
      cost,
    })
    // Bound the attribution log so very long sessions can't grow it (and the
    // `/router stats` baseline walk) without limit.
    const callLogCap = cfg.telemetry.callLogCap
    if (state.callLog.length > callLogCap) state.callLog = state.callLog.slice(-callLogCap)

    // Throughput is intentionally not tracked here: DSH renders tok/s natively
    // (chat footer + trajectory) from decode time, which is a better
    // measurement than a wall-clock estimate would be. See SPEC §9.
    vlog(`${tokens.output} tokens (total ${state.totalOutputTokens.toLocaleString()})`)
  })

  // ── Orchestrator prompt (rendered only while orchestration is active) ──
  ctx.systemPrompt.section({
    name: 'shift-router:orchestrator',
    // Configurable placement: DSH allocates section order centrally
    // (`SECTION_ORDERS` in dsh-system-prompt) and has no slot for a
    // third-party section, so this is a deployment decision, not a literal.
    order: getConfig().ux.promptSectionOrder,
    text: (context) => {
      const agent = context.agent
      if (!agent) return ''
      const state = stateFor(agent)
      if (!state?.orchestration.active) return ''
      const cfg = getConfig()
      // The prompt must mirror the gates that enforce it: the `delegate` deny
      // at `tools/pre-execute` only fires while routing is enabled and in auto
      // mode, so rendering the CTO instruction outside those conditions would
      // ask for delegation that nothing is capping.
      if (!cfg.enabled || cfg.routing.mode !== 'auto') return ''
      // Hard cap reached → replace the orchestrator instruction with a
      // "wrap up now" notice (the delegate tool is denied at the same time).
      if (capHit(state, cfg)) return buildCapNotice(cfg)
      return buildOrchestratorPrompt(cfg, cooldownPredicate(state.modelCooldowns, Date.now()))
    },
  })

  // ── Deployment-facing tier-chain prompt variables ──────────────────
  // Expose the rendered chains so a deployment persona can reference them
  // (e.g. `Workers must use a model from {{shift_router_fast_chain}}`).
  const chainVariable = (tier: Tier): ((context: { agent?: Agent }) => string) =>
    (context) => {
      const state = context.agent ? stateFor(context.agent) : undefined
      return renderTierChain(
        getConfig().tiers[tier].models,
        state ? cooldownPredicate(state.modelCooldowns, Date.now()) : undefined,
      )
    }
  ctx.systemPrompt.variable('shift_router_fast_chain', chainVariable('fast'))
  ctx.systemPrompt.variable('shift_router_smart_chain', chainVariable('smart'))

  // ── Slash commands ─────────────────────────────────────────────────
  for (const definition of registerCommands({
    getConfig,
    // Commands may run before any turn — create the router state on demand
    // for top-level agents so `/router status` works right after startup.
    getState: (agent) => isRoutableAgent(agent) ? ensureState(agent) : undefined,
    onConfigChanged: () => {
      if (getConfig().ux.routerLogVerbose) ctx.logger.info('[shift-router] config changed')
    },
    setManualOverrideTier: (agent, tier) => setManualOverrideTier(ensureState(agent), tier),
    setManualOverrideModel: (agent, provider, model) => setManualOverrideModel(ensureState(agent), provider, model),
    clearManualOverride: (agent) => {
      const state = stateFor(agent)
      if (state) clearManualOverride(state)
    },
    subagentAvailable: () => toolAvailable(ctx.tools, SUBAGENT_TOOL),
    workerModelSelection: () => readWorkerModelSelection(ctx),
    authorizeWorkerRoutes: async (enabled) => {
      // The settings provider is namespace-agnostic: `get`/`update` take the
      // namespace, so authorising the HOST's worker-route allowlist needs no
      // ownership transfer. The namespace literal is pinned against the owning
      // package's exported constant by a test, because importing that value
      // would make a devDependency load-bearing at runtime.
      const settings = settingsProvider
      if (settings === undefined) {
        return { ok: false, reason: 'the settings service is unavailable in this composition' }
      }
      if (!settings.describe({}).some((d) => d.ns === SUBAGENT_MODEL_SELECTION_NS)) {
        return {
          ok: false,
          reason: 'this profile does not mount the harness "subagent-model-selection-settings" namespace (the web composition does; headless does not)',
        }
      }
      const routes: { provider: string; model: string }[] = []
      const seen = new Set<string>()
      for (const ref of getConfig().tiers.fast.models) {
        const key = `${ref.provider}/${ref.model}`
        if (seen.has(key)) continue
        seen.add(key)
        routes.push({ provider: ref.provider, model: ref.model })
      }
      if (routes.length === 0) {
        return { ok: false, reason: 'the Fast tier chain is empty — configure it first (/router config set-fast provider/model)' }
      }
      try {
        // `enabled: false` revokes authorisation but keeps the routes, so a
        // later re-enable does not need the chain to be re-listed.
        await settings.update(SUBAGENT_MODEL_SELECTION_NS, { enabled, allowedModels: routes })
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) }
      }
      const list = routes.map((route) => `${route.provider}/${route.model}`).join(', ')
      return { ok: true, detail: `${routes.length} route(s): ${list}` }
    },
    updateSettings,
    resetSettings,
    mutateSettings,
    userSettings,
    listProviders: () => ctx.llm.listProviders().map((p) => p.id),
    listModels: async (provider) => {
      try {
        const models = await ctx.llm.listModels(provider)
        return models.map((m) => m.id)
      } catch {
        return []
      }
    },
  })) {
    ctx.commands.register(definition)
  }

  // ── Worker-model self-check (SPEC §7.4) ───────────────────────────
  // Upstream calls per-worker tier injection mandatory. In DSH the `subagent`
  // tool's per-call provider/model only takes effect inside the host-owned
  // `subagent-model-selection-settings` allowlist (default off, and mounted by the
  // `web` composition only). We cannot enable that setting from here, so the
  // honest move is to tell the user what to turn on instead of letting workers
  // silently inherit the Smart model.
  //
  // This is an OPTIONAL dependency and must be probed, never read as
  // `ctx.subagentModelSelection`: an undeclared property read throws
  // `cannot get property "…" without inject` while the service is absent — and
  // "absent" includes the window in which a sibling row of the same include
  // group is still mounting. That throw happens inside apply and aborts the
  // whole DSH boot (regression: tests/plugin-load.test.ts).
  //
  // `ctx.inject` is the reactive half: it fires when the service attaches
  // (whenever that is), re-fires if the preference is replaced, and disposes
  // with the plugin. The `enterOrchestration` call site below is the race-free
  // half: by the time a turn actually delegates, the tree has long settled, so
  // an absent service there really does mean "this deployment has no such
  // surface" rather than "not yet".
  let workerModelWarned = false
  const checkWorkerModelSelection = (selection: WorkerModelSelection | undefined): void => {
    if (workerModelWarned) return
    if (!getConfig().enabled || getConfig().orchestration.mode !== 'auto') return
    if (getConfig().tiers.fast.models.length === 0) return
    const warning = workerModelSelectionWarning(selection)
    if (warning === null) return
    workerModelWarned = true
    ctx.logger.warn('[shift-router] %s', warning)
  }
  ctx.inject(['subagentModelSelection'], (sctx) => {
    checkWorkerModelSelection(readWorkerModelSelection(sctx))
  })

  // ── Blocking orchestration delegate (SPEC §7.6) ─────────────────────
  // The Harness `subagent` tool starts an asynchronous activation and returns
  // `started subagent <name>` immediately, so an orchestration loop that must
  // review the worker cannot use it: the launch receipt would be counted as a
  // completion (the upstream v1.9.0 defect). This tool calls the subagent
  // service directly and waits for the activation's `result`, which keeps the
  // orchestration turn single-turn and makes the accounting truthful.
  //
  // The service is an OPTIONAL dependency: a composition without it simply has
  // no delegate tool, and `shouldOrchestrate` then leaves the CTO prompt off
  // instead of promising reviews it cannot perform.
  function delegateAgentOptions(agent: Agent, state: RouterState): { provider: string; model: string } | undefined {
    const selection = readWorkerModelSelection(ctx)
    if (selection === undefined || !selection.enabled) return undefined
    const model = findBestModelForTier(
      'fast',
      getConfig(),
      modelAvailable,
      cooldownPredicate(state.modelCooldowns, Date.now()),
    )
    return model === null ? undefined : { provider: model.provider, model: model.modelId }
  }

  const buildDelegateTool = (service: Context['subagents']): ToolDefinition => ({
    name: DELEGATE_TOOL,
    description: DELEGATE_DESCRIPTION,
    parameters: DELEGATE_PARAMETERS as unknown as ToolDefinition['parameters'],
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    timeoutMs: DELEGATE_TIMEOUT_MS,
    isConcurrencySafe: (args) => typeof (args as { prompt?: unknown }).prompt === 'string',
    async execute(args, exec) {
      const prompt = typeof (args as { prompt?: unknown }).prompt === 'string'
        ? (args as { prompt: string }).prompt.trim()
        : ''
      if (prompt.length === 0) throw new Error(`${DELEGATE_TOOL}: "prompt" must be a non-empty string`)
      const agent = exec.agent
      if (agent === undefined) throw new Error(`${DELEGATE_TOOL}: no calling agent`)
      if (!isRoutableAgent(agent)) throw new Error(`${DELEGATE_TOOL}: worker sessions cannot delegate`)
      const state = stateFor(agent)
      const cfg = getConfig()
      if (!state?.orchestration.active || !cfg.enabled || cfg.orchestration.mode !== 'auto') {
        throw new Error(`${DELEGATE_TOOL}: available only during an orchestrated turn`)
      }
      if (exec.signal.aborted) throw new Error(`${DELEGATE_TOOL}: cancelled before the worker started`)
      const options = delegateAgentOptions(agent, state)
      let activation: Awaited<ReturnType<typeof startDelegate>> | undefined
      const onAbort = (): void => {
        if (activation !== undefined) void activation.dispose().catch(() => undefined)
      }
      exec.signal.addEventListener('abort', onAbort, { once: true })
      try {
        activation = await startDelegate(service, {
          parent: agent,
          prompt,
          signal: exec.signal,
          ...(options !== undefined ? { agentOptions: options } : {}),
        })
        const result = await activation.result
        if (!delegateSucceeded(result)) {
          const text = delegateResultText(result)
          throw new Error(`${delegateFailureMessage(result)}${text.length > 0 ? `\n\nWorker output:\n${text}` : ''}`)
        }
        return delegateResultText(result)
      } catch (error) {
        if (exec.signal.aborted) throw new Error(`${DELEGATE_TOOL}: cancelled`)
        throw error instanceof Error ? error : new Error(String(error))
      } finally {
        exec.signal.removeEventListener('abort', onAbort)
      }
    },
  })

  ctx.inject(['subagents'], (sctx) => {
    if (toolAvailable(ctx.tools, DELEGATE_TOOL)) {
      ctx.logger.warn(
        '[shift-router] another plugin already registers "%s" — orchestration stays off',
        DELEGATE_TOOL,
      )
      return
    }
    const service = sctx.subagents
    if (service === undefined || typeof service.startActivation !== 'function') return
    // Register on the plugin context: the injected child only controls the
    // service lifetime, while the tool must be visible to top-level agents.
    // Loadability rule (§1.4): a failed optional registration degrades
    // orchestration, it must never fail the plugin fiber.
    let dispose: (() => void) | undefined
    try {
      dispose = ctx.tools.register(buildDelegateTool(service))
    } catch (error) {
      ctx.logger.warn('[shift-router] could not register the delegate tool: %s', String(error))
      return
    }
    sctx.effect(() => () => dispose?.())
    ctx.logger.info('[shift-router] orchestration delegate tool registered (%s)', DELEGATE_TOOL)
  })

  // ── Startup diagnostics ────────────────────────────────────────────
  ctx.logger.info('[shift-router] loaded (enabled=%s, orchestration=%s)', getConfig().enabled, getConfig().orchestration.mode)
  if (getConfig().enabled) {
    // The Judge's source decides what every turn is judged by, so it is stated
    // at startup rather than discovered in a verbose log. A stored shape that
    // had to be normalised says so: the migration must be visible, not silent.
    const judgeCfg = getConfig().routing.judge
    const judgeMode = normalizeJudgeMode(judgeCfg)
    ctx.logger.info(
      '[shift-router] judge source: %s%s',
      judgeMode,
      judgeMode === 'fast-chain' ? ' (Fast tier chain)' : judgeMode === 'custom' ? ' (dedicated chain)' : ' (decision endpoint)',
    )
    if (judgeModeWasNormalized(judgeCfg)) {
      ctx.logger.warn(
        '[shift-router] routing.judge.mode "%s" is not recognised — using %s',
        judgeCfg?.mode,
        judgeMode,
      )
    } else if (judgeMode === 'custom' && judgeCfg?.mode === undefined) {
      ctx.logger.warn('[shift-router] judge.models present without a mode — migrated to custom')
    } else if (judgeMode === 'fast-chain' && (judgeCfg?.models?.length ?? 0) > 0) {
      // Inert, not broken: say so rather than let the user wonder why their
      // dedicated judge chain never runs (the card marks inert fields the same
      // way, SPEC §12.3).
      ctx.logger.warn(
        '[shift-router] routing.judge.models is set but judge.mode is fast-chain — those %d model(s) are unused; set mode to custom to judge with them',
        judgeCfg?.models?.length,
      )
    }
    const fastKeys = getConfig().tiers.fast.models.map((m) => `${m.provider}/${m.model}`).sort().join(',')
    const smartKeys = getConfig().tiers.smart.models.map((m) => `${m.provider}/${m.model}`).sort().join(',')
    if (fastKeys.length > 0 && fastKeys === smartKeys) {
      ctx.logger.warn('[shift-router] both tiers share the same models — tier routing is a no-op; configure distinct tiers')
    }
    if (getConfig().tiers.fast.models.length === 0) {
      ctx.logger.warn('[shift-router] fast tier is empty — the judge has no model chain and routing will hold position')
    }
  }

  // Warm the model availability cache in the background (never blocks boot).
  void Promise.all(TIERS.flatMap((tier) =>
    getConfig().tiers[tier].models.map((ref) => warmModel(ref.provider, ref.model)),
  )).catch(() => undefined)
}
