/**
 * dsh-shift-router — carrier capability (SPEC §2.2, §2.3)
 *
 * WHY THIS FILE EXISTS
 *
 * DSH has shipped two incompatible contracts for "which model serves this
 * step". On 0.2.0/0.2.1 a plugin replaces the wire config in `agent/request`;
 * from 0.2.2 the loop snapshots the step's provider/model BEFORE dispatching
 * `agent/pre-step` and rejects any later change, so the only carrier is
 * `agent.model.select()` called before the snapshot.
 *
 * The probe therefore reads STRUCTURE, not a version string. These tests pin
 * the properties the rest of the wiring depends on:
 *
 *   - the probe is total (a hostile or absent `agent.model` is `request`,
 *     never a throw — a throwing listener aborts a turn);
 *   - a route comparison treats an omitted effort as its own value, so an
 *     equal route is a genuine no-op (otherwise every inbox insertion would
 *     append a `model/selection` event and a switch notice);
 *   - the pre-set tier prefers `/route-force`, then the state's own tier.
 *
 * The wiring half — that the synchronous pre-set actually lands before the
 * snapshot — is exercised against a real Cordis context in
 * `tests/plugin-load.test.ts` and end to end on a `0.2.2` host.
 */

import { describe, expect, it } from 'vitest'
import {
  canPreset,
  detectCarrier,
  presetTier,
  resolvePresetSelection,
  routeInForce,
  sameRoute,
  type CarrierAgent,
} from '../src/carrier.js'
import { createRouterState, setManualOverrideModel, setManualOverrideTier } from '../src/router.js'
import { DEFAULT_CONFIG } from '../src/types.js'
import type { ShiftRouterConfig } from '../src/types.js'

/** The `model` surface a 0.2.2+ agent exposes. */
function selectCapableAgent(current?: { provider: string; model: string }): CarrierAgent {
  return {
    model: {
      current: () => current,
      select: () => undefined,
    },
  }
}

describe('detectCarrier (SPEC §2.2 rule 1)', () => {
  it('reports select when the agent exposes model.current and model.select', () => {
    expect(detectCarrier(selectCapableAgent())).toBe('select')
  })

  it('reports request for a 0.2.1-shaped agent, which has no model property', () => {
    expect(detectCarrier({ session: { header: {} } })).toBe('request')
  })

  it('reports request when model exists but select is not a function', () => {
    expect(detectCarrier({ model: { current: () => undefined, select: 'nope' } })).toBe('request')
    expect(detectCarrier({ model: { current: () => undefined } })).toBe('request')
  })

  it('reports request when only select exists (a partial seam is unusable)', () => {
    expect(detectCarrier({ model: { select: () => undefined } })).toBe('request')
  })

  it('is total: a throwing getter degrades to request instead of aborting the turn', () => {
    // SPEC §2.2 rule 2. `agent/inbox/inserted` is a synchronous emit, so a
    // throw here is swallowed per listener by the harness — but the pre-set
    // would silently never happen, which is the failure this probes for.
    const hostile = {
      get model(): unknown {
        throw new Error('proxy trap')
      },
    }
    expect(detectCarrier(hostile)).toBe('request')
  })

  it('is total for null, undefined and primitive inputs', () => {
    for (const value of [null, undefined, 0, 'agent', true]) {
      expect(detectCarrier(value)).toBe('request')
    }
  })

  it('does not treat a model whose current is missing as usable', () => {
    expect(detectCarrier({ model: { select: () => undefined, current: undefined } })).toBe('request')
  })
})

describe('sameRoute (SPEC §2.3 idempotency)', () => {
  it('treats identical provider and model as the same route', () => {
    expect(sameRoute({ provider: 'p', model: 'm' }, { provider: 'p', model: 'm' })).toBe(true)
  })

  it('distinguishes a different provider and a different model', () => {
    expect(sameRoute({ provider: 'p', model: 'm' }, { provider: 'q', model: 'm' })).toBe(false)
    expect(sameRoute({ provider: 'p', model: 'm' }, { provider: 'p', model: 'n' })).toBe(false)
  })

  it('distinguishes an omitted effort from an explicit one', () => {
    // The loop snapshots effort together with provider/model, and the guard
    // compares it separately. Treating `undefined` as "equal to anything"
    // would leave a stale effort in place after the router pinned none.
    expect(sameRoute({ provider: 'p', model: 'm' }, { provider: 'p', model: 'm', reasoningEffort: 'high' })).toBe(false)
    expect(
      sameRoute(
        { provider: 'p', model: 'm', reasoningEffort: 'high' },
        { provider: 'p', model: 'm', reasoningEffort: 'high' },
      ),
    ).toBe(true)
  })

  it('is false when either side is absent', () => {
    expect(sameRoute(undefined, { provider: 'p', model: 'm' })).toBe(false)
    expect(sameRoute({ provider: 'p', model: 'm' }, undefined)).toBe(false)
  })
})

describe('presetTier (SPEC §2.3 channel 1)', () => {
  function config(initialTier: 'fast' | 'smart' = 'smart'): ShiftRouterConfig {
    const next = structuredClone(DEFAULT_CONFIG)
    next.routing.initialTier = initialTier
    return next
  }

  it('starts on routing.initialTier, NOT on currentTier, before any verdict', () => {
    // The load-bearing default: unjudged work must not run on the cheap tier.
    const state = createRouterState()
    expect(state.currentTier).toBe('fast')
    expect(presetTier(state, config())).toBe('smart')
  })

  it('honours an explicit initialTier of fast', () => {
    const state = createRouterState()
    expect(presetTier(state, config('fast'))).toBe('fast')
  })

  it('follows the decided tier once a verdict has landed', () => {
    const state = createRouterState()
    state.decided = true
    state.currentTier = 'fast'
    expect(presetTier(state, config())).toBe('fast')
  })

  it('prefers a forced tier over both', () => {
    const state = createRouterState()
    state.decided = true
    state.currentTier = 'smart'
    setManualOverrideTier(state, 'fast')
    expect(presetTier(state, config())).toBe('fast')
  })

  it('keeps initialTier for a forced model, because the route is returned verbatim', () => {
    const state = createRouterState()
    state.currentTier = 'smart'
    setManualOverrideModel(state, 'fake', 'fake-smart')
    // `resolvePresetSelection` owns the model; remapping a forced model to its
    // owning tier would let a tier lookup override the user's exact pin.
    expect(presetTier(state, config())).toBe('smart')
  })
})

describe('resolvePresetSelection (SPEC §2.3 channel 1)', () => {
  function config(): ShiftRouterConfig {
    const next = structuredClone(DEFAULT_CONFIG)
    next.tiers.fast.models = [{ provider: 'fake', model: 'fake-fast', priority: 1 }]
    next.tiers.smart.models = [{ provider: 'fake', model: 'fake-smart', priority: 1 }]
    return next
  }

  const available = (provider: string, model: string) => provider === 'fake' && model.startsWith('fake-')

  it('resolves initialTier’s best available model before any verdict', () => {
    const state = createRouterState()
    expect(resolvePresetSelection(state, config(), available)).toEqual({
      provider: 'fake',
      modelId: 'fake-smart',
      tier: 'smart',
    })
  })

  it('resolves the decided tier once a verdict has landed', () => {
    const state = createRouterState()
    state.decided = true
    expect(resolvePresetSelection(state, config(), available)).toEqual({
      provider: 'fake',
      modelId: 'fake-fast',
      tier: 'fast',
    })
  })

  it('follows a forced model exactly, without availability arbitration', () => {
    const state = createRouterState()
    setManualOverrideModel(state, 'forced', 'forced-model')
    expect(resolvePresetSelection(state, config(), available)).toEqual({
      provider: 'forced',
      modelId: 'forced-model',
      tier: 'smart',
    })
  })

  it('resolves a forced tier through its chain', () => {
    const state = createRouterState()
    setManualOverrideTier(state, 'smart')
    expect(resolvePresetSelection(state, config(), available)).toEqual({
      provider: 'fake',
      modelId: 'fake-smart',
      tier: 'smart',
    })
  })

  it('returns null when the tier has no available model', () => {
    const state = createRouterState()
    expect(resolvePresetSelection(state, config(), () => false)).toBeNull()
  })

  it('skips a cooling model', () => {
    const state = createRouterState()
    state.currentTier = 'fast'
    state.decided = true
    state.modelCooldowns.set('fake/fake-fast', { attempts: 1, until: Date.now() + 60_000 })
    const cooling = (provider: string, model: string) => state.modelCooldowns.has(`${provider}/${model}`)
    expect(resolvePresetSelection(state, config(), available, cooling)).toBeNull()
  })
})

/**
 * The two pure predicates the `select` carrier's correctness rests on.
 *
 * Both were previously only exercised indirectly, through handlers whose final
 * assertions happened to be satisfied by other code paths — so deleting either
 * one left the whole suite green (ALIGNMENT §R18.17).
 */
describe('canPreset (SPEC §2 step 2)', () => {
  it('allows a pre-set while the router still owns the session', () => {
    const state = createRouterState()
    expect(state.released).toBe(false)
    expect(canPreset(state)).toBe(true)
  })

  it('refuses a pre-set once the turn released the session', () => {
    const state = createRouterState()
    state.released = true
    expect(canPreset(state)).toBe(false)
  })
})

describe('routeInForce (SPEC §2.3, §7.1 condition 4)', () => {
  it('counts a real write and an already-current route as in force', () => {
    // Both leave the step on the route: one because it just wrote it, the other
    // because it already ran there. Gating orchestration on `written` alone is
    // exactly the defect §R18.16 records.
    expect(routeInForce('written')).toBe(true)
    expect(routeInForce('already-current')).toBe(true)
  })

  it('refuses the two outcomes where the route did not take effect', () => {
    expect(routeInForce('failed')).toBe(false)
    expect(routeInForce('no-seam')).toBe(false)
  })
})
