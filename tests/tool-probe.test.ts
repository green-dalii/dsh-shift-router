/**
 * dsh-shift-router — tool availability probe tests
 *
 * The probe exists because `ctx.tools.get()` became a THROWING call in DSH
 * 0.3.0: the tool executor turned into a root registry, and a missing or
 * unloaded root now raises `ToolRegistryUnavailableError` instead of returning
 * `undefined` (upgrade guide `v0.2.3-alpha.2/tool-registry-roots`). One of the
 * plugin's reads sits inside the `tools/pre-execute` pipeline, where an
 * exception fails the pipeline rather than one call — so the probe has to be
 * total.
 *
 * These cases drive the three shapes a host can present: a registry that
 * answers a definition, one that answers `undefined`, and one that throws.
 */

import { describe, expect, it } from 'vitest'

import { toolAvailable, type ToolLookup } from '../src/tool-probe.js'

/** A registry that answers with a definition for the known names. */
function answering(names: string[]): ToolLookup {
  return {
    get: (name: string) => (names.includes(name) ? ({ name } as never) : undefined),
  }
}

/** A registry whose root is missing — DSH 0.3.0 raises here. */
function throwing(message = 'The selected tool registry is unavailable.'): ToolLookup {
  return {
    get: () => {
      throw new Error(message)
    },
  }
}

describe('toolAvailable', () => {
  it('reports a tool the registry answers for', () => {
    expect(toolAvailable(answering(['delegate']), 'delegate')).toBe(true)
  })

  it('reports a tool the registry does not have', () => {
    expect(toolAvailable(answering(['other']), 'delegate')).toBe(false)
  })

  it('reports a missing tool instead of throwing when the root is unavailable', () => {
    // The regression this module exists for: DSH 0.3.0 throws here, and the
    // call site inside the tool pipeline must not fail the pipeline.
    expect(toolAvailable(throwing(), 'delegate')).toBe(false)
  })

  it('reports a missing tool when there is no registry at all', () => {
    expect(toolAvailable(undefined, 'delegate')).toBe(false)
  })

  it('is total against a registry that throws for one name only', () => {
    const selective: ToolLookup = {
      get: (name: string) => {
        if (name === 'subagent') throw new Error('unavailable')
        return name === 'delegate' ? ({ name } as never) : undefined
      },
    }
    expect(toolAvailable(selective, 'delegate')).toBe(true)
    expect(toolAvailable(selective, 'subagent')).toBe(false)
  })
})