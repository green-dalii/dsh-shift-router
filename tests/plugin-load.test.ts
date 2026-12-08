/**
 * dsh-shift-router — plugin load (wiring) tests
 *
 * WHY THIS FILE EXISTS
 *
 * Every other test in this repo calls a pure function with a hand-written
 * object. That cannot catch a whole class of plugin bugs, because a Cordis
 * context is a PROXY whose `get` trap throws
 *
 *     cannot get property "<name>" without inject
 *
 * for any service the plugin did not declare in `inject`. A structural cast
 * (`ctx as unknown as { someService?: ... }`) silences TypeScript but NOT that
 * trap: the property read still throws at runtime. Because the read happened
 * inside `apply`, the throw failed the plugin fiber and aborted the entire DSH
 * boot ("plugin tree failed to load") — on the DEFAULT configuration
 * (`orchestration.mode: auto`), i.e. for every user.
 *
 * The only way to catch that is to load the plugin the way the loader does:
 * against a real context, with the real `inject` gate armed. This file does
 * exactly that, and it is deliberately the cheapest possible version of it
 * (no harness, no adapters, no turn) so it runs in milliseconds.
 *
 * The two cases mirror the two compositions that actually ship:
 *   - `web`      mounts `@deepseek-ai/dsh-tool-subagent/model-selection-settings`,
 *                so `subagentModelSelection` resolves (this is what crashed);
 *   - `headless` does not mount it, so the service must be treated as absent.
 */

import { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.js'

/** The config that triggered the boot failure: orchestration on its default mode. */
function autoConfig() {
  return {
    enabled: true,
    tiers: {
      fast: { label: 'Fast', models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
      smart: { label: 'Smart', models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
    },
    routing: { mode: 'auto' },
    orchestration: { mode: 'auto' },
  }
}

/** What the plugin registered on the system-prompt service during `apply`. */
interface PromptCapture {
  sections: { name: string; order: number }[]
  variables: string[]
}

/**
 * A root context with the services the plugin REQUIRES (`export const inject`),
 * and nothing else. Anything the plugin reads beyond this list must go through
 * an optional probe (`ctx.get`) or it will throw — which is the point.
 *
 * @param extra - additional services to provide beyond the required set.
 * @param llm - overrides merged over the stub `llm` (e.g. a Judge stream).
 */
function harnessContext(
  extra: Record<string, unknown> = {},
  llm: Record<string, unknown> = {},
  tools: Record<string, unknown> = {},
): { ctx: Context; prompt: PromptCapture } {
  const ctx = new Context()
  const prompt: PromptCapture = { sections: [], variables: [] }
  ctx.provide('llm', {
    resolveModelInfo: async () => undefined,
    listProviders: () => [],
    listModels: async () => [],
    stream: async function* stream() {},
    ...llm,
  })
  ctx.provide('tools', { get: () => undefined, register: () => () => undefined, ...tools })
  // `commands` is a REQUIRED service, so it is always provided here; a caller
  // that needs to observe the registrations passes its own `register`.
  const commands = extra.commands as { register?: (definition: never) => () => void } | undefined
  ctx.provide('commands', { register: commands?.register ?? (() => () => undefined) })
  ctx.provide('agents', { get: () => undefined })
  const promptOverride = extra.systemPrompt as
    | { section?: (section: { name: string; order: number }) => () => void; variable?: (name: string) => () => void }
    | undefined
  ctx.provide('systemPrompt', {
    section: promptOverride?.section ?? ((section: { name: string; order: number }) => {
      prompt.sections.push({ name: section.name, order: section.order })
      return () => undefined
    }),
    variable: promptOverride?.variable ?? ((name: string) => {
      prompt.variables.push(name)
      return () => undefined
    }),
  })
  for (const [name, value] of Object.entries(extra)) {
    if (name !== 'tools' && name !== 'commands' && name !== 'systemPrompt') ctx.provide(name, value)
  }
  return { ctx, prompt }
}

describe('plugin load against a real Cordis context', () => {
  it('loads on a composition WITHOUT the model-selection service (headless)', async () => {
    const { ctx } = harnessContext()
    await expect(ctx.plugin(plugin, autoConfig())).resolves.toBeDefined()
  })

  it('loads on a composition WITH the model-selection service (web)', async () => {
    const { ctx } = harnessContext({
      subagentModelSelection: { current: () => ({ enabled: false, allowedModels: [] }) },
    })
    await expect(ctx.plugin(plugin, autoConfig())).resolves.toBeDefined()
  })

  it('loads when the service mounts AFTER this plugin (the boot-order race that broke web)', async () => {
    // `web` mounts this plugin and the `subagent-model-selection-settings` row
    // in the same include group, loaded concurrently. If our `apply` runs first
    // the service is momentarily absent — and an undeclared read throws, which
    // aborts the whole plugin tree. Loading it afterwards here reproduces
    // exactly that ordering.
    const { ctx } = harnessContext()
    await expect(ctx.plugin(plugin, autoConfig())).resolves.toBeDefined()
    ctx.provide('subagentModelSelection', { current: () => ({ enabled: false, allowedModels: [] }) })
  })

  it('registers the blocking delegate tool when the subagent service is mounted', async () => {
    const register = vi.fn(() => () => undefined)
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
    }, {}, { register })
    await ctx.plugin(plugin, autoConfig())
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]?.[0]).toMatchObject({ name: 'delegate' })
  })

  it('the delegate tool rejects calls outside an orchestrated turn', async () => {
    const register = vi.fn(() => () => undefined)
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
    }, {}, { register })
    await ctx.plugin(plugin, autoConfig())
    const definition = register.mock.calls[0]?.[0] as { execute(args: unknown, exec: unknown): Promise<unknown> }
    const agent = { session: { header: { origin: 'user', delegationDepth: 0 } } }
    const exec = { agent, signal: new AbortController().signal }
    await expect(definition.execute({ prompt: 'x' }, exec)).rejects.toThrow('only during an orchestrated turn')
  })

  it('the delegate tool rejects a worker session as the caller', async () => {
    const register = vi.fn(() => () => undefined)
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
    }, {}, { register })
    await ctx.plugin(plugin, autoConfig())
    const definition = register.mock.calls[0]?.[0] as { execute(args: unknown, exec: unknown): Promise<unknown> }
    const agent = { session: { header: { origin: 'subagent', delegationDepth: 1 } } }
    const exec = { agent, signal: new AbortController().signal }
    await expect(definition.execute({ prompt: 'x' }, exec)).rejects.toThrow('worker sessions cannot delegate')
  })

  it('does not register the delegate tool without the subagent service', async () => {
    const register = vi.fn(() => () => undefined)
    const { ctx } = harnessContext({}, {}, { register })
    await ctx.plugin(plugin, autoConfig())
    expect(register).not.toHaveBeenCalled()
  })

  it('warns once when orchestration is on and delegation is not model-selectable (SPEC §7.4)', async () => {
    const { ctx } = harnessContext({
      subagentModelSelection: { current: () => ({ enabled: false, allowedModels: [] }) },
    })
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    await ctx.plugin(plugin, autoConfig())
    const warned = warn.mock.calls.map((call) => call.map(String).join(' ')).join('\n')
    expect(warned).toContain('subagent-model-selection')
    warn.mockRestore()
  })

  it('stays silent when the allowlist is enabled with routes', async () => {
    const { ctx } = harnessContext({
      subagentModelSelection: {
        current: () => ({ enabled: true, allowedModels: [{ provider: 'fake', model: 'fake-fast' }] }),
      },
    })
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    await ctx.plugin(plugin, autoConfig())
    const warned = warn.mock.calls.map((call) => call.map(String).join(' ')).join('\n')
    expect(warned).not.toContain('subagent-model-selection')
    warn.mockRestore()
  })
})

describe('the Judge source cannot break the boot', () => {
  // The live deployment runs `mode: decision` with an endpoint and a credential
  // name. Nothing about that may fail at LOAD time — resolution, key lookup and
  // the network call all belong to a turn (SPEC §6.6), and the availability
  // ladder is what handles them being unavailable.
  it('loads with a decision judge configured', async () => {
    const { ctx } = harnessContext()
    const config = {
      ...autoConfig(),
      routing: {
        mode: 'auto',
        judge: {
          mode: 'decision',
          decision: { baseUrl: 'https://api.example.test', model: 'jev-latest', apiKeyRef: 'TYPESAFE_API_KEY' },
        },
      },
    }
    await expect(ctx.plugin(plugin, config as never)).resolves.toBeDefined()
  })

  it('loads when a hand-edited composition sets the Judge block to null', async () => {
    // `deepMergeConfig` copies an explicit null through, so the diagnostic used
    // to dereference it during `apply` — the R3 boot-abort class.
    const { ctx } = harnessContext()
    await expect(
      ctx.plugin(plugin, { ...autoConfig(), routing: { mode: 'auto', judge: null } } as never),
    ).resolves.toBeDefined()
  })

  it('says which source is in force at startup', async () => {
    const { ctx } = harnessContext()
    const info = vi.spyOn(ctx.logger, 'info').mockImplementation(() => undefined)
    await ctx.plugin(plugin, {
      ...autoConfig(),
      routing: { mode: 'auto', judge: { mode: 'decision', decision: { baseUrl: 'https://api.example.test' } } },
    } as never)
    // The logger formats with `%s` placeholders, so the mode arrives as an
    // argument rather than inside the message text.
    const logged = info.mock.calls.map((call) => call.map(String).join(' ')).join('\n')
    expect(logged).toContain('judge source:')
    expect(logged).toContain('decision')
    info.mockRestore()
  })
})

describe('prompt-section placement is configuration, not a literal', () => {
  // Iron rule: can the value be changed in cordis.yml without editing code?
  // DSH allocates prompt order centrally (`SECTION_ORDERS` in dsh-system-prompt)
  // and reserves no slot for a third-party section, so this one has to be
  // settable — and it must NOT be resolved via `getSectionOrder()`, which
  // returns `undefined` for non-platform names and would make `section()` throw
  // (the same boot-abort class as an undeclared service read).
  it('registers the orchestrator section at the configured order', async () => {
    const { ctx, prompt } = harnessContext()
    const config = { ...autoConfig(), ux: { promptSectionOrder: 4321 } }
    await ctx.plugin(plugin, config)
    const section = prompt.sections.find((entry) => entry.name === 'shift-router:orchestrator')
    expect(section?.order).toBe(4321)
  })

  it('uses the documented default when the config leaves it alone', async () => {
    const { ctx, prompt } = harnessContext()
    await ctx.plugin(plugin, autoConfig())
    const section = prompt.sections.find((entry) => entry.name === 'shift-router:orchestrator')
    expect(section?.order).toBe(150)
  })

  it('exposes both tier chains as prompt variables', async () => {
    const { ctx, prompt } = harnessContext()
    await ctx.plugin(plugin, autoConfig())
    expect(prompt.variables).toContain('shift_router_fast_chain')
    expect(prompt.variables).toContain('shift_router_smart_chain')
  })
})

describe('load safety across configurations', () => {
  // The R3 boot abort lived in a config-gated branch that no gate ever ran. So
  // every configuration that changes a LOAD-TIME branch is loaded for real here,
  // not reasoned about: the plugin must load on all of them, because a load
  // failure is not "a feature is off", it is DSH not starting.
  const noRoutableConfig = { enabled: false, tiers: { fast: { models: [] }, smart: { models: [] } } }

  it('loads on an empty config row (the documented no-op)', async () => {
    const { ctx, prompt } = harnessContext()
    // SPEC §10: "an empty config row is a working no-op" — every leaf defaults.
    await expect(ctx.plugin(plugin, {})).resolves.toBeDefined()
    expect(prompt.sections.find((entry) => entry.name === 'shift-router:orchestrator')?.order).toBe(150)
  })

  it('loads with routing disabled', async () => {
    const { ctx } = harnessContext()
    await expect(ctx.plugin(plugin, { ...noRoutableConfig, enabled: false })).resolves.toBeDefined()
  })

  it('loads in manual and off routing modes', async () => {
    for (const mode of ['manual', 'off'] as const) {
      const { ctx } = harnessContext()
      await expect(ctx.plugin(plugin, { ...autoConfig(), routing: { mode } })).resolves.toBeDefined()
    }
  })

  it('loads with orchestration off and with an empty Fast chain', async () => {
    const off = harnessContext()
    await expect(
      ctxPlugin(off.ctx, { ...autoConfig(), orchestration: { mode: 'off' } }),
    ).resolves.toBeDefined()
    const empty = harnessContext()
    await expect(
      ctxPlugin(empty.ctx, { ...autoConfig(), tiers: { fast: { models: [] }, smart: { models: [] } } }),
    ).resolves.toBeDefined()
  })

  it('loads with the whole costs/audit surface configured', async () => {
    const { ctx } = harnessContext()
    await expect(ctxPlugin(ctx, {
      ...autoConfig(),
      orchestration: { mode: 'auto', maxSpendUsd: 1.5, workerLedgerCap: 5, audit: { enabled: false, timeoutMs: 100, promptCap: 200 } },
    })).resolves.toBeDefined()
  })
})

/** `ctx.plugin` needs the plugin shape; kept local so the intent reads clearly. */
function ctxPlugin(ctx: Context, config: unknown) {
  return ctx.plugin(plugin, config as never)
}

/**
 * SPEC §13.1 — a routing switch is written INTO the session.
 *
 * `tests/route-notice.test.ts` pins the formatting; this pins the wiring that
 * makes it visible at all, by driving the real `agent/pre-step` waterfall
 * through a real Cordis context: a formatter nobody appends is a formatter
 * nobody reads — the same failure mode as the `ctx.logger` lines no stock
 * profile exports (SPEC §13).
 */
describe('route notices enter the session (SPEC §13.1)', () => {
  const JUDGE_FAST = '{"tier":"fast","confidence":0.95,"reason":"small change"}'
  const JUDGE_SMART = '{"tier":"smart","confidence":0.9,"reason":"wide refactor"}'

  /** A fake agent: only `session.header` is read on this path. */
  function fakeAgent(): Agent {
    return { session: { header: { origin: 'user' } } } as unknown as Agent
  }

  /**
   * A context whose `llm.stream` answers the Judge, one verdict per call.
   * @param answers - the Judge answers, in call order (the last one repeats).
   * @param verbose - whether to configure per-turn verbose notices.
   */
  function noticeContext(answers: string[], verbose = false) {
    let call = 0
    const { ctx } = harnessContext({}, {
      stream: async function* stream() {
        const answer = answers[Math.min(call, answers.length - 1)]
        call += 1
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const config = verbose
      ? { ...autoConfig(), ux: { routerLogVerbose: true } }
      : autoConfig()
    return { ctx, config }
  }

  /** Drive one turn start through the real waterfall. */
  async function driveTurn(ctx: Context, agent: Agent): Promise<PreStepDecision> {
    return ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
  }

  /** The notices this plugin wrote into the decision. */
  function notices(decision: PreStepDecision): UserMessage[] {
    if (decision.kind !== 'enter') return []
    // The plugin writes `model-selection` notices (the v4 producer-owned kind
    // for model-routing changes; see ALIGNMENT §R14). The `[shift-router]`
    // prefix in the rendered text and the prefixed `summary` make the origin
    // unambiguous to any consumer that distinguishes model-selection sources.
    return decision.messages.filter(
      (message) => message.source.kind === 'model-selection'
        && (message.source as { form?: string }).form === 'notice'
        && ((message.source as { summary?: string }).summary ?? '').includes('shift-router'),
    )
  }

  it('writes a named notice when a turn establishes the route', async () => {
    const { ctx, config } = noticeContext([JUDGE_FAST])
    await ctxPlugin(ctx, config)
    const written = notices(await driveTurn(ctx, fakeAgent()))
    expect(written).toHaveLength(1)
    const [notice] = written
    expect(notice.source).toMatchObject({ form: 'notice' })
    expect(notice.content[0]).toMatchObject({ type: 'text' })
    expect((notice.content[0] as { text: string }).text).toContain('[shift-router]')
    expect((notice.content[0] as { text: string }).text).toContain('fake-fast')
    expect((notice.source as { summary: string }).summary).toContain('shift-router')
  })

  it('reports the move when a later turn switches tier, with both ends named', async () => {
    const { ctx, config } = noticeContext([JUDGE_FAST, JUDGE_SMART])
    await ctxPlugin(ctx, config)
    const agent = fakeAgent()
    await driveTurn(ctx, agent)
    const written = notices(await driveTurn(ctx, agent))
    expect(written).toHaveLength(1)
    const text = (written[0].content[0] as { text: string }).text
    expect(text).toContain('Fast → Smart')
    expect(text).toContain('fake-fast → fake-smart')
    expect(text).toContain('upgrade')
  })

  it('stays silent when nothing moved and verbose is off', async () => {
    const { ctx, config } = noticeContext([JUDGE_FAST, JUDGE_FAST])
    await ctxPlugin(ctx, config)
    const agent = fakeAgent()
    await driveTurn(ctx, agent)
    expect(notices(await driveTurn(ctx, agent))).toHaveLength(0)
  })

  it('reports every judged turn once verbose is on — the promise the log ring could not keep', async () => {
    const { ctx, config } = noticeContext([JUDGE_FAST, JUDGE_FAST], true)
    await ctxPlugin(ctx, config)
    const agent = fakeAgent()
    await driveTurn(ctx, agent)
    const written = notices(await driveTurn(ctx, agent))
    expect(written).toHaveLength(1)
    expect((written[0].content[0] as { text: string }).text).toContain('stay on')
  })
})

/**
 * SPEC §2.2/§2.3 — the `select` carrier's wiring.
 *
 * The pure half (probe, equality, resolver) is pinned by `tests/carrier.test.ts`.
 * What cannot be checked with a pure function is that the synchronous pre-set
 * lands where the loop will read it, that an unrelated insertion is a no-op,
 * and that `agent/request` stops proposing a route change on that carrier —
 * because on 0.2.2 proposing one is a hard error that fails the turn.
 */
describe('the select carrier wiring (SPEC §2.2, §2.3, §8.5)', () => {
  interface SeamCalls {
    selects: { provider: string; model: string }[]
    currents: number
  }

  /**
   * An agent shaped like a 0.2.2 host.
   *
   * `current` reports what the seam would hand the loop's snapshot, so a test
   * can assert the pre-set actually changed it instead of only counting calls.
   */
  function selectableAgent(initial?: { provider: string; model: string }) {
    const calls: SeamCalls = { selects: [], currents: 0 }
    let selection = initial
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => {
          calls.currents += 1
          return selection
        },
        select: (next: { provider: string; model: string }) => {
          calls.selects.push(next)
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, calls, selected: () => selection }
  }

  /** A 0.2.1-shaped agent: no `model` member at all. */
  function legacyAgent(): Agent {
    return { session: { header: { origin: 'user', delegationDepth: 0 } } } as unknown as Agent
  }

  /** Deliver one insertion through the real event, as `agent.send()` does. */
  function insert(ctx: Context, agent: Agent): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
  }

  it('pre-sets the tier model synchronously when the seam exists', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent()
    insert(ctx, agent)
    // Both tiers resolve through the stub llm (`resolveModelInfo` resolves).
    // Before any verdict the pre-set uses `routing.initialTier`, whose default
    // is `smart` — unjudged work must not start on the cheap tier (SPEC §2.3).
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })

  it('is idempotent: the same insertion twice writes once', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, calls } = selectableAgent()
    insert(ctx, agent)
    insert(ctx, agent)
    expect(calls.selects).toHaveLength(1)
  })

  it('follows a tier move: after the Judge upgrades, the next insertion writes Smart', async () => {
    // The whole point of the two-channel design (SPEC §2.3): the pre-set is
    // what carries the router's tier into a step. If a verdict could not move
    // that tier, the pre-set would be a one-shot latch on the first tier.
    const { ctx } = harnessContext({}, {
      stream: async function* stream() {
        const answer = '{"tier":"smart","confidence":0.9,"reason":"wide refactor"}'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const config = {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
    }
    await ctxPlugin(ctx, config)
    const { agent, selected } = selectableAgent()
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
    await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    // The verdict was written for the NEXT step (SPEC §2.3 channel 2).
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })

  it('does nothing on a 0.2.1-shaped agent', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    // The handler is registered either way; a legacy agent must be untouched
    // and must not throw (the emit would contain the throw, but a silent
    // no-op is the contract).
    expect(() => insert(ctx, legacyAgent())).not.toThrow()
  })

  it('does nothing while routing is off', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, { ...autoConfig(), enabled: false })
    const { agent, calls } = selectableAgent()
    insert(ctx, agent)
    expect(calls.selects).toHaveLength(0)
  })

  it('does nothing in manual mode', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'manual' } })
    const { agent, calls } = selectableAgent()
    insert(ctx, agent)
    expect(calls.selects).toHaveLength(0)
  })

  it('never pre-sets for a worker session', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, calls } = selectableAgent()
    const worker = {
      ...(agent as unknown as Record<string, unknown>),
      session: { header: { origin: 'subagent', delegationDepth: 1 } },
    } as unknown as Agent
    insert(ctx, worker)
    expect(calls.selects).toHaveLength(0)
  })

  it('agent/request leaves the route alone on a select carrier (0.2.2 would reject a change)', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent } = selectableAgent({ provider: 'fake', model: 'fake-fast' })
    // Manual override would normally rewrite the wire on the other carrier.
    // Here it reached the wire through the pre-set, so the incoming config
    // must come back verbatim.
    const incoming = { provider: 'fake', model: 'fake-fast', messages: [] }
    const wire = await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => incoming,
    )
    expect(wire).toBe(incoming)
  })

  // ALIGNMENT §R18.17. The case above cannot catch a handler that reconstructs
  // the wire from `state.sessionRoute`, because on that session `sessionRoute`
  // is still null and the reconstruction would be skipped either way. This one
  // gives the session a real initial selection, lets the pre-set record it and
  // overwrite the selection, and then demands the wire come back untouched: the
  // route the pre-set WROTE must win, not the one it remembered.
  it('does not substitute the remembered session route for the pre-set one', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const SESSION_ROUTE = { provider: 'mine', model: 'my-model' }
    const { agent, selected } = selectableAgent(SESSION_ROUTE)
    insert(ctx, agent)
    // The pre-set moved the session onto the router's route (the default
    // `initialTier` is `smart`) and remembered the user's own choice in
    // `state.sessionRoute`.
    const presetRoute = selected()
    expect(presetRoute).toEqual({ provider: 'fake', model: 'fake-smart' })
    const incoming = { provider: 'fake', model: 'fake-smart', messages: [] }
    const wire = await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => incoming,
    )
    // Untouched, and specifically NOT `mine/my-model`.
    expect(wire).toBe(incoming)
    expect(wire).not.toMatchObject({ provider: SESSION_ROUTE.provider })
  })

  // A step's route is frozen before `agent/pre-step`, so proposing anything here
  // is a hard error on 0.2.2. The handler must therefore be inert even when a
  // manual override is active — the pre-set is what applies it.
  it('stays inert on a select carrier even with a manual override pending', async () => {
    const { ctx } = harnessContext({ commands: { register: () => () => undefined } })
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'manual' } })
    const { agent } = selectableAgent({ provider: 'mine', model: 'my-model' })
    const incoming = { provider: 'mine', model: 'my-model', messages: [] }
    const wire = await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => incoming,
    )
    expect(wire).toBe(incoming)
  })

  it('agent/request still rewrites on a 0.2.1-shaped agent', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, autoConfig())
    const agent = legacyAgent()
    // Establish the router's route first, so a rewrite is actually due.
    insert(ctx, agent)
    const incoming = { provider: 'other', model: 'other-model', messages: [] }
    const wire = await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => incoming,
    )
    expect(wire).not.toBe(incoming)
    expect(wire).toMatchObject({ provider: 'fake', model: 'fake-fast' })
  })
})

/**
 * SPEC §2.3 — the cold-cache race the first implementation shipped with.
 *
 * `agent/inbox/inserted` is a synchronous emit and cannot await, so the pre-set
 * can only read the memoized availability map. A config refresh CLEARS that map
 * and refills it without awaiting, so an agent created right after a refresh can
 * reach its first insertion with nothing resolved — the turn then silently falls
 * back to the session selection, which is exactly the drift the carrier exists
 * to prevent.
 *
 * `agent/created` is a SERIAL event and the factory awaits it before releasing
 * queued work. Warming there is therefore the one placement that is both early
 * enough and awaited. These cases pin the awaiting itself, with a controllable
 * resolution promise, because "the cache happened to be warm" would pass even
 * with a fire-and-forget warm-up.
 */
describe('the pre-set never races the availability memo (SPEC §2.3)', () => {
  /** A context whose model resolution is held open until the test releases it. */
  function gatedContext() {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const asked: string[] = []
    const { ctx } = harnessContext({}, {
      resolveModelInfo: async (provider: string, model: string) => {
        asked.push(`${provider}/${model}`)
        await gate
        return undefined
      },
    })
    return { ctx, asked, release: () => release() }
  }

  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection }
  }

  function workerAgent(): Agent {
    return { session: { header: { origin: 'subagent', delegationDepth: 1 } } } as unknown as Agent
  }

  /** Settle-or-not probe: flush the microtask queue, then report. */
  async function hasSettled(promise: Promise<unknown>): Promise<boolean> {
    let done = false
    void promise.then(() => { done = true }, () => { done = true })
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
    return done
  }

  it('awaits the warm-up on `agent/created`, so queued work cannot outrun it', async () => {
    const { ctx, asked, release } = gatedContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent } = selectableAgent()
    const created = ctx.serial('agent/created', { agent, source: 'startup' } as never)
    // The warm-up is genuinely in flight…
    expect(asked.length).toBeGreaterThan(0)
    // …and the serial dispatch has NOT resolved while it is.
    expect(await hasSettled(created)).toBe(false)
    release()
    await created
    expect(await hasSettled(created)).toBe(true)
  })

  it('pre-sets on the first insertion once creation has resolved', async () => {
    const { ctx, release } = gatedContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent()
    const created = ctx.serial('agent/created', { agent, source: 'startup' } as never)
    release()
    await created
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })

  it('does not hold creation open for a worker session', async () => {
    const { ctx } = gatedContext()
    await ctxPlugin(ctx, autoConfig())
    const created = ctx.serial('agent/created', { agent: workerAgent(), source: 'startup' } as never)
    // Nothing is resolved for a worker, so nothing can hold its creation open.
    expect(await hasSettled(created)).toBe(true)
  })

  it('does not hold creation open while routing is off', async () => {
    const { ctx } = gatedContext()
    await ctxPlugin(ctx, { ...autoConfig(), enabled: false })
    const { agent } = selectableAgent()
    const created = ctx.serial('agent/created', { agent, source: 'startup' } as never)
    expect(await hasSettled(created)).toBe(true)
  })
})


/**
 * SPEC §2.3 — "`/route-force` remains exact: it is applied in the pre-set path,
 * so it does reach step 1."
 *
 * This is the claim that keeps the `select` carrier usable. Everything else
 * about the carrier is a documented downgrade — the Judge's verdict reaches only
 * the next step — so if the manual override ALSO missed step 1 there would be no
 * way at all to put a chosen model on the very next request. The override is
 * driven through the REAL command handler captured from `ctx.commands.register`,
 * not a hand-built state, so the wiring from command to pre-set is what is under
 * test.
 */
describe('/route-force reaches step 1 on a select carrier (SPEC §2.3)', () => {
  /** Capture the command definitions this plugin registers. */
  function commandCapture() {
    const byName = new Map<string, { handler: (input: unknown) => Promise<unknown> }>()
    const register = (definition: { name: string; handler: (input: unknown) => Promise<unknown> }) => {
      byName.set(definition.name, definition)
      return () => undefined
    }
    return { byName, register }
  }

  function selectableAgent(): { agent: Agent; selected: () => { provider: string; model: string } | undefined } {
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection }
  }

  function insert(ctx: Context, agent: Agent): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
  }

  /** Run one registered command the way the Host would. */
  async function force(
    byName: Map<string, { handler: (input: unknown) => Promise<unknown> }>,
    agent: Agent,
    rawInput: string,
  ): Promise<void> {
    const definition = byName.get('route-force')
    expect(definition, '/route-force must be registered').toBeDefined()
    await definition!.handler({ agent, rawInput })
  }

  it('a forced tier is written by the very next insertion, before the Judge runs', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent()
    // Baseline: the unjudged first turn starts on `initialTier` (smart).
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
    // The user pins Fast for the next turn.
    await force(byName, agent, 'fast')
    insert(ctx, agent)
    // The override beat initialTier AND the decided tier, and it landed before
    // any pre-step ran — which is exactly what "reaches step 1" means here.
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-fast' })
  })

  it('a forced provider/model is written verbatim, without availability arbitration', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent()
    await force(byName, agent, 'elsewhere/some-model')
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'elsewhere', model: 'some-model' })
  })

  it('clearing the override restores the pre-set tier', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent()
    await force(byName, agent, 'fast')
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-fast' })
    await force(byName, agent, 'auto')
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })

  // README: "`manual`: no judge, only explicit `/route-force` overrides apply".
  // On a `select` carrier the `agent/request` waterfall may not change the
  // route, so the pre-set is the ONLY place the override can land. Gating it on
  // `mode === 'auto'` made `/route-force` answer "Forcing Fast" and change
  // nothing (ALIGNMENT §R18.15).
  it('a forced tier still lands on a select carrier in `manual` mode', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'manual' } })
    const { agent, selected } = selectableAgent()
    await force(byName, agent, 'fast')
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-fast' })
  })

  it('a forced provider/model still lands on a select carrier in `manual` mode', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'manual' } })
    const { agent, selected } = selectableAgent()
    await force(byName, agent, 'elsewhere/pinned-model')
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'elsewhere', model: 'pinned-model' })
  })

  // `off` means fully passive on BOTH carriers: `agent/request` returns before
  // the manual-override branch, so a forced route does not reach the wire on a
  // `request` carrier either. The pre-set must match that, or the two carriers
  // would disagree about what `off` means (ALIGNMENT §R18.15).
  it('`off` stays fully passive: a forced route is not written on either carrier', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'off' } })
    const { agent, selected } = selectableAgent()
    await force(byName, agent, 'fast')
    insert(ctx, agent)
    expect(selected()).toBeUndefined()
  })

  it('`manual` without an override writes nothing (no judge, no routing)', async () => {
    const { byName, register } = commandCapture()
    const { ctx } = harnessContext({ commands: { register } })
    await ctxPlugin(ctx, { ...autoConfig(), routing: { mode: 'manual' } })
    const { agent, selected } = selectableAgent()
    insert(ctx, agent)
    expect(selected()).toBeUndefined()
    expect(byName.get('route-force'), '/route-force must stay registered in manual').toBeDefined()
  })
})

/**
 * SPEC §2 step 2 — a RELEASE means "as if the plugin were not installed".
 *
 * The `select` carrier breaks that promise in a way the `request` carrier never
 * could: the pre-set writes the router's route on `agent/inbox/inserted`, which
 * runs BEFORE `agent/pre-step` discovers that every Judge rung failed. When the
 * turn then releases, `agent/request` passes the wire through untouched — but
 * the wire already carries the router's model, because the session selection
 * was overwritten. The turn therefore runs on a tier the router chose with no
 * evidence, which is precisely the behaviour release exists to prevent.
 */
describe('a released turn runs on the session own model (SPEC §2 step 2)', () => {
  /** A context whose Judge never answers, so the ladder falls to rung 3. */
  function deadJudgeContext(extra: Record<string, unknown> = {}) {
    const { ctx } = harnessContext(extra, {
      stream: async function* stream() {
        throw new Error('judge is down')
      },
    })
    return ctx
  }

  function selectableAgent(initial: { provider: string; model: string }) {
    let selection: { provider: string; model: string } | undefined = initial
    const writes: { provider: string; model: string }[] = []
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          writes.push(next)
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, writes, selected: () => selection }
  }

  function insert(ctx: Context, agent: Agent): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
  }

  async function driveTurn(ctx: Context, agent: Agent) {
    return ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
  }

  it('restores the session selection when the Judge is unreachable', async () => {
    // The user's own choice, which release must hand back untouched.
    const SESSION_ROUTE = { provider: 'mine', model: 'my-model' }
    const ctx = deadJudgeContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, selected } = selectableAgent(SESSION_ROUTE)
    insert(ctx, agent)
    // The pre-set could not know the Judge was down, so it wrote its own route.
    await driveTurn(ctx, agent)
    // Having learned there is no Judge, the router must put the session back on
    // the model it had — otherwise release is a silent downgrade.
    expect(selected()).toEqual(SESSION_ROUTE)
  })

  it('does not keep writing its route on later released turns', async () => {
    const SESSION_ROUTE = { provider: 'mine', model: 'my-model' }
    const ctx = deadJudgeContext()
    await ctxPlugin(ctx, autoConfig())
    const { agent, writes, selected } = selectableAgent(SESSION_ROUTE)
    insert(ctx, agent)
    await driveTurn(ctx, agent)
    insert(ctx, agent)
    const writesBefore = writes.length
    await driveTurn(ctx, agent)
    expect(selected()).toEqual(SESSION_ROUTE)
    // Falsifiability (ALIGNMENT §R18.17): asserting only the final selection
    // hides the defect, because the release handback writes the session route
    // back and masks a pre-set that wrote again. A released session must do
    // ZERO further writes — otherwise every later turn appends a `model/selection`
    // event and its own switch notice, and the session visibly flickers between
    // the router's route and the user's.
    expect(writes.length).toBe(writesBefore)
  })

  it('keeps router ownership when the Judge answers: a decisive fast verdict pre-sets fast', async () => {
    const { ctx } = harnessContext({}, {
      stream: async function* stream() {
        const answer = '{"tier":"fast","confidence":0.95,"reason":"small"}'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'smart' },
    })
    const { agent, selected } = selectableAgent({ provider: 'mine', model: 'my-model' })
    insert(ctx, agent)
    await driveTurn(ctx, agent)
    // The first turn starts on initialTier (`smart`) and a single fast verdict
    // is gated by `downgradeMemory`, so this turn stays Smart — that is the EV
    // decision, not a release. What matters here is that the router still OWNS
    // the selection: the next insertion must pre-set its tier, not hand the
    // session back.
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })
})

/**
 * SPEC §7.1 condition 4 — "there is no config knob that can force the
 * orchestrator prompt onto a non-Smart run."
 *
 * The `select` carrier breaks the assumption that gate was written on. The gate
 * reads `decisionTier`, which is what the Judge decided; but the step that
 * actually runs is the one the synchronous PRE-SET wrote, because the loop had
 * already snapshotted it. A session sitting on Fast whose Judge says "smart"
 * therefore enters orchestration while the step still runs on Fast — the CTO
 * prompt lands on a cheap model, which is exactly what condition 4 promises can
 * never happen.
 */
describe('orchestration never starts on a Fast run (SPEC §7.1 condition 4)', () => {
  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection }
  }

  /**
   * A context with a working Judge and the delegate tool.
   *
   * The orchestrator prompt is a section whose text is a FUNCTION evaluated at
   * render time, so capturing the registration would pass in both cases. The
   * capture below keeps the section and asks it to render for the agent, which
   * is the same call the harness makes.
   */
  function orchestratingContext(tierAnswer: 'fast' | 'smart') {
    const sections = new Map<string, { text: (context: { agent?: Agent }) => string }>()
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
      systemPrompt: {
        section: (section: { name: string; text?: (context: { agent?: Agent }) => string }) => {
          sections.set(section.name, { text: section.text ?? (() => '') })
          return () => undefined
        },
        variable: () => () => undefined,
      },
    }, {
      stream: async function* stream() {
        const answer = JSON.stringify({ tier: tierAnswer, confidence: 0.95, reason: 'probe', orchestrate: true })
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }, {
      register: () => () => undefined,
      get: (name: string) => (name === 'delegate' ? { name: 'delegate' } : undefined),
    })
    /** Render the orchestrator section the way the harness would. */
    const orchestratorText = (agent: Agent): string =>
      sections.get('shift-router:orchestrator')?.text({ agent }) ?? ''
    return { ctx, orchestratorText }
  }

  function insert(ctx: Context, agent: Agent): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
  }

  it('does not enter orchestration when the step runs Fast, even if the Judge says smart', async () => {
    const { ctx, orchestratorText } = orchestratingContext('smart')
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      // The pre-set writes Fast for the step, so the step RUNS Fast.
      routing: { mode: 'auto', initialTier: 'fast' },
      orchestration: { mode: 'auto' },
    })
    const { agent, selected } = selectableAgent()
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-fast' })
    await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    // The Judge said Smart, but this step is running Fast. The CTO prompt must
    // NOT be active — SPEC §7.1 condition 4 promises exactly this.
    expect(orchestratorText(agent)).toBe('')
  })

  it('enters orchestration when the step really runs Smart', async () => {
    const { ctx, orchestratorText } = orchestratingContext('smart')
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'smart' },
      orchestration: { mode: 'auto' },
    })
    const { agent, selected } = selectableAgent()
    insert(ctx, agent)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
    const decision = await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    expect(decision.kind).toBe('enter')
    expect(orchestratorText(agent)).toContain('CTO')
  })
})

/**
 * `state.presetTier` is a per-step fact and must not leak into the next turn.
 *
 * The pre-set skips writing when it cannot resolve a route, when routing is
 * released, and when the route already matches. In each case the tier recorded
 * for the PREVIOUS step would still be sitting there, and the orchestration gate
 * (SPEC §7.1 condition 4) would read a stale answer for a step the pre-set never
 * decided.
 */
describe('the recorded preset tier does not leak across turns', () => {
  function selectableAgent(initial?: { provider: string; model: string }) {
    let selection = initial
    const writes: Array<{ provider: string; model: string }> = []
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          writes.push({ ...next })
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection, writes }
  }

  function insert(ctx: Context, agent: Agent): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
  }

  async function driveTurn(ctx: Context, agent: Agent, turn: number) {
    return ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'refactor the router' }],
          source: { kind: 'user' },
        })],
        turn,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
  }

  // The gate reads the tier that SERVES the step, and that value is consumed
  // every turn. Two things must hold at once: the tier is recorded even when the
  // pre-set needs no write (ALIGNMENT §R18.16), and a turn must not inherit the
  // previous turn's answer.
  //
  // Timeline here: turn 1 judges `fast`, so the session's tier becomes `fast`.
  // Turn 2's pre-set therefore resolves the Fast route, which is already
  // current — no write — so turn 2 ALSO runs Fast even though its own Judge says
  // `smart`. The CTO prompt must be refused on turn 2. The Judge's `smart`
  // verdict lands on turn 3, whose pre-set then really writes Smart, and only
  // there does orchestration start.
  it('a step that runs Fast refuses orchestration even when its own Judge says smart', async () => {
    const sections = new Map<string, { text: (context: { agent?: Agent }) => string }>()
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
      systemPrompt: {
        section: (section: { name: string; text?: (context: { agent?: Agent }) => string }) => {
          sections.set(section.name, { text: section.text ?? (() => '') })
          return () => undefined
        },
        variable: () => () => undefined,
      },
    }, {
      // Turn 1: fast. Turns 2+: smart, and asking to orchestrate.
      stream: (function () {
        let call = 0
        return async function* stream() {
          const tier = call === 0 ? 'fast' : 'smart'
          call += 1
          const answer = JSON.stringify({ tier, confidence: 0.95, reason: 'probe', orchestrate: true })
          yield { type: 'text-delta', index: 0, text: answer }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      })(),
    }, {
      register: () => () => undefined,
      get: (name: string) => (name === 'delegate' ? { name: 'delegate' } : undefined),
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'fast' },
      orchestration: { mode: 'auto' },
    })
    const { agent, selected, writes } = selectableAgent()
    insert(ctx, agent)
    const step1 = selected()
    await driveTurn(ctx, agent, 1)
    // Turn 1 ran Fast, so the gate must have refused a CTO run.
    const afterTurn1 = sections.get('shift-router:orchestrator')?.text({ agent }) ?? ''
    expect(step1).toEqual({ provider: 'fake', model: 'fake-fast' })
    expect(afterTurn1).toBe('')

    insert(ctx, agent)
    const step2 = selected()
    const writesBeforeTurn2 = writes.length
    await driveTurn(ctx, agent, 2)
    const afterTurn2 = sections.get('shift-router:orchestrator')?.text({ agent }) ?? ''
    // Turn 2 still runs Fast: the pre-set resolved the already-current Fast
    // route, so no write happened — and the gate must still see `fast`.
    expect(step2).toEqual({ provider: 'fake', model: 'fake-fast' })
    expect(writesBeforeTurn2).toBe(1)
    expect(afterTurn2).toBe('')

    // Turn 3: the session's tier is now `smart`, so the pre-set really writes
    // Smart and orchestration is allowed. This is also the no-leak check: turn
    // 3 needed its own verdict, not turn 1's.
    insert(ctx, agent)
    const step3 = selected()
    await driveTurn(ctx, agent, 3)
    const afterTurn3 = sections.get('shift-router:orchestrator')?.text({ agent }) ?? ''
    expect(step3).toEqual({ provider: 'fake', model: 'fake-smart' })
    expect(afterTurn3).toContain('CTO')
  })

  // ALIGNMENT §R18.16. The gate reads the tier that SERVES this step. When the
  // resolved pre-set route already equals the session's current selection, no
  // `select()` write happens — but the step still runs on that route, so the
  // tier must still be recorded. Recording only on a real write made
  // `presetTier` null and dropped the gate back to the Judge's verdict, which
  // on this carrier describes the NEXT step; the CTO prompt then started on a
  // Fast step and broke SPEC §7.1 condition 4.
  it('records the tier even when the pre-set route is already current', async () => {
    const sections = new Map<string, { text: (context: { agent?: Agent }) => string }>()
    const { ctx } = harnessContext({
      subagents: {
        startActivation: async () => ({
          childId: 'child',
          result: Promise.resolve({ output: [], stopReason: 'completed' }),
          dispose: async () => undefined,
        }),
      },
      systemPrompt: {
        section: (section: { name: string; text?: (context: { agent?: Agent }) => string }) => {
          sections.set(section.name, { text: section.text ?? (() => '') })
          return () => undefined
        },
        variable: () => () => undefined,
      },
    }, {
      // Turn 1 judges `fast`; turn 2 judges `smart` (complex, wants a CTO run).
      stream: (function () {
        let call = 0
        return async function* stream() {
          const tier = call === 0 ? 'fast' : 'smart'
          call += 1
          const answer = JSON.stringify({ tier, confidence: 0.95, reason: 'probe', orchestrate: true })
          yield { type: 'text-delta', index: 0, text: answer }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      })(),
    }, {
      register: () => () => undefined,
      get: (name: string) => (name === 'delegate' ? { name: 'delegate' } : undefined),
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      // `initialTier: 'fast'` puts the session on the Fast model from the start,
      // so turn 1's pre-set writes, and turn 2's pre-set resolves the SAME route
      // and needs no write — the state that used to skip the record.
      routing: { mode: 'auto', initialTier: 'fast' },
      orchestration: { mode: 'auto' },
    })
    const { agent, writes } = selectableAgent()
    insert(ctx, agent)
    const step1 = writes.length
    await driveTurn(ctx, agent, 1)
    expect(step1).toBe(1) // turn 1 did write
    insert(ctx, agent)
    const step2Writes = writes.length
    await driveTurn(ctx, agent, 2)
    // No second write: the route was already in force.
    expect(step2Writes).toBe(step1)
    // ...and yet the CTO prompt is still refused, because the step runs Fast.
    const cto = sections.get('shift-router:orchestrator')?.text({ agent }) ?? ''
    expect(cto).toBe('')
  })
})

/**
 * SPEC §2.3 — the pre-set reaches the WIRE, not just the seam.
 *
 * The real 0.2.2 loop seeds `agent/request` from the step's snapshot
 * (`{ ...controls, ...selection }`, `agent-loop/src/agent.ts:635`), so the
 * config the waterfall receives is already the pre-set route. This case models
 * that faithfully: the stub yields whatever `agent.model.current()` says. It is
 * the only way to show that the router's write survives into the request without
 * re-asserting the mechanic the loop owns.
 */
describe('the pre-set reaches the wire on a select carrier (SPEC §2.3)', () => {
  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection }
  }

  it('agent/request hands the pre-set route through untouched', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'smart' },
    })
    const { agent, selected } = selectableAgent()
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'refactor the router' }],
        source: { kind: 'user' },
      }),
    } as never)
    const preSet = selected()
    expect(preSet).toEqual({ provider: 'fake', model: 'fake-smart' })
    // Model the loop's seed: the waterfall receives the snapshot, which is the
    // route the router wrote.
    const seeded = { provider: preSet!.provider, model: preSet!.model, messages: [] as never[] }
    const wire = await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => seeded,
    )
    expect(wire).toBe(seeded)
    expect(wire).toMatchObject({ provider: 'fake', model: 'fake-smart' })
  })
})

/**
 * A pre-set write must not rewrite the router's DECISION.
 *
 * `applyModelSwitch()` records which tier/provider/model the router now OWNS —
 * the decision state that EV, downgrade memory and `/router status` all read.
 * The pre-set writes something different: which model serves the next step.
 * Calling the first for the second makes a Fast verdict report Smart, and makes
 * the downgrade streak start from a tier the Judge never chose.
 */
describe('a pre-set write does not move the router decision (SPEC §2.1, §2.3)', () => {
  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, selected: () => selection }
  }

  function captureCommands() {
    const byName = new Map<string, { handler: (input: unknown) => Promise<unknown> }>()
    return {
      byName,
      register: (definition: { name: string; handler: (input: unknown) => Promise<unknown> }) => {
        byName.set(definition.name, definition)
        return () => undefined
      },
    }
  }

  it('/router status reports the Judge decision, not the pre-set tier', async () => {
    const { byName, register } = captureCommands()
    const { ctx } = harnessContext({ commands: { register } }, {
      stream: async function* stream() {
        const answer = '{"tier":"fast","confidence":0.95,"reason":"simple task"}'
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'smart' },
    })
    const { agent } = selectableAgent()
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'simple change' }],
        source: { kind: 'user' },
      }),
    } as never)
    await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'simple change' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    const result = await byName.get('router')!.handler({ agent, rawInput: 'status' }) as { text: string }
    // The pre-set started the session on Smart (`initialTier`), and the Judge
    // said Fast. A first fast verdict does not clear the downgrade gate, so the
    // router's decision is still Smart — and the status line must say exactly
    // that, not echo the pre-set write.
    expect(result.text).toContain('smart')
    expect(result.text).not.toMatch(/Current:.*fake-fast/)
  })
})

/**
 * SPEC §8.5 — failover is step-boundary on a `select` carrier.
 *
 * The step's selection is frozen once preparation starts, so a `retry` would
 * re-propose the same route and the loop's guard would fail the turn with a
 * harness error instead of the model error the user needs to see. The handler
 * must therefore cool the model down and move the NEXT step, returning
 * `undefined` (delegate to `next()`) rather than `{ kind: 'retry' }`.
 */
describe('failover is step-boundary on a select carrier (SPEC §8.5)', () => {
  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const writes: { provider: string; model: string }[] = []
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          writes.push(next)
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, writes }
  }

  /**
   * A downstream decision the waterfall must propagate verbatim.
   *
   * `next()` returning `undefined` is indistinguishable from the handler
   * returning `undefined` — so a stub that resolves `undefined` cannot tell
   * "passed the decision through" from "swallowed it". The sentinel makes the
   * two observable (ALIGNMENT §R18.17).
   */
  const DOWNSTREAM = { kind: 'inner-default' } as const

  async function reachRequestError(ctx: Context, agent: Agent) {
    return ctx.waterfall(
      'agent/request-error',
      {
        agent,
        turn: 1,
        step: 1,
        provider: 'fake',
        failure: { code: 'RATE_LIMIT', message: '429 rate limit' },
        retryPolicy: undefined,
        signal: new AbortController().signal,
      } as never,
      async () => DOWNSTREAM as never,
    )
  }

  it('cools the model, moves the next step, and does NOT ask for a retry', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: {
          models: [
            { provider: 'fake', model: 'fake-fast', priority: 1 },
            { provider: 'fake', model: 'fake-alt', priority: 2 },
          ],
        },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'fast' },
    })
    const { agent, writes } = selectableAgent()
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'simple change' }],
        source: { kind: 'user' },
      }),
    } as never)
    await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'simple change' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    const before = writes.length
    const action = await reachRequestError(ctx, agent)
    // Not a retry, and the downstream decision passes through untouched: the
    // frozen selection would make a rebuild a hard error, so the handler must
    // hand the loop whatever the inner default said.
    expect(action).toBe(DOWNSTREAM)
    expect(writes.length).toBe(before + 1)
    expect(writes.at(-1)).toEqual({ provider: 'fake', model: 'fake-alt' })
  })

  it('still retries inside the step on a request carrier', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: {
          models: [
            { provider: 'fake', model: 'fake-fast', priority: 1 },
            { provider: 'fake', model: 'fake-alt', priority: 2 },
          ],
        },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto' },
    })
    // A 0.2.1-shaped agent: no `model` seam, so the `request` carrier applies.
    const agent = { session: { header: { origin: 'user', delegationDepth: 0 } } } as unknown as Agent
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'simple change' }],
        source: { kind: 'user' },
      }),
    } as never)
    await ctx.waterfall(
      'agent/pre-step',
      {
        agent,
        messages: [createUserMessage({
          content: [{ type: 'text', text: 'simple change' }],
          source: { kind: 'user' },
        })],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    // The failure is attributed through `lastRequestProvider`, which only
    // `agent/request` records — so the wire must be observed once first, the
    // way a real step settles it before the stream fails.
    await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => ({ provider: 'fake', model: 'fake-fast', messages: [] }),
    )
    const action = await reachRequestError(ctx, agent)
    expect(action).toEqual({ kind: 'retry' })
  })
})

/**
 * SPEC §2.3 channel 2 — "a multi-step turn runs step 1 on the pre-set tier and
 * steps 2..n on the Judge's verdict".
 *
 * That sentence is the whole justification for accepting the carrier's
 * downgrade: if the verdict did NOT reach step 2, a `select` host would degrade
 * every turn to session-level routing and the two-channel design would buy
 * nothing. Nothing tested it, so it is pinned here by driving the real sequence:
 * pre-set, step 1 pre-step (the Judge upgrades), then a tool continuation and
 * step 2's pre-step, watching what the seam holds at each boundary.
 */
describe('the verdict reaches step 2 of a multi-step turn (SPEC §2.3)', () => {
  function selectableAgent() {
    let selection: { provider: string; model: string } | undefined
    const writes: { provider: string; model: string }[] = []
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          writes.push(next)
          selection = next
        },
      },
    }
    return { agent: agent as unknown as Agent, writes, selected: () => selection }
  }

  function insert(ctx: Context, agent: Agent, text: string, source: Record<string, unknown>): void {
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text }],
        source: source as never,
      }),
    } as never)
  }

  function preStep(ctx: Context, agent: Agent, step: number, messages: UserMessage[]) {
    return ctx.waterfall(
      'agent/pre-step',
      { agent, messages, turn: 1, step, signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages: [] }),
    )
  }

  it('step 1 runs the pre-set tier and step 2 runs the Judge tier', async () => {
    const { ctx } = harnessContext({}, {
      stream: async function* stream() {
        const answer = '{"tier":"smart","confidence":0.95,"reason":"complex task"}'
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'fast' },
    })
    const { agent, selected } = selectableAgent()
    const prompt = [createUserMessage({
      content: [{ type: 'text', text: 'design a migration plan' }],
      source: { kind: 'user' },
    })]
    insert(ctx, agent, 'design a migration plan', { kind: 'user' })
    // Step 1's model was snapshotted from the pre-set BEFORE this waterfall.
    const atStepOne = selected()
    expect(atStepOne).toEqual({ provider: 'fake', model: 'fake-fast' })
    await preStep(ctx, agent, 1, prompt)
    // The Judge's upgrade was written for the NEXT step.
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
    // A tool continuation arrives, then step 2 begins.
    insert(ctx, agent, 'tool output', { kind: 'runtime-context' })
    await preStep(ctx, agent, 2, prompt)
    // Step 2's snapshot therefore carries the verdict — the reason the
    // two-channel design is worth its complexity.
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-smart' })
  })

  it('a Fast verdict keeps a Fast multi-step turn on Fast', async () => {
    const { ctx } = harnessContext({}, {
      stream: async function* stream() {
        const answer = '{"tier":"fast","confidence":0.95,"reason":"simple"}'
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: { models: [{ provider: 'fake', model: 'fake-fast', priority: 1 }] },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'fast' },
    })
    const { agent, selected } = selectableAgent()
    const prompt = [createUserMessage({
      content: [{ type: 'text', text: 'small change' }],
      source: { kind: 'user' },
    })]
    insert(ctx, agent, 'small change', { kind: 'user' })
    await preStep(ctx, agent, 1, prompt)
    insert(ctx, agent, 'tool output', { kind: 'runtime-context' })
    await preStep(ctx, agent, 2, prompt)
    expect(selected()).toEqual({ provider: 'fake', model: 'fake-fast' })
  })
})

/**
 * SPEC §8.5 + §2.3 interaction — a mid-turn insertion must not undo a failover.
 *
 * After `agent/request-error` steers the next step onto a healthy model, the
 * loop inserts a tool continuation, which fires `agent/inbox/inserted` again and
 * re-runs the pre-set. If the pre-set ignored cooldowns it would resolve the
 * model that just failed and overwrite the failover — silently sending the next
 * step back to a route known to be down.
 */
describe('a mid-turn insertion does not undo a failover (SPEC §8.5)', () => {
  it('keeps the failover route after the tool continuation is inserted', async () => {
    const { ctx } = harnessContext()
    await ctxPlugin(ctx, {
      ...autoConfig(),
      tiers: {
        fast: {
          models: [
            { provider: 'fake', model: 'fake-fast', priority: 1 },
            { provider: 'fake', model: 'fake-alt', priority: 2 },
          ],
        },
        smart: { models: [{ provider: 'fake', model: 'fake-smart', priority: 1 }] },
      },
      routing: { mode: 'auto', initialTier: 'fast' },
    })
    let selection: { provider: string; model: string } | undefined
    const agent = {
      session: { header: { origin: 'user', delegationDepth: 0 } },
      model: {
        current: () => selection,
        select: (next: { provider: string; model: string }) => {
          selection = next
        },
      },
    } as unknown as Agent
    const prompt = [createUserMessage({
      content: [{ type: 'text', text: 'simple change' }],
      source: { kind: 'user' },
    })]
    ctx.emit('agent/inbox/inserted', { agent, message: prompt[0]! } as never)
    await ctx.waterfall(
      'agent/pre-step',
      { agent, messages: prompt, turn: 1, step: 1, signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages: [] }),
    )
    // Observe the wire once so the failure is attributable.
    await ctx.waterfall(
      'agent/request',
      { agent, turn: 1, step: 1, signal: new AbortController().signal },
      async () => ({ provider: 'fake', model: 'fake-fast', messages: [] }),
    )
    await ctx.waterfall(
      'agent/request-error',
      {
        agent,
        turn: 1,
        step: 1,
        provider: 'fake',
        failure: { code: 'RATE_LIMIT', message: '429 rate limit' },
        retryPolicy: undefined,
        signal: new AbortController().signal,
      } as never,
      async () => undefined,
    )
    expect(selection).toEqual({ provider: 'fake', model: 'fake-alt' })
    // The tool continuation fires the pre-set again.
    ctx.emit('agent/inbox/inserted', {
      agent,
      message: createUserMessage({
        content: [{ type: 'text', text: 'tool output' }],
        source: { kind: 'runtime-context' } as never,
      }),
    } as never)
    // Still on the healthy model: the pre-set honours the same cooldown.
    expect(selection).toEqual({ provider: 'fake', model: 'fake-alt' })
  })
})
