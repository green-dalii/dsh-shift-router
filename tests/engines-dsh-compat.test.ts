/**
 * The DSH compatibility declaration, tested with the actual upstream judge.
 *
 * 0.2.1 changed the contract: when a bundle declares `engines.dsh`, that range
 * decides ALONE and `peerDependencies` are ignored (`dsh-app-boot`
 * `evaluatePluginCompatibility`, verbatim: "An own `engines.dsh` range decides
 * alone and peerDependencies are ignored ... Prereleases participate in
 * ranges", matched with `semver.satisfies(includePrerelease: true)`). A wrong
 * declaration skips the whole bundle at every profile boot, so the declaration
 * is a load-bearing artifact and gets its own gate instead of a docs note.
 *
 * The declaration is a FLOOR, not a ceiling. The old range
 * `>=0.2.0-rc.2 <0.2.3-0` fenced off every generation that had not been audited
 * yet, and that fence was never moved when the harness moved on: DSH 0.3.0
 * refused the plugin at every profile boot and every `dsh plugin install`, so an
 * upstream release turned into a dead plugin (ALIGNMENT §R19). The fence now
 * lives where it belongs — in the audit, not in the manifest: the unit gate
 * asserts the PROPERTY ("every generation from the floor on is admitted"), so a
 * future harness release needs no edit here, and the CI watch job
 * (`.github/workflows/upstream-watch.yml`) is what notices a generation this
 * plugin has never seen.
 *
 * The floor itself stays: 0.2.0-rc.2 is the first generation that carries the
 * `plugins.row.config` surface this card registers into, and the shells before
 * it have surfaces the plugin never had.
 */

import {
  evaluatePluginCompatibility,
  pluginCompatibilityWarning,
} from '@deepseek-ai/dsh-app-boot'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  name: string
  version: string
  engines: { dsh?: string }
  peerDependencies?: Record<string, string>
}

describe('engines.dsh declaration (against the upstream evaluator)', () => {
  it('declares a floor, not a ceiling', () => {
    expect(manifest.engines?.dsh).toBe('>=0.2.0-rc.2')
  })

  it('admits every generation from the floor on, including ones not yet published', () => {
    // The property, not a whitelist: a future harness release must be admitted
    // without editing this test. The audit of a NEW generation is the CI watch
    // job's job, not this file's.
    for (const runtime of [
      '0.2.0-rc.2',
      '0.2.1-rc.1',
      '0.2.1-rc.2',
      '0.2.2-alpha.2',
      '0.2.2-rc.5',
      '0.2.3-alpha.1',
      '0.3.0-alpha.1',
      '0.3.0-rc.1',
      '0.3.0-rc.2',
      '0.3.0',
      '0.3.1',
      '0.4.0-rc.1',
      '0.4.0',
      '1.0.0',
      '2.0.0',
    ]) {
      const issue = evaluatePluginCompatibility(manifest, {}, runtime)
      expect(issue, `runtime ${runtime} must be compatible`).toBeUndefined()
    }
  })

  it('rejects the shells whose surfaces this plugin never had', () => {
    for (const runtime of ['0.1.5-rc.2', '0.2.0-rc.1']) {
      const issue = evaluatePluginCompatibility(manifest, {}, runtime)
      expect(issue, `runtime ${runtime} must not be compatible`).toBeDefined()
      expect(issue?.requirements).toEqual({ 'engines.dsh': manifest.engines.dsh })
      expect(issue?.exempted).toBe(false)
    }
  })

  it('reports an actionable diagnostic for a rejected runtime', () => {
    const issue = evaluatePluginCompatibility(manifest, {}, '0.1.5-rc.2')
    expect(issue).toBeDefined()
    if (issue === undefined) return
    // The exact English diagnostic the host logs; the remedy it names is the
    // `dsh plugin allow-version` exemption the maintainer must run on purpose.
    const warning = pluginCompatibilityWarning(issue)
    expect(warning).toContain(
      `Plugin ${manifest.name}@${manifest.version} is incompatible with dsh 0.1.5-rc.2`,
    )
    expect(warning).toContain('Update the plugin or install a plugin version compatible with this dsh runtime')
  })
})