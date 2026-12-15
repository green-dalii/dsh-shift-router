/**
 * dsh-shift-router — tool availability probe
 *
 * The plugin asks the Host two questions about its tool registry: is the
 * `delegate` tool registered (another plugin may own it), and is the
 * `subagent` tool available (the host may not compose it). Both are asked
 * with `ctx.tools.get(name)`, and that call is NOT total on every host.
 *
 * DSH 0.3.0 turned the tool executor into a *root registry*: `ctx.tools.get()`
 * now resolves the root the calling scope selects and **throws**
 * `ToolRegistryUnavailableError` (`TOOL_REGISTRY_UNAVAILABLE`) when that root
 * is missing or unloaded — where up to 0.2.2 the same call returned
 * `undefined` (upgrade guide `v0.2.3-alpha.2/tool-registry-roots`). One of
 * the plugin's reads sits inside the `tools/pre-execute` pipeline, where an
 * exception does not fail one tool call but the pipeline itself.
 *
 * So the probe is a try/catch, not a cast: an unavailable registry answers
 * "the tool is not available", which is the answer the caller wanted anyway.
 *
 * @module
 */

import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/**
 * The slice of the tool registry this module reads.
 *
 * Declared structurally so the module needs no host import and a test needs no
 * harness: the probe must work against a registry that throws, one that
 * answers `undefined`, and one that answers a definition.
 */
export interface ToolLookup {
  get(name: string, scope?: unknown): ToolDefinition | undefined
}

/**
 * Whether the named tool is available on this host.
 *
 * @param registry - the host's tool registry, or anything else; the probe is total.
 * @param name - the tool name to look for.
 * @returns true when the registry answers with a definition.
 */
export function toolAvailable(registry: ToolLookup | undefined, name: string): boolean {
  if (registry === undefined) return false
  try {
    return registry.get(name) !== undefined
  } catch {
    // An unavailable root registry means no tool of that name can run either.
    return false
  }
}
