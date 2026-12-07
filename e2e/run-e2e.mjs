#!/usr/bin/env node
/**
 * dsh-shift-router — credential-free end-to-end verification
 *
 * Proves the packaged plugin installs into a scratch DSH profile and routes a
 * real turn, with no API key anywhere:
 *
 *   1. build a throwaway DSH_HOME + a derived `headless` profile
 *   2. install THIS checkout as a bundle (`dsh plugin add`)
 *   3. run one turn under `--patch e2e/overlay.yml` (fake LLM adapter)
 *   4. assert the turn ran on the Smart tier model — i.e. the Judge ran, the EV
 *      rule escalated, and the wire model was actually switched — and that the
 *      `[shift-router]` route notice was admitted to the step, which the fake
 *      model witnesses by reporting what the harness handed it
 *   5. run a second turn under `e2e/legacy-config-overlay.yml`, a profile
 *      patched with the PRE-alignment config (legacy knobs at their old
 *      defaults plus the removed `requireSmartModel` key), and assert the same
 *      outcome — the upgrade path is part of "installs and runs"
 *   6. run a third turn under `e2e/orchestration-overlay.yml`, which uses the
 *      plugin's DEFAULT orchestration mode and mounts the web-only
 *      `subagent-model-selection-settings` row beside it. That branch used to
 *      abort the whole boot, so this asserts the composition applies and the
 *      turn still routes.
 *   7. pack the package and boot the PACKED artifact in a second scratch
 *      profile (`web`, so the card's composition is exercised) — devDependencies
 *      are absent there, so a runtime import that is not a declared dependency
 *      fails here instead of in a user's install — then read the boot payload
 *      back from the running server and assert the browser half is actually
 *      OFFERED to the client module loader (a `dsh.client.platform` or id
 *      mistake is otherwise silent: the card simply never loads)
 *   8. assert the Host serves the `shift-router` settings namespace with the
 *      composed values (a WRITE there deadlocks the boot — see §R15.9; the write
 *      path is covered by the browser check instead)
 *
 * Usage:
 *   node e2e/run-e2e.mjs            # scratch home under the OS temp dir
 *   node e2e/run-e2e.mjs --keep     # keep it for inspection
 *   DSH_BIN=/path/to/dsh node e2e/run-e2e.mjs
 *
 * Exit code 0 = pass. The scratch home is deleted unless --keep is passed, so
 * this never touches the user's real DSH_HOME.
 */

import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
// `??` does NOT fall back on an empty string, and a GitHub Actions step whose
// output never got set yields exactly `DSH_BIN=""` — so trim, then fall back.
// (Learned the hard way: `spawnSync('')` throws ERR_INVALID_ARG_VALUE.)
const DSH = process.env.DSH_BIN?.trim() || 'dsh'
const KEEP = process.argv.includes('--keep')
const PROFILE = 'shift-router-e2e'
/** Separate profile for the packed-artifact boot, in the same scratch home. */
const PACK_PROFILE = 'shift-router-packed'

const home = mkdtempSync(join(tmpdir(), 'shift-router-e2e-'))
const probeOut = join(home, 'settings-probe.json')

/**
 * Run one command, streaming nothing, returning {code, output}.
 *
 * EVERY command is bounded. This used to resolve only on `close`, and a stalled
 * `dsh plugin add` therefore cost the full CI job limit: run 35823766557 passed
 * every routing assertion, packed the tarball, then sat on the packed install for
 * six hours until GitHub cancelled it — one blocked pnpm fetch reported as
 * "The operation was canceled", with no indication of which step hung.
 *
 * A stall is now a one-line diagnosis naming the step, and the run stops there:
 * continuing would cascade false negatives into every later assertion, which is
 * the same failure shape `preflight()` was written for.
 *
 * @param args - CLI arguments.
 * @param options.allowFailure - do not fail the run on a non-zero exit.
 * @param options.env - extra environment.
 * @param options.budgetMs - wall-clock budget for this one command.
 * @param options.label - what to call this step in a failure message.
 */
function run(args, { allowFailure = false, env = {}, budgetMs = 240_000, label } = {}) {
  return new Promise((done) => {
    const child = spawn(DSH, args, {
      cwd: REPO,
      env: { ...process.env, DSH_HOME: home, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let settled = false
    const what = label ?? `${DSH} ${args.join(' ')}`
    const finish = (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done({ code, output })
    }
    const timer = setTimeout(() => {
      console.error(
        `✗ ${what} did not finish within ${Math.round(budgetMs / 1000)}s — stopping.\n` +
          `  This is a stall in an install or boot step, not an assertion failure; the last output was:\n` +
          `${output.split('\n').slice(-12).map((line) => `  ${line}`).join('\n')}`,
      )
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2000).unref()
      // A stalled step invalidates everything after it, so stop rather than
      // report a cascade of consequences as if they were independent defects.
      process.exit(1)
    }, budgetMs)
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', (error) => finish(-1, `${output}\n${error.message}`))
    child.on('close', (code) => {
      if (code !== 0 && !allowFailure) {
        console.error(`✗ ${what}\n${output}`)
        process.exitCode = 1
      }
      finish(code)
    })
  })
}

/**
 * Run a command that is expected to SERVE (not exit), and return once it either
 * printed its listening URL or the budget expired. Always kills the child: a
 * gate that can hang is not a gate.
 * @param args - CLI arguments.
 * @param options - extra environment, budget, settle pattern, and an optional
 *   hook awaited while the server is still up (the child is killed on settle, so
 *   anything that must talk to the running server has to happen there).
 * @returns the process output.
 */
function runBounded(args, { env = {}, budgetMs = 40_000, settleOn = /dsh web: http/, whileServing } = {}) {
  return new Promise((done) => {
    const child = spawn(DSH, args, {
      cwd: REPO,
      env: { ...process.env, DSH_HOME: home, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let settled = false
    const finish = async (timedOut = false) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(poll)
      if (!timedOut && whileServing !== undefined) {
        // Failures surface through the caller's assertions, not as a hang.
        try {
          await whileServing(output)
        } catch {
          /* the assertion that consumes the result reports the failure */
        }
      }
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2000).unref()
      done(output)
    }
    const timer = setTimeout(() => void finish(true), budgetMs)
    const poll = setInterval(() => {
      if (settleOn.test(output)) void finish()
    }, 200)
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', (error) => { output += `\n${error.message}`; void finish(true) })
    child.on('close', () => void finish(true))
  })
}

const step = (message) => console.log(`\n▸ ${message}`)

/**
 * Read the boot payload the browser would receive: the printed URL carries a
 * one-shot token that sets the auth cookie and redirects, so the cookie is
 * carried to the second request by hand.
 * @param bootOutput - the serving process's stdout/stderr.
 * @returns the index HTML, or '' when it could not be read.
 */
async function readBootPayload(bootOutput) {
  const url = bootOutput.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/)?.[1]
  if (url === undefined) return ''
  try {
    const handshake = await fetch(url, { redirect: 'manual' })
    const cookie = handshake.headers.getSetCookie?.()[0]?.split(';')[0]
    const index = await fetch(new URL('/', url), {
      headers: cookie === undefined ? {} : { cookie },
    })
    return index.ok ? await index.text() : ''
  } catch {
    return ''
  }
}

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`)
    return
  }
  console.error(`  ✗ ${message}`)
  process.exitCode = 1
}

/**
 * Fail fast when a prerequisite is missing.
 *
 * `dsh plugin … add` forwards to **pnpm on PATH** (the official publish doc says
 * so), and this script installs a bundle twice. Because `assert()` records rather
 * than throws, one missing tool otherwise surfaces as half a dozen unrelated red
 * assertions — no namespace registered, an empty model catalog, failed
 * packed-install checks — and the real cause is buried in the first line of the
 * noise. This turns that into one sentence that names the fix.
 */
function preflight() {
  const problems = []
  // An empty binary makes spawnSync throw instead of failing the check, so ask
  // the question the check actually cares about: is there something to run?
  const dsh = DSH ? spawnSync(DSH, ['--version'], { encoding: 'utf8' }) : { error: new Error('empty') }
  if (dsh.error || dsh.status !== 0) {
    problems.push(
      `  • the dsh CLI is not runnable as "${DSH}"` +
        (process.env.DSH_BIN?.trim()
          ? ' (that path came from $DSH_BIN)'
          : ' — install @deepseek-ai/dsh, or set $DSH_BIN to its bin'),
    )
  }
  const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8' })
  if (pnpm.error || pnpm.status !== 0) {
    problems.push(
      '  • pnpm is not on PATH — `dsh plugin … add` forwards to it, so every install below would fail; install pnpm (`npm i -g pnpm`, or corepack)',
    )
  }
  if (problems.length === 0) return
  console.error('\n✗ missing prerequisites for the e2e:')
  console.error(problems.join('\n'))
  console.error('')
  process.exit(1)
}

/**
 * The running harness's model-selection carrier (SPEC §2.2).
 *
 * `request` hosts let the plugin replace the wire config in `agent/request`, so
 * a judged turn runs on the tier the Judge chose. `select` hosts (DSH 0.2.2+)
 * snapshot a step's model BEFORE `agent/pre-step`, so the Judge's verdict can
 * only reach the NEXT step: a single-turn run stays on `routing.initialTier`.
 *
 * Both behaviours are CORRECT; asserting one of them on both hosts would either
 * hide a regression or fail a healthy plugin. So the expected model is derived
 * from the host, and the derivation itself is asserted (`carrierLine`).
 */
function carrierOf(version) {
  // Same rule the plugin uses: structure, not identity. `0.2.2-alpha.2` is the
  // first generation with the frozen selection; `<0.2.2` has the wire carrier.
  const [major, minor, patchAndRest] = version.split('.')
  const minorNumber = Number(minor)
  const patchNumber = Number((patchAndRest ?? '0').split('-')[0])
  if (Number(major) > 0 || minorNumber > 2) return 'select'
  if (minorNumber < 2) return 'request'
  // 0.2.x: `0.2.0` and `0.2.1` are `request`; `0.2.2+` is `select`.
  return patchNumber >= 2 ? 'select' : 'request'
}

preflight()

const DSH_VERSION = (spawnSync(DSH, ['--version'], { encoding: 'utf8' }).stdout ?? '').trim()
const CARRIER = carrierOf(DSH_VERSION)
/**
 * The model a single-turn run must land on.
 *
 * These two differ, and that difference IS the carrier contract:
 *
 *   request → the Judge's `smart` verdict drives this very turn, so the run
 *             escalates to `fake-smart` even though `initialTier` is `fast`.
 *   select  → the step's model was snapshotted before `agent/pre-step`, so the
 *             Judge can only reach the NEXT step; the run stays on the
 *             `initialTier` this overlay pins (`fast`).
 *
 * The overlay pins `initialTier: fast` on purpose. With the shipped default
 * (`smart`) both carriers would print `fake-smart` and a broken pre-set would
 * look identical to a working Judge.
 */
const EXPECTED_MODEL = CARRIER === 'request' ? 'fake/fake-smart' : 'fake/fake-fast'
console.log(`\n▸ dsh ${DSH_VERSION} — carrier: ${CARRIER} (expected single-turn model: ${EXPECTED_MODEL})`)

try {
  step(`scratch DSH_HOME: ${home}`)
  step(`deriving the "${PROFILE}" profile from the headless template`)
  // The CLI reports "a task is required" after building the profile; that is
  // expected here and the profile files are what we are after.
  await run(['--profile', PROFILE, '--from-default-profile', 'headless'], { allowFailure: true })

  step('installing this checkout as a bundle')
  const added = await run(['plugin', '--profile', PROFILE, 'add', REPO], { label: 'install this checkout into the scratch profile' })
  assert(added.code === 0, 'dsh plugin add succeeded')

  const PROMPT = 'design a migration plan for our billing system'

  step('running one turn on the fake adapter (no credentials)')
  const turn = await run(
    ['--profile', PROFILE, '--patch', join(HERE, 'overlay.yml'), PROMPT],
    { env: { SHIFT_ROUTER_E2E_PROBE_OUT: probeOut } },
  )
  const line = turn.output.split('\n').find((l) => l.includes('ROUTER-E2E:'))?.trim() ?? ''
  console.log(`  output: ${line || '(nothing)'}`)
  assert(line.includes(`ROUTER-E2E: turn ran on ${EXPECTED_MODEL}`),
    CARRIER === 'request'
      ? 'the Judge ran, the EV rule escalated, and the turn ran on the Smart tier model'
      : 'the synchronous pre-set chose the step model (the Judge reaches only the next step on this carrier)')
  // The fake model reports what the harness handed it, so this asserts the route
  // notice was really admitted to the step — not merely formatted (SPEC §13.1).
  assert(line.includes('notice=yes'),
    'the [shift-router] route notice reached the model request of the routed turn')

  step('running one turn with a PRE-alignment config (the upgrade path)')
  const legacy = await run(
    ['--profile', PROFILE, '--patch', join(HERE, 'legacy-config-overlay.yml'), PROMPT],
  )
  const legacyLine = legacy.output.split('\n').find((l) => l.includes('ROUTER-E2E:'))?.trim() ?? ''
  console.log(`  output: ${legacyLine || '(nothing)'}`)
  assert(legacyLine.includes(`ROUTER-E2E: turn ran on ${EXPECTED_MODEL}`),
    'a profile still carrying the legacy knobs routes identically (inert defaults + removed key ignored)')
  assert(!legacy.output.includes('expected'), 'the legacy document loads without a schema rejection')

  step('booting the DEFAULT orchestration config with the web-only selection service mounted')
  const orchestrated = await run(
    ['--profile', PROFILE, '--patch', join(HERE, 'orchestration-overlay.yml'), PROMPT],
  )
  const orchLine = orchestrated.output.split('\n').find((l) => l.includes('ROUTER-E2E:'))?.trim() ?? ''
  console.log(`  output: ${orchLine || '(nothing)'}`)
  // The whole point: this run used to die with
  //   cannot get property "subagentModelSelection" without inject
  // and take the plugin tree with it.
  assert(!orchestrated.output.includes('without inject'),
    'the plugin does not read an undeclared service (the boot abort is gone)')
  assert(!orchestrated.output.includes('failed to apply loader entry'),
    'every row in the composition — including the web-only settings row — applied')
  assert(orchLine.includes(`ROUTER-E2E: turn ran on ${EXPECTED_MODEL}`),
    'orchestration mode auto still routes the turn through the same carrier contract')
  // NOT asserted here: the router's `ctx.logger.warn` self-check text. Cordis's
  // logger only fills a 1000-entry memory ring, and no shipped DSH composition
  // registers an exporter, so plugin log lines never reach stdout in ANY
  // profile — asserting on them would assert on nothing. The self-check's
  // wiring (present-early, present-late, absent, allowlisted) is pinned in
  // tests/plugin-load.test.ts against a real Cordis context instead, and its
  // user-visible form is pinned by the `/router status` tests.

  step('packing the plugin and booting the PACKED artifact (install isolation)')
  // `npm pack` installs only `dependencies`, so this step is the real
  // install-time contract: if any runtime import were a devDependency, or a
  // shipped path were missing from `files`, the boot below would fail here
  // rather than in a user's DSH. Run from a temp cwd so the tarball never lands
  // in the repo.
  const packDir = mkdtempSync(join(tmpdir(), 'shift-router-pack-'))
  const packed = await new Promise((done) => {
    const child = spawn('npm', ['pack', REPO, '--silent'], { cwd: packDir, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { out += chunk })
    child.on('close', (code) => done({ code, out }))
  })
  const tarball = packed.out.split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.tgz')).pop() ?? ''
  assert(packed.code === 0 && tarball.length > 0, `npm pack produced a tarball (${tarball || 'none'})`)
  const tarballPath = join(packDir, tarball)

  // The card assertions below need the WEB composition, but
  // `--from-default-profile web` BOOTS that template: it opened a server on the
  // default port and never exited, so this one-shot step waited forever — run
  // 35823766557's six-hour stall, inside the packed-artifact step. `--dump-config`
  // materializes the very same `web` profile and exits without serving, so the
  // composition is preserved and the step cannot hang. The real boot is below, on
  // `--port 0` (OS-picked, so it never collides) with `--no-open`.
  await run(['--profile', PACK_PROFILE, '--from-default-profile', 'web', '--dump-config'], { allowFailure: true })
  const packedAdd = await run(['plugin', '--profile', PACK_PROFILE, 'add', tarballPath], { label: 'install the packed tarball into the packed profile' })
  assert(packedAdd.code === 0, 'the packed artifact installs as a bundle')
  // The payload must be read while the server is up: `runBounded` kills it on
  // settle, and these two assertions are about what the BROWSER would be given.
  let payload = ''
  const packedBoot = await runBounded(['--profile', PACK_PROFILE, '--port', '0', '--no-open'], {
    whileServing: async (output) => {
      payload = await readBootPayload(output)
    },
  })
  assert(!packedBoot.includes('plugin tree failed to load'),
    'the packed install does not abort the plugin tree')
  assert(!packedBoot.includes('without inject'),
    'the packed install does not read an undeclared service')
  assert(/dsh web: http:\/\/127\.0\.0\.1:\d+/.test(packedBoot),
    'the packed install reaches the serving state with the plugin loaded')
  assert(payload.includes('"id":"dsh-shift-router"'),
    'the packed install offers its browser half to the client module loader')
  // The card's two owners on 0.2.0-rc.2: the plugin manager declares the
  // Plugins-page configuration slots, and the settings domain provides the
  // `configForms` transport the card binds through.
  assert(payload.includes('@deepseek-ai/dsh-client-ui-plugin-manager/client.js'),
    'the deployment ships the package that declares the card slots')
  assert(payload.includes('@deepseek-ai/dsh-client-ui-settings/client.js'),
    'the deployment ships the package that provides the card transport')
  rmSync(packDir, { recursive: true, force: true })

  step('checking that the Host serves the shift-router settings namespace')
  // READ, not write. The settings document IS the profile patch, so a write
  // from inside the loading tree deadlocks the boot (ALIGNMENT §R15.9); the
  // write path is covered by the browser check, which saves on a serving Host.
  let probe = null
  try {
    probe = JSON.parse(readFileSync(probeOut, 'utf8'))
  } catch {
    // left null — reported below
  }
  console.log(`  probe: ${probe ? JSON.stringify(probe) : '(no result file)'}`)
  assert(probe?.served === true, `the Host serves the namespace (${probe?.detail ?? 'missing'})`)
  assert(probe?.ok === true, `the served values are the composed ones (${probe?.detail ?? 'missing'})`)
  // The card's dropdowns read exactly this catalog: if the deployment advertises
  // no models, the card has nothing to offer however well it is wired.
  assert(probe?.models?.includes('fake/fake-smart') && probe?.models?.includes('fake/fake-fast'),
    `the host catalog advertises the configured models (${probe?.models?.join(', ') || 'none'})`)
} finally {
  if (KEEP) {
    console.log(`\nkept the scratch home: ${home}`)
  } else {
    rmSync(home, { recursive: true, force: true })
  }
}

console.log(process.exitCode === 1 ? '\nE2E FAILED' : '\nE2E PASSED')
