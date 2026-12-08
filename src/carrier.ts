/**
 * dsh-shift-router — model-selection carrier (SPEC §2.2, §2.3)
 *
 * DSH has shipped two incompatible contracts for "which model serves this
 * step":
 *
 *   - `request` (0.2.0-rc.2 … 0.2.1-rc.x) — a plugin replaces the wire config
 *     in the `agent/request` waterfall. The loop takes the selection from
 *     whatever that waterfall returns.
 *   - `select` (0.2.2-alpha.2+) — the loop snapshots the step's
 *     provider/model BEFORE dispatching `agent/pre-step` and rejects a later
 *     change outright:
 *
 *         agent "<id>": agent/request proposed "<p>/<m>" after step
 *         preparation fixed "<p>/<m>"; use agent.model.select() before step
 *         preparation
 *
 *     The only carrier left is `agent.model.select()`, and the only public
 *     point that runs before that snapshot is the synchronous
 *     `agent/inbox/inserted` emit.
 *
 * Everything here is pure and total: the probe reads STRUCTURE, never a
 * version string, and a hostile or absent `agent.model` degrades to `request`
 * rather than throwing. A throw inside `agent/inbox/inserted` is swallowed per
 * listener by the harness, so the pre-set would silently stop happening — the
 * probe has to be un-surprising instead.
 *
 * @module
 */

import { findBestModelForTier } from './tier.js'
import type { Carrier, ResolvedModel, RouterState, ShiftRouterConfig, Tier } from './types.js'

export type { Carrier }

/** The structural slice of `Agent` this module needs; never imported from the host. */
export interface CarrierAgent {
  /** Present from 0.2.2 on. Both members are required for a usable seam. */
  readonly model?: {
    readonly current: () => Readonly<PresetRoute> | undefined
    readonly select: (selection: Readonly<PresetRoute>) => void
  }
}

/** A provider/model route, with the optional effort the harness snapshots too. */
export interface PresetRoute {
  provider: string
  model: string
  reasoningEffort?: string
}

/**
 * How a route stands relative to the step that is about to run (SPEC §2.3).
 *
 * The distinction matters because "no write was needed" is not "nothing
 * happened": when the step already runs on the resolved route, that route IS in
 * force and anything gated on the running tier must honour it. Only `failed`
 * means the route did not take effect.
 */
export type StepRouteOutcome = 'written' | 'already-current' | 'failed' | 'no-seam'

/**
 * Whether {@link StepRouteOutcome} means the route is in force for this step.
 *
 * @param outcome - the outcome of a pre-set or correction write.
 * @returns true for the two outcomes that leave the step on the route.
 */
export function routeInForce(outcome: StepRouteOutcome): boolean {
  return outcome === 'written' || outcome === 'already-current'
}

/**
 * Detect the running carrier from the agent's shape (SPEC §2.2 rule 1).
 *
 * Both `model.current` and `model.select` must be functions: a half-present
 * seam cannot be read back, so an idempotent write is impossible and the
 * pre-set would append a session event on every insertion.
 *
 * @param agent - the agent instance, or anything else; the probe is total.
 * @returns `select` when the 0.2.2+ seam is usable, otherwise `request`.
 */
export function detectCarrier(agent: unknown): Carrier {
  // A proxy trap, a getter with a side effect, a frozen exotic object — all of
  // them mean "this is not the seam we know".
  return modelSeam(agent) === undefined ? 'request' : 'select'
}

/**
 * Read the `model` seam off an agent, or `undefined`.
 *
 * The build is pinned to an SDK generation that predates `Agent.model`
 * (`0.2.1-rc.2`), so a structural read is the only way to reach a member the
 * compile-time type does not declare. The cast is deliberate and narrow: every
 * member is re-checked by {@link detectCarrier} before use.
 *
 * @param agent - the agent instance, or anything else.
 * @returns the seam when both members are functions, else `undefined`.
 */
export function modelSeam(agent: unknown): NonNullable<CarrierAgent['model']> | undefined {
  try {
    const model = (agent as CarrierAgent | null | undefined)?.model
    if (model === null || typeof model !== 'object') return undefined
    return typeof model.select === 'function' && typeof model.current === 'function'
      ? model
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Compare two routes the way the harness does: provider, model, and effort,
 * with an omitted effort as its own value.
 *
 * The harness snapshots the effort together with provider/model and compares it
 * separately, so treating `undefined` as "equal to anything" would leave a
 * stale pinned effort behind after the router deliberately pinned none.
 *
 * @param left - one route, or no recorded route.
 * @param right - the other route, or none.
 * @returns whether both sides name the same route and the same effort.
 */
export function sameRoute(
  left: Readonly<PresetRoute> | undefined,
  right: Readonly<PresetRoute> | undefined,
): boolean {
  if (left === undefined || right === undefined) return false
  return left.provider === right.provider
    && left.model === right.model
    && left.reasoningEffort === right.reasoningEffort
}

/**
 * Whether the pre-set may write at all on this pass.
 *
 * A RELEASE (§2 step 2) means the turn runs on the session's own model — "as if
 * the plugin were not installed" — so the router must not keep re-writing a
 * route it just handed back. Writing on every insertion would also churn a
 * durable `model/selection` event per message for no decision.
 *
 * @param state - the agent's router state.
 * @returns whether the pre-set is allowed to write.
 */
export function canPreset(state: RouterState): boolean {
  return !state.released
}

/**
 * The route the pre-set wrote, as the harness would report it.
 *
 * @param route - a resolved model.
 * @returns the provider/model pair.
 */
export function routeOf(route: ResolvedModel): PresetRoute {
  return { provider: route.provider, model: route.modelId }
}

/**
 * The tier the synchronous pre-set starts from (SPEC §2.3 channel 1).
 *
 * Precedence: `/route-force` wins; then a tier the Judge has actually decided;
 * then `routing.initialTier`, because a step the Judge has never seen must not
 * be silently downgraded to the cheap tier.
 *
 * A forced *model* is not mapped back to its owning tier here —
 * {@link resolvePresetSelection} returns that route verbatim, because
 * remapping it would let a tier lookup override a user's exact pin.
 *
 * @param state - the agent's router state.
 * @param config - the effective configuration (`routing.initialTier`).
 * @returns the tier to preselect.
 */
export function presetTier(state: RouterState, config: ShiftRouterConfig): Tier {
  if (state.manualOverride.active && state.manualOverride.tier !== undefined) {
    return state.manualOverride.tier
  }
  return state.decided ? state.currentTier : config.routing.initialTier
}

/**
 * Resolve the route the synchronous pre-set should write (SPEC §2.3 channel 1).
 *
 * @param state - the agent's router state.
 * @param config - the effective configuration.
 * @param modelAvailable - the harness-backed availability predicate (memoized).
 * @param isCooldown - optional cooldown predicate; cooling models are skipped.
 * @returns the route to write, or null when the tier has no usable model.
 */
export function resolvePresetSelection(
  state: RouterState,
  config: ShiftRouterConfig,
  modelAvailable: (provider: string, model: string) => boolean,
  isCooldown?: (provider: string, model: string) => boolean,
): ResolvedModel | null {
  const override = state.manualOverride
  if (override.active && override.provider !== undefined && override.modelId !== undefined) {
    // A forced model is returned exactly as forced. Availability and cooldown
    // are not arbitrated: the user asked for this route, and a pre-set that
    // silently substituted another model would make `/route-force` a lie. The
    // tier is read only for the notice's label, so it follows the same
    // precedence as an unforced pre-set.
    return { provider: override.provider, modelId: override.modelId, tier: presetTier(state, config) }
  }
  const tier = presetTier(state, config)
  return findBestModelForTier(tier, config, modelAvailable, isCooldown)
}
