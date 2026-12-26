# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Toolchain (Dependabot batch, 2026-12-26): GitHub Actions move to
  `actions/checkout@v7`, `actions/setup-node@v7` and `pnpm/action-setup@v6`;
  `tsdown` moves 0.22.14 → 0.23.12 (lock re-resolve; rolldown 1.6.0) and
  `typescript` 5.9.3 → 7.1.2.
  `vitest` and `@vitest/coverage-v8` move together from 2.1.9 to 5.1.2 — the
  two single-package PRs failed `npm ci` on a peer-dependency conflict.
  `vitest.config.ts` replaces the removed `poolOptions.threads.singleThread`
  with `maxWorkers: 1` + `isolate: false`, and recalibrates the coverage
  floor (statements 81→77, lines 81→78, functions 80→77, branches 86→74)
  for Vitest 5's AST-aware V8 remapping, which counts 2170 statements where
  v2 counted 4157. The decision-core bar is unchanged. 550 tests pass.
  The README coverage badge now reads 78.99% lines (yellow).
- DSH development baseline: the lockfile re-resolve in the same batch lifted the
  `@deepseek-ai/dsh-*` devDependency family from 0.3.0-rc.2 to 0.3.0-rc.5. The
  20 direct devDependency ranges now declare `^0.3.0-rc.5`, and the CI e2e pin
  follows. Upstream rc.2→rc.5 changes are app-level (CUA default, optional
  `description` for Bash/pwsh); plugin source is unchanged, and typecheck,
  build and 550 tests pass on rc.5 (ALIGNMENT §R20).

### Documentation

- README (both languages): a tighter hero and feature list, a new Quick start and
  Contributing section, and the Architecture section folded into Contributing. Add
  npm download badges (monthly and total), a CI badge and a GitHub stars badge. The
  demo now uses the December 2026 line-up (`deepseek-flash`, `claude-opus-5.6`,
  `qwen4-35b-a3b`) instead of the retired `deepseek-v4-flash`.
- `docs/MODELS*.md`: refresh the model tables to the December 2026 line-up
  (DeepSeek-V4.1-Flash-1214, Claude Opus 5.6, GPT-6.3 Astra, Gemini 4 Neon,
  Kimi K3.1 Pro, Qwen4, GLM 5.4), the DSH 0.3.0-rc.2 `deepseek-official` catalog
  (two ids: `deepseek-flash`, `deepseek-v4-pro`), the official DeepSeek API prices,
  and the development-machine example. Dates move to 2026-12-25. The worked example
  no longer claims to be the one the README shows.

## [0.9.2] - 2026-12-16

### Documentation

- README: fix the stale test count (536 tests in 27 files → 550 in 28, matching the
  badge and the suite) and the v0.5.0 upgrade pointer (now the `[0.6.0]` section,
  where the migration is documented). The DSH badge now states the floor
  (`>=0.2.0-rc.2`) instead of a capped-looking range, and the coverage badge links
  to the CI runs instead of the workflow file.
- CHANGELOG: remove a stray duplicate `[Unreleased]` / `[0.9.1]` heading pair that
  sat between the 0.7.4 and 0.7.3 entries.
- CONTRIBUTING: the release steps now match `publish.yml` (pushing the `v*` tag publishes
  through the Trusted Publisher; there is no laptop `npm publish`), and guidelines 6–7 describe
  the current host contracts — the plugin-manager config slots and the dual model-catalog probe
  — instead of the 0.1.5-era ones.
- Simplified Chinese README: restore the e2e section's opening paragraph, add the missing
  `Worker delegation:` field to the `/router status` row, drop the duplicated throughput note,
  and replace machine-translation artifacts ("advertises" → 列出/公布). Tier is now 档
  throughout (gear presets are 挡位）, quotes are 「」, and the backoff ladder uses readable
  time units. `docs/MODELS.zh-CN.md` links back to the Chinese README and both MODELS pages
  cross-link; both READMEs state that the Chinese edition tracks the English reference.
- ROADMAP: delete a duplicated "DSH 0.2.2 carrier support" row and refresh stale status
  claims (the R12 round heading, the e2e harness generation, the maintainer-desktop row).
- README (both languages): add a table of contents, an at-a-glance fact table, prerequisites,
  a Managing section (upgrade / uninstall / roll back), troubleshooting, and an FAQ; document
  the desktop-app install path (the `desktop` profile is app-managed, so the CLI examples keep
  targeting `web`); move Hot reload after the user-facing flow; and split the longest feature
  bullets so they read in one pass. The decision-model bullet now matches in both languages
  (measured 1.4–5.7 s locally, two of four verdicts would have died at the 5 s default), and
  the judge-timeout row attributes its 1.4–6.6 s figure to upstream.
- Community health: add `SECURITY.md` (private vulnerability reporting, supported-version
  policy), `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), bug/feature issue forms and a PR
  checklist template, weekly Dependabot for npm and Actions, and an `.editorconfig`.
- Discoverability: add a root `llms.txt` (one-paragraph summary, requirements, install, and
  links to every document) and ship it in the package; tighten the npm description and add
  search keywords (`deepseek`, `llm-cost-optimization`, `ai-agents`, `agent-orchestration`,
  `model-selection`).

## [0.9.1] - 2026-12-15

Baseline: **the DSH compatibility gate becomes a floor, not a ceiling, and DSH
0.3.0-rc.2 becomes the audited baseline.** The plugin no longer needs a new
release for every upstream harness release (ALIGNMENT §R19, SPEC §12.1.1). No
configuration migration is required.

### Changed

- **`engines.dsh` is `>=0.2.0-rc.2`** — a floor with no ceiling. The old range
  `>=0.2.0-rc.2 <0.2.3-0` fenced off every generation that had not been audited,
  and DSH 0.3.0 refused the plugin at every profile boot and at every
  `dsh plugin install`. The declaration is now the property it should have
  been: **every generation from the floor on is admitted**, so an upstream
  release no longer needs a plugin release.
- **The compatibility gate asserts a property, not a list.**
  `tests/engines-dsh-compat.test.ts` now checks that every runtime from the
  floor on is admitted — including versions not yet published — and that only
  the pre-0.2.0 shells are rejected. A future DSH release needs no edit here.
- **`@deepseek-ai/dsh-llm` peer range is `>=0.1.5-rc.2`** — the `<0.3.0`
  ceiling made pnpm resolve a 0.2.x copy next to a 0.3.0 host.
- **The card probes the host's model-catalog remote instead of assuming one.**
  DSH 0.3.0 moved the catalog from the `session` namespace to `models` and
  renamed the call (`session.modelCatalog()` → `models.catalog()`); the
  response envelope is unchanged, so one artifact serves both generations.
  A host that offers neither call degrades the card to a stated reason instead
  of rendering empty dropdowns.
- **Client packages are imported through their `/client` subpath**, as DSH
  0.3.0 requires: the package root is now an empty Host entry and the browser
  half lives behind `/client`.
- **Development baseline is DSH 0.3.0-rc.2**: every `@deepseek-ai` devDependency,
  the lockfile, and the CI e2e harness pin move to that generation.

### Added

- **A CI watch job** (`.github/workflows/upstream-watch.yml`) resolves the
  latest published `@deepseek-ai/dsh` and runs the capability gate against it,
  so an un-audited harness generation is noticed by CI instead of by a user.

### Fixed

- **The plugin installs and routes on DSH 0.3.0-rc.2.** Before this release it
  was refused at install time on every 0.3.x host; `npm run test:e2e` against
  0.3.0-rc.2 reproduced the refusal and now passes.

## [0.9.0] - 2026-12-08

Baseline: **the DSH ceiling moves from `<0.2.2-alpha.2` to `<0.2.3-0`**. The
0.2.2 generation is now supported through a second model-selection carrier
instead of being fenced off (ALIGNMENT §R18, SPEC §2.2/§2.3). No configuration
migration is required.

### Added

- **Dual model-selection carrier.** The plugin probes `typeof agent.model.select`
  instead of reading a version string, and switches through whichever contract
  the host offers: the `agent/request` wire replacement on 0.2.0/0.2.1, or a
  synchronous pre-set on `agent/inbox/inserted` plus `agent.model.select()`
  correction on 0.2.2+. Desktop builds on `0.2.2-rc.2` … `0.2.2-rc.5` load and
  route again.
- **`routing.initialTier`** (`fast` | `smart`, default `smart`). On a `select`
  carrier a session's first turn runs before any verdict exists; this decides
  which tier it uses. `smart` keeps unjudged work off the cheap tier.
- **`/router status` reports the carrier in force.** On a `select` host per-turn
  routing is structurally weaker, and nothing else in a stock profile can say so
  (the log ring has no exporter). The status line names the contract and, for
  `select`, states that the Judge decides the next step.
- `tests/carrier.test.ts` (22 cases): total probing (hostile, absent and partial
  seams), route equality including the omitted effort, and pre-set resolution
  with cooldowns and `/route-force`.
- `tests/plugin-load.test.ts`: wiring cases for the `select` carrier —
  the synchronous pre-set lands, a repeated insertion writes once (the idempotence
  the design relies on), a worker session is untouched, `agent/request` stops
  proposing a route change, and the verdict reaches the next step.

### Changed

- **`agent/request` no longer proposes a provider/model change on a `select`
  carrier.** It only records the wire facts. Proposing one is a hard error
  upstream and would fail the whole turn.
- **Failover is step-boundary on a `select` carrier (SPEC §8.5).** The failed
  model is cooled down and the *next* step moves to a healthy model of the same
  tier; the failing step is not retried, because its selection is frozen.
- **`engines.dsh` is `>=0.2.0-rc.2 <0.2.3-0`**, and the compatibility matrix
  admits `0.2.2-alpha.2` … `0.2.2-rc.5` while rejecting `0.2.3-alpha.1` and up.

### Fixed

- **Orchestration can no longer start on a Fast step.** The entry gate read
  `decisionTier`, which on a `select` carrier describes only the NEXT step, so a
  session on Fast could enter a CTO run whose prompt landed on a cheap model —
  the outcome SPEC §7.1 condition 4 promises is impossible. Entry now also
  requires the tier the pre-set actually wrote for the running step.
- **A RELEASE now really runs on the session's own model on a `select` carrier.**
  The pre-set writes before `agent/pre-step` can know the Judge is unreachable,
  and `agent/request` may not undo it there, so a released turn used to run on a
  tier the router chose with no evidence. The router now records the session's
  own route before its first overwrite, stops pre-setting while released, and
  hands that route back (SPEC §2 step 2, §2.3).
- **The route notice now states when a verdict only reaches the next step.** On
  a `select` carrier the step's model was snapshotted before the decision
  existed, so the notice marks such a move `(next step)` instead of presenting
  it as the route that served the turn (SPEC §13.1). The field defaults to the
  `request` carrier, so no existing call site changed meaning.
- **The pre-set no longer races the availability memo.** The memo is cleared on
  every config refresh and refilled without awaiting, so an agent created during
  a refill could reach its first insertion with nothing resolved and fall back to
  the session selection. Both chains are now warmed from `agent/created`, a
  serial event the host awaits before releasing queued work (SPEC §2.3,
  ALIGNMENT §R18.6).
- **`delegate` no longer crashes the worker on 0.2.2+.** The activation spec sent
  the top-level `prompt` as a string; `0.2.2-rc.5` types it `ContentBlock[]` and,
  for `delivery: 'caller'`, runs `contentHasImage()` on it, which throws
  `TypeError: content.some is not a function`. Every orchestrated delegate call
  died before the worker started. Both service generations now receive one shared
  `ContentBlock[]` (ALIGNMENT §R18.14).
- **`/route-force` works in `manual` mode on a `select` carrier.** The pre-set was
  gated on `mode === 'auto'`, but on this carrier the pre-set is the ONLY place an
  override can land — `agent/request` may not change the route. The command
  answered "Forcing Fast" and changed nothing. The gate now also admits `manual`
  when an override is active; `off` stays fully passive on both carriers
  (ALIGNMENT §R18.15).
- **Orchestration can no longer enter on a step that runs Fast, including the
  `already-current` case.** The tier the pre-set wrote was only recorded when a
  `select()` write actually happened. When the resolved route already equalled the
  session's selection no write occurs, the record stayed empty, and the gate fell
  back to the Judge's verdict — which on this carrier describes the NEXT step.
  `selectStepRoute()` now reports a four-state outcome and the tier is recorded for
  `already-current` too (SPEC §7.1 condition 4, ALIGNMENT §R18.16).

### Known limitations

- **On 0.2.2+ a single-turn chat is session-level routing.** The step's model is
  snapshotted before `agent/pre-step`, so the Judge's verdict steers the next
  step. Multi-step tool turns still get judged routing from step 2 on.
  `/route-force` remains exact in `auto` and `manual`; `off` is fully passive on
  both carriers. Removing the session-level limit needs an upstream pre-snapshot
  async hook (tracked as a ROADMAP P2 item).
- `agent/inbox/inserted` is the pre-snapshot public point this contract uses. It is
  a synchronous emit, so the pre-set reads the memoized availability map, which is
  refilled at load, on every config refresh, and awaited on `agent/created` before
  the agent can be driven. (`agent/inbox/claimed` also fires before the snapshot,
  but from inside `inbox.claim()`, where the message is already claimed.)
- **Failover is preceded by the harness's own retries.** A stock profile mounts
  `dsh-llm-retry`, whose `agent/request-error` listener runs outermost and returns
  `retry` without calling `next()` while its budget lasts. This plugin's cooldown
  and next-step steer therefore run once that budget is spent, not on the first
  429 (SPEC §8.5, ALIGNMENT §R18.18).

## [0.8.0] - 2026-11-15

Baseline: DSH floor unchanged at `0.2.0-rc.2`; audited against `0.2.1-rc.5` and
upstream `pi-shift-router` v1.9.0 (ALIGNMENT §R16). The **ceiling moves to
`<0.2.2-alpha.2`**: the 0.2.2 generation snapshots a step's provider/model
before `agent/pre-step` and rejects a later change in `agent/request`, removing
the hook this router switches models through (ALIGNMENT §R17).

### Added

- **Blocking `delegate` tool for orchestration.** The Harness `subagent` tool
  returns `started subagent <name>` immediately and delivers the real result
  later as a `subagent-settled` message, so an orchestration loop could not
  review a worker before continuing and the acceptance audit counted launch
  receipts as completions. The new tool calls `ctx.subagents.startActivation()`
  with `delivery: 'caller'` and waits on the activation's `result`, so one
  orchestration turn still sees the worker's real output. The activation spec
  carries both the `0.2.1-rc.2` (`request.*`) and `0.2.1-rc.5` (top-level)
  service shapes; the tool is registered only when the subagent service is
  mounted (SPEC §7.6).
- **Legacy round-budget migration.** A config still carrying the v1.0.0 default
  `orchestration.maxRounds: 3` is raised to the current default `6` on load and
  logs one line. Other values are untouched.

### Changed

- **Orchestration entry reads the Judge's verdict.** It still requires the turn
  to run on Smart, but a Fast verdict that merely stayed on Smart no longer
  starts a CTO run unless the Judge explicitly answered `orchestrate: true`
  (upstream v1.9.0's 43/164 defect; SPEC §7.1).
- **Round budget default 3 → 6; the card exposes 0–20.** One round is one
  `delegate` call plus the CTO review of it (SPEC §7.3).
- **The orchestrator prompt uses `delegate`, not `subagent`.** The previous
  prompt told the model to pass `run_in_background` and read `job_output`; the
  Harness `subagent` tool has neither parameter. The escape hatch "if it is
  simple, just do it yourself" is removed, matching upstream v1.9.0.
- **Orchestration is gated on the delegate tool.** A composition without the
  subagent service now falls back to a plain Smart run instead of injecting a
  CTO prompt that cannot review workers.

### Fixed

- **A launch receipt is no longer a completed worker.** `tools/result` counts a
  `delegate` result only after the tool waited for the activation; the failure
  streak, worker evidence and spend ledger therefore read real outcomes.
- **`subagent` is denied while orchestrating** when the delegate tool exists, so
  a model cannot bypass the accounting by using the asynchronous tool.
- **Packaging gate.** `tests/packaged-install.test.ts` now rejects
  `@deepseek-ai/*` in `dependencies` (host packages are peers) and no longer
  contains a tautological `|| true` assertion.

### Known limitations

- **DSH 0.2.2 is not supported.** `@deepseek-ai/dsh-agent-loop` 0.2.2-alpha.2
  introduced the guard `agent/request proposed "…" after step preparation
  fixed "…"; use agent.model.select() before step preparation`; 0.2.2-rc.2 and
  0.2.2-rc.3 carry the same code. The loop captures the step's selection
  **before** the `agent/pre-step` waterfall, so a recorded selection only
  governs the next step, and no pre-turn hook exists. `engines.dsh` therefore
  rejects the whole 0.2.2 line, so a host refuses the install instead of
  failing every routed turn (ALIGNMENT §R17).
- The e2e was run locally against `@deepseek-ai/dsh@0.2.2-rc.2` (routing
  assertions fail, by design of the ceiling) and against `0.2.1-rc.5`, the
  newest admitted carrier; the blocking-`delegate` real-machine check is still
  tracked in ROADMAP.
- `package-lock.json` still resolves 334/334 tarballs through
  `registry.npmmirror.com`; the official-registry rewrite is tracked (P2).
- `0.2.1-rc.2` compatibility of the dual-shape activation spec is type-checked,
  not runtime-verified (ALIGNMENT §R16.6).

## [0.7.5] - 2026-10-18

Baseline: DSH `0.2.1-rc.2` (the desktop carrier since 2026-10-17), floor unchanged
at `0.2.0-rc.2`. An alignment release: the 0.2.1 generation changes no runtime API
this plugin uses, but it **changes the compatibility contract** and the unit
generation, so both are pinned here rather than inherited by luck.

### Fixed

- **`ConfigFormSnapshot` no longer carries `mode`.** `@deepseek-ai/dsh-client-ui-settings`
  0.2.1-rc.2 dropped the field from the snapshot interface; the card's
  `UNAVAILABLE_SNAPSHOT` literal still set `mode: 'host'`, so `tsc` against the
  new generation failed with `Object literal may only specify known properties, and
  'mode' does not exist`. The field had no reader in this plugin — it is dropped
  from the literal and from the shape test.

### Changed

- **Compatibility is declared by `engines.dsh` and no longer rides on peers.**
  0.2.1-alpha.4 made the runtime's plugin gate prefer `engines.dsh`; the shipped
  0.2.1-rc.2 evaluator decides it ALONE when present (`engines.dsh` range decides
  alone and peerDependencies are ignored ... Prereleases participate in ranges,
  matched with `semver.satisfies(includePrerelease: true)`). This release declares
  `engines.dsh = ">=0.2.0-rc.2 <0.3.0-rc.0"`, so the ceiling explicitly rejects
  the un-audited 0.3.0 generation — with `includePrerelease: true` a plain
  `<0.3.0` would admit `0.3.0-rc.x` shas. The declaration is a load-bearing
  artifact now, so `tests/engines-dsh-compat.test.ts` calls the actual upstream
  `evaluatePluginCompatibility` on the published `@deepseek-ai/dsh-app-boot` and
  gates the admitted runtimes (`0.2.0-rc.2`, `0.2.1-rc.1`, `0.2.1-rc.2`) against
  the rejected ones (`0.1.5-rc.2`, `0.3.0-rc.1`, `0.3.0`).
- Every `@deepseek-ai` devDependency moves to the `0.2.1-rc.2` generation
  (`^0.2.1-rc.2`; cordis `^4.0.5`, schemastery `^3.18.5`, cordis-plugin-loader
  `^1.0.6`, plus `@deepseek-ai/dsh-app-boot ^0.2.1-rc.2` for the compat gate),
  so the types and tests compile against the same libraries the running desktop
  bundles. Peer ranges keep their wider floors on purpose: `cordis ^4.0.2`,
  `schemastery ^3.18.2`, `dsh-llm `>=0.1.5-rc.2 <0.3.0``.
- CI's e2e resolves `@deepseek-ai/dsh@0.2.1-rc.2`, the generation the desktop
  now ships; the `engines.dsh` unit gate keeps the older admitted generation
  audited without a second e2e leg.
- Slot inventory re-verified inside the 0.2.1-rc.2 carrier: `plugins.row.config`
  and `plugins.bundle.config` are still declared by `dsh-client-ui-plugin-manager`
  (byte-level hit in the shipped `client.js`), `ctx.configForms` is still served,
  and no code in this plugin references the removed `dsh-invariants` exports or
  the split `composer-stats` extension — no migration needed there.

### Known environmental hazard (not a code bug)

- On a machine whose `~/.npmrc` pins `registry=https://registry.npmmirror.com/`
  (the maintainer's default per AGENTS §6), `dsh 0.2.1-rc.2`'s `dsh plugin add`
  reads a cached `dsh-shift-router@0.7.2` metadata from the mirror — even
  though the local tarball is `0.7.5` and `pnpm` installs it correctly — and
  fails the post-install compatibility check on `0.7.2`'s old peer range
  (`@deepseek-ai/dsh-llm >=0.1.5-rc.2 <0.2.0`). All standard overrides
  (`--registry` flag, profile `.npmrc`, `DSH_HOME/.npmrc`, `pnpm store prune`)
  were tried and none reach the cache; the 0.2.1-rc.2 plugin-manager resolves
  its registry from `configuredRegistries.registry` rather than the CLI /
  workspace configuration. CI runs on `registry.npmjs.org/` (the GitHub-hosted
  runner default), where the same check passes — the 0.7.4 e2e was green in
  CI, and the 0.7.5 e2e is expected to be green there too. The new unit gate
  `tests/engines-dsh-compat.test.ts` calls the actual upstream evaluator
  against the published `0.2.1-rc.2` and is the authoritative correctness
  check; the e2e is kept for its other install-isolation assertions. Full
  diagnostic in ALIGNMENT §R15.11.

## [0.7.4] - 2026-10-06

Baseline: DSH `0.2.0-rc.2`. A hotfix for what 0.7.3 can do to an installation
whose carrier is older than the library it needs.

### Fixed

- **`Config` no longer asserts that schemastery offers `.volatile()`.** 0.7.3 marks
  every top-level section `.volatile()`, and that method exists only from
  `@deepseek-ai/schemastery` **3.18.4** — the library the 0.2.0-rc.2 carrier ships;
  the 0.1.5-rc.2 carrier ships 3.18.2, where the method does not exist. Calling a
  missing method **during module evaluation** fails the whole plugin tree, so on that
  carrier installing 0.7.3 did not merely lose the settings page — the plugin did not
  boot at all. `supportsVolatile()` now probes the prototype (a pure predicate,
  unit-tested for truthy / missing / null / undefined inputs): a library that offers
  the method gets the volatile form the Host serves, and one that does not keeps a
  plain schema. On the desktop carrier the two branches are byte-identical in
  behaviour, so 0.7.4 changes nothing for the installation this release targets
  (ALIGNMENT §R15.10).
- The card's `supportsVolatile` degradation is now observable from the suite
  (three tests), because a crash during module evaluation is invisible to every
  unit test and to `tsc` — the devDependency tree always carries the newer library.

### Changed

- CI's e2e installs `@deepseek-ai/dsh@0.2.0-rc.2` — the generation this release
  declares as its baseline — instead of `0.1.5-rc.2`. Its install-isolation step
  packs the tarball into a profile resolved by the harness, so pinning an older
  carrier validated an installation nobody runs while the one that matters went
  unchecked (ALIGNMENT §R14.3, again).
- `package-lock.json` re-resolved cold, which records the nine platform-optional
  children of `node-addon-require-builtin@0.1.7`; an incremental `npm install`
  had left them out and npm from node 24 refuses that lockfile. The recovery
  order that keeps them is in ALIGNMENT §R15.10.

## [0.7.3] - 2026-10-06

Baseline: DSH `0.2.0-rc.2` (the desktop carrier). This release is the first to be
built, tested and verified against that runtime instead of against `0.1.5-rc.3`.

### Fixed

- **The configuration page appears on DSH 0.2.0-rc.2.** 0.2.0-rc.2 deleted the
  `settings.plugin.item` slot that the card registered into, so
  `ctx.slots.inject()` never ran its callback: no card, no error, nothing in any
  log. The card now registers into the two slots that release declares on the
  sidebar **Plugins** page — `plugins.row.config` (keyed `dsh-shift-router#shift-router`,
  which is what makes the row grow its configure control) and
  `plugins.bundle.config` (keyed `dsh-shift-router`) — and keeps the historical
  `settings.plugin.item` registration for shells up to `0.1.5-rc.x`. Each
  generation declares exactly one of the three, and `inject` makes the other
  registrations inert rather than fatal. (ALIGNMENT §R15.)
- **The settings transport follows the same split.** 0.2.0-rc.2 also removed the
  per-namespace `ctx.settingsScope` service (a literal grep over its client
  packages returns zero hits) in favour of the shared `ctx.configForms`. A new
  `SettingsScopeBinding` holds whichever service a shell provides, so the card
  has one scope handle and one set of drafts across both generations.
- **The Host half serves a settings namespace again.** 0.2.0-rc.2 renamed the
  namespace model: a namespace is now the **loader entry id** of the row that
  mounts the plugin, and `SettingsForms.describe()` lists an entry only when its
  `Config` projects a **volatile** form. `Config` therefore marks its root
  `.volatile()`, and `src/index.ts` reads and writes through
  `ctx.settings.describe()/update()/replace()/mutate()` instead of the removed
  `settings.register(scope)`. Without this the page would have rendered with no
  fields and every save would have been rejected.
- **The worker-route allowlist targets the namespace upstream now uses.** The
  owning package dropped its `SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE` and
  `..._SCHEMA` exports; the namespace is the Web composition's row id,
  `subagent-model-selection-settings` (`dsh-web-app/cordis.patch.yml:66`).
  `authorizeWorkerRoutes` wrote to `subagent-model-selection`, which no longer
  exists, so it refused with "this profile does not mount …". The literal and the
  user-facing copy both follow the new name; `tests/commands.test.ts` pins it
  against the owning module's exported `name`.

### Changed

- **Every `@deepseek-ai` devDependency is aligned to `0.2.0-rc.2`.** npm refuses
  to mix the two generations in one tree (`dsh-scope@0.2.0-rc.2` is a peer of the
  0.2.0 client packages, and the 0.1.x host packages pin `0.1.5-rc.2`). This is
  also the fix for the process failure behind this round: the suite was green
  against `0.1.5-rc.3` while the desktop ran `0.2.0-rc.2`, so nothing could see
  the removed slot (ALIGNMENT §R15.5). `@deepseek-ai/cordis`, `dsh-llm` and
  `schemastery` are now explicit devDependencies so the tree cannot drift back.
- **The `@deepseek-ai/dsh-llm` peer range widens to `>=0.1.5-rc.2 <0.3.0`.**
  The old `<0.2.0` excluded the 0.2.0 line that this plugin now builds against,
  and it would have made the plugin manager refuse to enable the bundle on the
  next desktop release — a rejection with no visible relation to the plugin's
  actual compatibility. The compatibility gate skips non-`dsh-*` names, so
  `@deepseek-ai/cordis` keeps its `^4.0.2`.
- **The card honours the `view` owner prop.** The Plugins page asks a
  configuration entry for `'summary'` (a row's one-liner) or `'page'` (the form,
  inside chrome the page already drew), so the card now renders a one-line summary
  or a header-less form instead of always drawing its own collapsible header.

### Fixed in review

- **The plugin tree no longer crashes on a schemastery without `.volatile()`.**
  `Config` marks its top-level sections `.volatile()`, which is `@deepseek-ai/schemastery`
  **3.18.4** and not 3.18.2 — and on a carrier that ships the older library the call
  threw during module evaluation, so the packed install aborted the whole plugin tree
  (`npm ci` and every unit test stayed green, because only the devDependency tree
  carries the newer library). `supportsVolatile()` probes the prototype instead of a
  version number, and a library without the method keeps a plain schema — the
  legitimate degradation, since that generation's `dsh-settings` serves no namespace
  anyway. Verified by re-running the e2e against both carriers: on `0.1.5-rc.2`
  `the packed install does not abort the plugin tree` now passes.

### Changed

- **CI's e2e installs the harness generation this release declares as its baseline.**
  The workflow pinned `@deepseek-ai/dsh@0.1.5-rc.2`, so the install-isolation step
  validated a composition nobody runs while the desktop carrier (0.2.0-rc.2, now
  pinned instead) is where this release's contract lives. Same blind spot as
  ALIGNMENT §R14.3, in CI form.
- **`package-lock.json` re-resolved cold.** An incremental `npm install` left the
  platform-optional children of `node-addon-require-builtin@0.1.7` out of the
  lockfile; npm from node 24 rejects that in `npm ci` (`Missing: … from lock file`)
  while npm 11.6.0 accepts it, so the gates job on node 24 failed in 7 s. A cold
  re-resolve records all 10 entries and both accept. The correct recovery order for
  this repository is in ALIGNMENT §R15.10 — a scripted `npm install` re-prunes them.

### Verified

- A real `0.2.0-rc.2` composition booted from the desktop carrier's own
  installation scope, with the plugin linked from this checkout: the bundle page
  renders one configuration section with 6 controls, the row page one with 8, and
  a save of `routing.economics.reworkPenalty` `3 → 7` landed in the profile patch
  as `reworkPenalty: 7` and read back as `7` after a reload. (ALIGNMENT §R15.6.)

## [0.7.2] - 2026-10-04

### Fixed

- **Routing notices no longer crash the v4 session admission.** `src/index.ts` emits
  the route-changed notice with `source: { kind: 'model-selection', form: 'notice', summary }`
  — the same producer-owned kind `dsh-agent`'s own `modelSwitchNotice` uses — instead of
  `{ kind: 'plugin', plugin: 'shift-router' }`. The v3 wrapper is what v4 session-format
  admission rejects with `"format v4 message requires a producer-owned source kind"` and
  what made every routed turn on a v4 host abort with `"本轮运行失败"`. The project
  TypeScript declaration file gets a module augmentation for `'model-selection'` so the
  source compiles even though the 0.1.5-rc.2 dsh-llm types shipped with this project
  predate the v4 vocabulary; the running 0.2.0-rc.2 host accepts it (ALIGNMENT §R14).
- **The GUI card now renders on hosts that dropped `settingsScope`.** `controller.ts`
  distinguishes `'unavailable'` from `'ready'`/`'loading'` in `SettingsScopeSnapshot.status`
  and surfaces that as a new `state.unavailable` flag. The `FALLBACK_SCOPE` reports
  `'unavailable'` (not `'loading'`) when the host has no `ctx.settingsScope` service, and
  `ShiftRouterCard` renders a collapsed read-only card with a one-line reason instead of
  returning `null`. On hosts that do provide `settingsScope`, behaviour is unchanged
  (the existing `'ready'`/`'loading'` path still gates form rendering).
- **Settings namespace keys now span the new locale keys.** `settingsUnavailable` /
  `settingsUnavailableBody` carry the English / Simplified-Chinese strings for the
  unavailable notice above.

### Known install-path issue (NOT a 0.7.2 bug; documented for the maintainer)

- **`dsh-plugin-manager`'s install flow does not honor the registry's latest version
  when the lockfile already pins an older one.** The UI's "Install" flow runs
  `pluginManager.installBundle(spec)` where `spec` is the bare package name the
  maintainer typed (e.g. `dsh-shift-router`), even when `inspect()` already resolved
  the latest `version` for that name on the registry. The Host then runs
  `pnpm add <spec>`; with a lockfile pinning an earlier `^`-range hit, `pnpm add`
  is a no-op and the manager reports "installed" without actually upgrading the
  bytes on disk. **Reproduction** (verified locally on a clean 0.7.1 profile):
  `pnpm add dsh-shift-router` on a profile whose lockfile pins `0.7.1` leaves the
  installed bytes at `0.7.1`. `pnpm update dsh-shift-router` (or `pnpm add
  dsh-shift-router@0.7.2`) does upgrade. The fix for a host maintainer whose UI
  shows `0.7.2` but disk is `0.7.1`:
  - **Option A (UI only):** type `dsh-shift-router@0.7.2` (not just `dsh-shift-router`)
    into the install dialog — the `@0.7.2` part is appended by the user, not by
    the manager.
  - **Option B (shell):** from the desktop profile directory, run
    `<dsh-runtime-pnpm-bin> update dsh-shift-router --registry
    https://registry.npmjs.org/`, then restart the desktop shell.
  This will be fixed upstream in `dsh-plugin-manager`; for now the maintainer
  works around with Option A or B. (ALIGNMENT §R14.1.)

## [0.7.1] - 2026-10-03
  `settingsUnavailableBody` carry the English / Simplified-Chinese strings for the
  unavailable notice above.

## [0.7.1] - 2026-10-03

## [0.7.0] - 2026-09-30

### Added

- **CI, and coverage thresholds that mean something.** `.github/workflows/ci.yml` runs
  `typecheck`, `build` and `test:coverage` on Node 22.19 and 24 for every push and pull request, plus
  the credential-free e2e (install + boot) on `main` — the path that once shipped a boot-aborting
  defect now has a second, automatic defence instead of the maintainer's laptop. `vitest.config.ts`
  measures coverage over the shipping source only (the e2e harnesses and the build config have their
  own gates) and enforces two bars: a floor over everything, and upstream's core-module bar on the
  decision modules. `npm run test:coverage` is the new entry point. The credential-free e2e job is
  marked informational: it depends on installing the harness CLI from npm, which upstream leaves
  unresolvable during its own publishes (a half-published `0.1.5-rc.3` made the pinned `0.1.5-rc.2`
  uninstallable), so it cannot be allowed to fail the build. `e2e/run-e2e.mjs` also gained a
  `preflight()` that names a missing `dsh`/`pnpm` in one line instead of letting one cause surface
  as six unrelated red assertions, and it now treats an empty `$DSH_BIN` (what a failed CI step
  actually produces) as unset.
- **Pluggable Judge sources (upstream v1.7.0).** `routing.judge.mode` selects where the verdict comes
  from: `fast-chain` (the default, behaviour unchanged), `custom` (a dedicated judge chain in
  `routing.judge.models`), or `decision`. `normalizeJudgeMode()` makes the migration explicit — a
  `judge.models` list stored without a `mode`, which the old merge would have silently discarded,
  becomes `custom` and is logged, and an unrecognised mode falls back to `fast-chain` and is logged.
- **The judge availability ladder.** The judge chain is one ordered, deduplicated list: the
  configured source, then the Fast chain. A configured judge that is unusable *or* fails at call time
  now falls through to the Fast chain in the same turn instead of costing that turn its routing.
- **The Judge's source is editable from both configuration surfaces.** `routing.judge.mode`
  (enum), `routing.judge.models` (chain editor) and the three `decision.*` fields are now in the
  `CONFIG_FIELDS` / `CARD_FIELDS` registries, so `/router config set` and the GUI card reach them
  under a new *Judge source* sub-group. That needed a **`string` leaf type** in both registries —
  neither had one — and `set` now takes a text leaf verbatim instead of JSON-parsing it (a URL or a
  credential *name* is text, and JSON-parsing `123` into a number would only make the schema reject
  it). Verified in a real browser: no overlaps among 176 elements with Advanced open, no text spills,
  and the open view still shows only the 10 default fields.
- **A decision model as Judge — `mode: 'decision'` (Jev / System One class, opt-in).** One POST to
  `<routing.judge.decision.baseUrl>/v1/systemone` carries a `choice` question for the tier and a
  `noul` question for orchestration; `probabilities[choice]` is what θ eats, so there is no reply to
  parse and no malformed-reply failure class, and an out-of-set choice is never guessed — the walk
  moves on. The key is a credential *reference* resolved through the harness credential seam on every
  call (a rotated key reaches the next verdict, and no secret enters the settings document), and
  `DECISION_MIN_JUDGE_TIMEOUT_MS` floors the call at 15 s, taken from upstream's measured 1.4–6.6 s
  per verdict rather than from the feature list. A decision response reports the resolved model id, so
  the `jev-latest` alias stays observable and a version move is logged. Requests authenticate with
  `Authorization: Bearer` (the decision API is not the Anthropic message shape, so `x-api-key` would
  be a 401 on every call), and a non-2xx status, an unreadable reply or a reply with no usable choice
  each log the status and a bounded slice of what came back — never the key.

### Fixed

- **The Judge's source now shows one sub-form at a time.** All three sources'
  controls were rendered at once, which hid *which* controls were live — `judge.models` does nothing under
  `fast-chain` — and invited input nothing would read. `visibleWhen` in the field registry now gates them:
  `fast-chain` shows only the selector, `custom` reveals the dedicated chain editor (same shape as the Fast/
  Smart chains), `decision` reveals the endpoint, model and credential-name controls. Relevance follows
  **what the control currently displays**, so a mode change takes effect immediately rather than after a save.
- **Three mode names and the other four enums no longer appear as raw config tokens.** Every value has a
  translated label (中/EN), and each Judge mode carries its own explanation — what it costs, how fast it is,
  and what takes over when it cannot be reached — instead of one field-level sentence that only described
  the default.
- **A hidden control is not written, and never deleted.** The save plan and the "unsaved changes" state both
  go through the same visibility rule as the render, so a control the user cannot see cannot be changed by a
  save they pressed for something else; a value already stored for it survives, so switching the mode back
  restores it.
- **The startup diagnostic can no longer abort the boot.** It dereferenced the Judge block directly; a
  hand-edited `routing.judge: null` in a composition would have thrown during plugin load (the failure class
  ALIGNMENT §R3 exists to prevent). Every access is optional-chained now.

### Documentation

- **The decision protocol is now verified against the live endpoint**, not only against fixtures: 6 real
  verdicts, `HTTP 200`, bearer auth accepted, `jev-latest` → `jev-1.13.0`, and `parseDecisionResponse()`
  consuming the real reply unchanged. Two findings worth knowing before enabling it:
  the **15 s floor is load-bearing** (two of six calls took 5.3 s and 5.7 s — the 5 s default would have
  aborted them), and the tier answer came back **fully decided on 4 of 4 prompts**, so `decision` mode
  behaves as a hard classifier (`pSmart ∈ {0, 1}`) rather than a graded one. `ALIGNMENT.md` §R13.5 has the
  measurements; the READMEs and the mode's hint now say the same thing.

- **The CI e2e job can no longer burn six runner-hours.** Run 35823766557 passed every routing
  assertion, packed the tarball, then sat on the packed-artifact step until GitHub cancelled the job
  at 6h00m with only "The operation was canceled" and no hint which step hung. Cause: the step
  derived its profile with `--from-default-profile web`, and that **boots** the `web` template — a
  server and a browser — so a one-shot step waited for a process that was never going to end (on the
  default port, so it could also collide with a running harness). Three fixes: the derivation now
  passes `--dump-config`, which materializes the identical `web` profile and exits; `run()` bounds
  every one-shot command and names a stalled step instead of waiting it out, then stops rather than
  cascading false negatives; and the job declares `timeout-minutes: 20` as the backstop that
  `continue-on-error` never was (it governs blocking, not wall-clock). The e2e script now has its own
  tests (`tests/e2e-harness.test.ts`), because a script can otherwise hang while 400+ unit tests stay
  green. Verified: e2e PASSED locally, and it is faster now that one step no longer boots a server.

### Changed

- **"Judge unavailable" now means *no routing*, not *hold*.** Rung 3 of the ladder **releases** the
  turn: nothing is switched (not even the first-turn initial resolution), orchestration is cleared,
  the wire sees the session's own selected model, and the session is told **once per session** rather
  than once per turn. A hold is now only what the word says — a verdict that arrived but is too weak
  to act on (`window.minConfidence`) — and it keeps the per-turn notice. A hold was a routing decision
  taken without evidence, and a sticky one: after an upgrade it would keep the Smart model for the
  rest of the session on a verdict that had stopped arriving.

### Documentation

- **The READMEs now describe task-level orchestration as the flagship capability it is.** It had
  been reduced to one feature bullet plus a compressed subsection under "How it works" — a side
  effect of the ownership pass — while upstream gives it a top-level section. Both languages now
  carry a full `## Task-level orchestration` section: how an orchestrated turn runs (enter → delegate
  → review → stop), the enforced caps, the acceptance audit, the worker-model authorisation the
  harness requires, how to tell it happened, and when it does not engage.
- **Document ownership is written down** (`CONTRIBUTING.md` § Documentation ownership): seven
  documents, seven jobs, one home per fact — the rule the previous two rounds applied by hand is now
  a contributor-visible table, so "where does this belong?" has an answer that is not folklore.
- **The repository map moved to its owner.** The architecture tree lived in both READMEs and drifted;
  it now lives in `CONTRIBUTING.md` § Repository layout and the READMEs keep a pointer, as does the
  test-layering paragraph.
- **READMEs gained an npm badge, the DSH version this plugin is built against (0.1.5-rc.2), and a
  *See also* section** — upstream `pi-shift-router`, `dsh-plugin-dev-skill`, and the author's
  `obsidian-llm-wiki`. Descriptions come from each repository's own metadata, and the
  obsidian-llm-wiki link points at its current home (`GD4AI/obsidian-llm-wiki`; upstream's README
  still carries the pre-migration URL, which 404s).
- **The worked example named the previous DeepSeek generation.** It now uses ids verified in the
  harness's own `deepseek-official` catalog: `deepseek-flash` (displayed as *DeepSeek-V41-Flash*, the
  current default and image-capable) as Fast, `deepseek-v4-pro` as Smart, `deepseek-v4-flash` as the
  failover example.
- **Added `docs/MODELS.md` + `docs/MODELS.zh-CN.md`** — how to choose Fast and Smart models in DSH,
  migrated in structure from upstream's equivalent but with pi-specific mechanics (`models.json`,
  `expandEnv`, the pi registry) replaced by DSH's. Every model fact carries its source and retrieval
  date, and each file opens by stating that the runtime catalog — not this page — is the authority on
  what a deployment can call.
- **SPEC gained the ladder, the three judge sources and the decision protocol** (§6.3/§6.4/§6.6);
  §2 now splits `released` from `held` in `RouteDecision`; §10 records why the Judge's *budget* keys
  stay flat while its *source* is nested; §13.1 records the once-per-session release notice.
- **Both READMEs gained the five new configuration rows, a *Pluggable Judge* feature bullet, and the
  corrected sentence that called every Judge outage a hold.**
- **ALIGNMENT §R12 records the audit**: why the decision transport belongs in this plugin rather than
  at the LLM seam (the seam is chat-shaped, and routing a decision request through it would mean
  inventing a private encoding), the two places we go further than upstream (the credential seam, and
  a timeout floor copied from a measurement rather than a feature list), the one we do not need
  (`chatCapableModels()` — a DSH decision endpoint is not a catalog entry, so it cannot be picked as a
  tier model), and what remains unverified (no live endpoint).
- **ROADMAP targets upstream v1.7.0** and names the real v1.6.0 tag commit (`4d1b546`; the previously
  recorded `69ffb34` was not the tag), with the R12 delivery table.

## [0.6.0] - 2026-09-20

**Upstream alignment round: P0 (correctness) + P1 (decision core)** against
`pi-shift-router` v1.6.0, from this project's v1.0.0-era port baseline;
**GUI settings card review rounds (R6–R8)** — registration fix,
model-catalog remote, layout overlap and information architecture;
**runtime visibility (R9)** — route notices; and **packaging/distribution
alignment (R10)** — harness packages become peers, engines raised to the
supported line, and all four install channels documented. The normative contract
is [`SPEC.md`](SPEC.md); the audit, including what was deliberately **not** ported
and why, is [`ALIGNMENT.md`](ALIGNMENT.md).

> A boot-aborting defect shipped in the alignment round and was fixed before
> this release ([`ALIGNMENT.md`](ALIGNMENT.md) §R3): the install had been
> verified only at the composition layer, which never instantiates a plugin.

> ⚠ **Routing behaviour changes immediately with no config edit.** The
> decision rule is replaced (vote counting → expected cost) and two legacy
> knobs change meaning. See "Changed — routing semantics" and `SPEC.md` §15.

> **Route notices (R9) are written into the session.** A tier or model switch
> is appended as one `[shift-router] …` message on the `agent/pre-step`
> waterfall; `ux.routerLogVerbose` additionally reports every judged turn.
> The text names the plugin because the Chat client never renders
> `source.plugin`. See `SPEC.md` §13.1 and `ALIGNMENT.md` §R9.

### Added

- **EV (expected-cost) routing.** The turn runs on the Smart tier iff
  `pSmart ≥ θ`, where `θ = 1 / economics.reworkPenalty` and `pSmart` is the
  Judge's confidence read as evidence for Smart (`c` for a `smart` verdict,
  `1 − c` for a `fast` verdict). θ is price-independent: the price delta cancels
  out, so the single knob is how badly a wrong downgrade hurts. Replaces the
  confidence-weighted window ratio, which counted votes instead of weighing cost.
- **`routing.economics`** config block: `reworkPenalty` (R, default 3),
  `downgradeMemory` (consecutive decisive fast turns required before
  smart → fast, default 2), and `mode`.
- **Gear presets** as top-level commands — `/router eco` (R=2, θ=0.5),
  `/router default` (R=3, θ≈0.33), `/router sport` (R=5, θ=0.2) — persisted to
  the settings namespace and tab-completable.
- **`decisionTier`** on every routing decision: the tier this turn will
  actually run at, after EV, hold and manual override. Orchestration entry and
  telemetry read this single signal instead of re-deriving a tier from the raw
  verdict.
- **`routing.cacheAware.sameFamilyPenalty`** (default 1.5): when both tiers
  share a provider, θ is divided by this factor. A smaller bar means fewer
  downgrades, so the warm prompt cache survives longer.
- **Judge `orchestrate` signal**: the Judge may now explicitly say whether the
  Smart tier should delegate to Fast workers. `false` vetoes orchestration;
  absent falls back to the tier-based default.
- **Judge prompt rules** from upstream v1.3.0–v1.4.2: an explicit tier / gear /
  orchestration request is a certainty and must be reported with
  `confidence ≥ 0.9`, evaluated before torn-task signals; document handling and
  tedious bulk batches classify as `fast` unless they set direction.
- **`/router allow-workers [on\|off]`** (C4(a)): writes this plugin's Fast-tier
  chain into the harness's own `subagent-model-selection` allowlist so the
  orchestrator can pin workers to Fast instead of letting them inherit the Smart
  model. The settings provider is namespace-agnostic, so no ownership transfer is
  needed; `off` revokes authorisation but keeps the routes; an impossible write
  (a profile without that namespace, no settings service, an empty Fast chain)
  reports the specific reason. Needs `@deepseek-ai/dsh-tool-subagent`'s
  namespace, which is pinned against the owning package by test.
- **Acceptance audit (C1)**, a fallback review that never blocks: deterministic
  checks (every dispatched worker reported, a CTO summary exists, the run did not
  end at a cap) always run, and a small Fast-tier auditor call verifies that the
  acceptance claim is grounded in the worker results, aligned with the user's
  goal, and not placeholder work. Findings surface as `Last audit:` in
  `/router status`. DSH adaptations: evidence is collected from the plugin's own
  event streams instead of an `agent_end` transcript, the auditor runs through
  `ctx.llm.stream` (the plugin holds no credentials), the prompt is inlined
  rather than shipped as a `.md`, and the LLM half is detached at the turn
  boundary so an audit can never delay a turn.
- **Convergence protocol in the orchestrator prompt (C2)**: every re-delegation
  must carry a `## Failure report` with *what failed* / *where* / *the acceptance
  test to re-run now*; re-sending the same report is forbidden (that is the
  signal to take the phase over), and the takeover threshold is the same value
  the router enforces as a hard cap.
- **Per-worker cost attribution (C3)**: `orchestration.spend` plus a bounded
  `workerSpends` ledger, shown by `/router status` as
  `Orchestration spend: $X · N/M workers reported`. Upstream read a worker's cost
  off the subagent tool result; DSH publishes it on the **child session's** own
  `assistant/message` events, and `dsh-subagent` sets `header.parentSession`, so
  the delegating task is identified exactly rather than inferred. A worker is one
  ledger row accumulated across its messages and priced with the model it
  actually ran.
- **`orchestration.maxSpendUsd`** (default `0` = off) and
  **`orchestration.workerLedgerCap`** (default `20`). The budget is part of
  `capHit`, so it denies further delegation exactly like the round and
  escalation caps; `capReason()` words the reason once for both the deny and the
  prompt's wrap-up notice. `spend` is monotonic and never derived from the
  bounded ledger, so no display truncation can leak budget.
- **`ux.promptSectionOrder`** (default `150`): sort position of the orchestrator
  system-prompt section. DSH allocates section order centrally (`SECTION_ORDERS`)
  and reserves no slot for a third-party section, so this is configuration rather
  than a platform constant — and it must not be resolved through
  `getSectionOrder()`, which returns `undefined` for non-platform names while
  `section()` throws on a non-finite order (the same boot-abort class as an
  undeclared service read).
- **`Worker delegation:` line in `/router status`**: whether subagent delegation
  can be pinned to the Fast tier, and the consequence when it cannot (§7.4).
- **`lastDecision`** state (verdict, confidence, reason, action,
  `decisionTier`, held) for the "why did it route this way" section of
  `/router status`.
- **`actualProvider` / `actualModel`** state: the model that actually produced
  the last assistant message, kept separate from the router's *intended* model
  so a stale intent can never be displayed as fact.
- **Worker-model startup self-check**: when orchestration is on and the Fast
  chain is non-empty, the plugin warns if model-selectable delegation is not
  available, naming the harness setting to enable and stating the consequence
  (workers would otherwise inherit the Smart model).

### Changed — build baseline

- **SDK baseline caught up to the runtime the harness actually ships:**
  `@deepseek-ai/*` `0.1.0-rc.6` → `0.1.5-rc.2`, `@deepseek-ai/cordis` `4.0.1` →
  `4.0.2`, `@deepseek-ai/schemastery` `^3.18.1` → `^3.18.2`. Until now the plugin
  compiled against one SDK and ran against another; the checkouts that made that
  survivable are gone, and three real breaks surfaced immediately:
  - `settingsNamespace()` no longer exists — a namespace is now a branded string
    (`SettingsNamespace`) validated by `register()`, so the literal is used
    directly. The E2E's settings probe had been importing the *old* constructor
    from its own (stale) dependency copy, which is why it never caught this.
  - `dsh-client-runtime` **does not exist at this baseline** (the profile's entry
    is a dangling symlink into the npx cache). The client half's type-only
    `ClientContext` / `SettingsScope` imports are replaced by `Context` from
    cordis plus the packages that actually declare the augmentations:
    `ctx.slots` now comes from `dsh-client-ui-renderer/client`, and the client
    `SettingsScope` from `dsh-client-ui-settings/client`.
  - `@deepseek-ai/dsh-tool-subagent` is now a (type-only) devDependency, so the
    host's `subagent-model-selection` surface has real types instead of a
    structural cast.

### Changed — routing semantics

- **A Judge outage is now a HOLD, not a `fast` verdict.** Previously every
  Judge endpoint failing produced `{tier:'fast', source:'fallback'}`, which the
  router treated as decisive evidence and pushed into the window — two
  consecutive outages silently downgraded a Smart session. Now `source ===
  'fallback'` keeps the current tier, records a hold entry, and never extends
  (or counts as) a downgrade streak.
- **A verdict below `window.minConfidence` is likewise a hold** rather than an
  ignored sample: ignoring it let the remaining entries decide alone.
- **Downgrade now requires `downgradeMemory` consecutive decisive fast
  decisions.** Any hold or smart entry breaks the streak (upstream v1.4.0).
- **Strict model authority**: a tier change is recorded even when both tiers
  resolve to the same model id, so tier identity — not the model string —
  carries the decision.
- **Failover signatures extended** (upstream v1.2.0/v1.4.1/v1.4.3):
  - HTTP **402** and `insufficient balance` / `余额不足` — an unfunded account
    used to stay pinned, so every turn re-tried it while the router kept
    choosing it.
  - usage-limit exhaustion with no HTTP status (`The usage limit has been
    reached`, `usage_limit_reached`).
  - `unsupported_model` / `model_not_found` / a model reference adjacent to
    "not supported" — a decommissioned model now fails over instead of pinning
    the tier.
- **Explicit tier / orchestration requests are honoured**: orchestration gates
  on `decisionTier`, so the raw verdict can no longer inject the CTO prompt
  while the fast model runs the turn.
- **Escalation counts consecutive worker failures**; a successful worker
  result resets the streak, so isolated failures no longer burn the cap.
- **Orchestration state leaked by an interrupted turn is swept** at the next
  turn start (previously a turn that never reached its stop boundary left
  orchestration active, caps enforcing, and the orchestrator prompt rendered
  into every following turn).

### Removed

- **The plugin's duplicate throughput (TPS) machinery** —
  `tokensPerSecond`, `recordSpeed`, the speed window, `SPEED_WINDOW_SIZE`,
  `failover.speedWindowSize`, the `assistant/chunk` listener, the related state
  fields and the `tok/s` line in `/router status`. DeepSeek Harness already
  renders `tok/s` natively in the chat message footer and the trajectory panel,
  and derives it from **decode time** (`outputTokens / (decodeMs / 1000)`), which
  is strictly better than this plugin's wall-clock estimate. Duplicating it
  meant two competing figures for one thing, one of them worse.
  *Deliberately not ported from upstream v1.4.2.*
- **Dead code and an unused dependency** found by a reference scan:
  `jsonStr` and the never-wired `FALLBACK_PROMPT` / `judgeFallbackPrompt` in
  `judge.ts`, `formatDuration` in `stats.ts` (a duplicate of
  `failover.formatRemaining` with no caller), and the `@deepseek-ai/dsh-timeout`
  direct dependency (no source file imports it; it remains a transitive one).
- **`orchestration.requireSmartModel`** — `decisionTier` now reports truthfully
  whether the Smart tier will run, so orchestration already cannot fire without
  a resolvable Smart model. The knob's only reachable effect was injecting the
  CTO prompt onto a Fast-tier run (the upstream "CTO loop on the fast model"
  bug class).

### Fixed

- Status output now reports the model that **actually** ran, not the router's
  intent (upstream v1.4.2 Bug B).
- Orchestration no longer prompts for delegation that the router cannot honour.

### Fixed — pre-install re-verification

- **The client roster named a package that no longer exists.** `dsh.client.inject`
  still listed `@deepseek-ai/dsh-client-runtime`, which the current baseline does
  not ship, and it did not list `@deepseek-ai/dsh-client-ui-renderer` — the
  package that declares the `slots` service the card injects. The stale id is
  inert (the module loader silently skips unknown inject ids), so this was a
  correctness fix, not an outage; a test now forbids writing it back.
- **Install-time contract is now a gate.** `tests/packaged-install.test.ts`
  asserts, against the BUILT artifacts, that the host half imports only declared
  `dependencies`, that the browser half `require()`s only platform seed words or
  `dsh.client`-declared packages, and that `files` ships what the artifacts and
  READMEs need; `npm run test:e2e` now also packs the tarball, installs it into a
  second scratch profile and boots it, where devDependencies are absent.
- Load safety is now tested per configuration: the empty row, routing disabled,
  `manual`, `off`, orchestration off, an empty Fast chain and the full
  costs/audit surface each load for real.

### Changed — packaging and distribution (ecosystem alignment)

- **Harness packages are now `peerDependencies`, not `dependencies`.** The
  compiled output requires `@deepseek-ai/dsh-llm` and `@deepseek-ai/schemastery`
  at runtime (and `@deepseek-ai/cordis` is the plugin framework), so those three
  are peers; the remaining `@deepseek-ai/*` imports — the type-only host
  contracts and the client roster — moved to `devDependencies`, where they
  belong. A private copy of a harness package can leave the plugin holding a
  different module instance than the host that consumes it (SPEC §1.5).
- **`engines.node` is `^22.19.0 || >=24.0.0`** (was `>=22.0.0`), the ecosystem's
  supported runtime line.
- **`prepare` no longer type-checks.** It is the git install path's build step
  and runs in a stranger's tree, where a type error is *their* install failing;
  `build` keeps the full type-checked pipeline for CI and `prepublishOnly`
  re-runs the gates before anything reaches a registry.
- **The install docs cover all four channels** — npm, tarball, git (with the
  `allowBuilds` authorization and commit pinning it needs) and a local checkout —
  plus the `--dump-config` step that confirms the layer landed. The READMEs carry
  the `dsh-plugin` badge the official README asks plugin repositories to use for
  discoverability; the repository already carries that GitHub topic.
- The audit behind these changes — the official publish doc, what published npm
  plugins actually declare, and the community checker's rules including the one
  we deliberately do not copy — is in [`ALIGNMENT.md`](ALIGNMENT.md) §R10.

### Added — runtime visibility (route notices)

- **A routing switch is now written into the session, not just into a log ring.**
  Until now an enabled plugin produced no visible trace at runtime: it never
  changes the session's selected model (it overrides the wire model per request),
  its only surfaces were `/router …` and the settings card, and
  `ux.routerLogVerbose` wrote to `ctx.logger`, which the shipped DSH profiles
  export nowhere. A tier or model switch now appends one `form: 'notice'`
  message on the `agent/pre-step` waterfall — the same channel the harness's own
  model-selection notice uses — so the transcript says which tier and model the
  turn runs on, why the Judge decided that, and how long it took (SPEC §13.1).
- **`ux.routerLogVerbose` now means what it says.** It still feeds `ctx.logger`,
  and it additionally emits a notice on *every* judged turn, including one that
  holds position, instead of promising a per-turn account nobody could read.
- **The notice names the plugin.** It starts with `[shift-router]` because the
  durable `source.plugin` field is never rendered: the Chat client draws only the
  message content, and the collapsed row only the `summary`. This is also why the
  `[model changed: …]` line users see is **not** this plugin — it is
  `@deepseek-ai/dsh-agent`'s model-selection notice, and it fires on session-model
  changes, which the router never makes (ALIGNMENT §R9).
- No status bar was invented: DSH's client `SlotMap` has no statusbar/toolbar
  seat, so the harness-proven notice channel is used instead.

### Changed — settings card layout and information architecture

- **Elements overlapped in the model rows.** The row's role badge (Primary /
  Fallback n) overflowed the fixed 20px grid track it was given and covered the
  provider select, and every unit suffix (`ms`, `tokens`, …) sat inside its input
  box, directly under the spin buttons a `type="number"` control draws there.
  The row now sizes its badge track to its content, and the unit is a sibling of
  the input instead of an absolute overlay. Measured before/after with
  `e2e/browser-check.mjs`: 21 overlapping pairs → 0.
- **The open card showed everything at once.** The 9 settings that change how
  requests are routed (master switch, both tier chains, routing mode, economics
  preset and penalty, orchestration mode, round budget, spend cap, audit switch)
  stay in the open view; the other 21 — judge limits, window and cache tuning,
  failover timing, telemetry, prompt ordering, legacy leftovers — moved into one
  *Advanced* disclosure that starts collapsed and keeps its sub-groups. The
  default-visible set is now pinned by a test.
- **All descriptions rewritten for users.** Hints used to explain the
  implementation (θ, cache divisor, worker ledger, ring buffer, prompt sort
  position); they now say what the setting does to your requests and when you
  would change it, in both locales.

### Fixed — the card asked for model ids by hand

- **Model controls never loaded the deployment's models.** The card read the
  catalog through `ctx.get('connection')?.api.llm.models()`, which does not
  exist: `ctx.connection` is the wire client (state/identity), and the catalog
  belongs to `ctx.remote.session.modelCatalog()` — the same remote the `/model`
  selector uses. `connection?.api` was therefore always `undefined`, the card
  never issued a load, and every provider/model control silently fell back to a
  text box. The card now reads that remote (reactively, via `ctx.inject`, so it
  survives being mounted late) and re-reads it on `llm/adapters-updated`,
  `settings/document-updated`, `credentials/reference-updated` and
  `connection/reset`.

### Changed — settings card UX

- Provider failures are shown against the rows they affect instead of leaving an
  empty dropdown; an empty chain, a duplicated route and an identical Fast/Smart
  primary are called out inline (they were startup logs, and a stock profile
  exports no log sink); chain rows reorder with ↑/↓ instead of delete-and-retype;
  numeric fields use `type="number"` with the config schema's own
  `min`/`max`/`step`; `legacy` fields are marked as accepted-but-ignored; and the
  collapsed header summarises the effective configuration. Manual entry remains
  only as the explicit **Custom…** option.

### Fixed — GUI settings card never registered

- **The settings card did not appear in Settings → Plugins → Plugin
  configuration.** `settings.plugin.item` is a **`keyed`** slot whose cell key is
  the settings namespace, and the card registered with `id` instead of `key`, so
  the registry threw (`keyed slot "settings.plugin.item" requires options.key`)
  and the tab's `entry.options.key` projection never matched it. The card plugin
  loads before the Settings panel declares the slot, so the throw surfaced only
  as an uncaught browser error. It now registers `key: 'shift-router'` — the
  literal the host half registers through `ctx.settings.register()`.
- **The slot contract is no longer re-spelled locally.** The client half used to
  declare `settings.plugin.item` itself, as a `list` slot, so the compiler
  enforced a contract that does not exist and approved the `id` form above. It
  now imports the `SlotMap` entry type-only from the package that declares it
  (`@deepseek-ai/dsh-client-ui-settings-plugins`), turning a drift upstream into
  a compile error. Regression: `tests/client-card-slot.test.ts` drives the card's
  real `apply()` against the harness's real `SlotCore`, in both load orders.

### Fixed — installation verification round

- **DSH failed to start with the plugin installed.** The worker-model self-check
  read `ctx.subagentModelSelection` as an undeclared service. A Cordis context is
  a proxy whose `get` trap throws `cannot get property "…" without inject` for any
  service the plugin did not declare *while that service is absent* — including
  the ordinary window in which a sibling row is still mounting. Because the read
  ran inside `apply`, the throw failed the plugin fiber and aborted the whole
  plugin tree (`dsh: plugin tree failed to load … cannot get property
  "subagentModelSelection" without inject`), on the plugin's **default**
  configuration (`orchestration.mode: auto`). The service is now read through
  `ctx.get('subagentModelSelection')` — the documented way to probe an optional
  dependency — and the self-check subscribes reactively via `ctx.inject`, with a
  race-free re-check at orchestration entry. Regression:
  `tests/plugin-load.test.ts`, which loads the plugin through `ctx.plugin()`
  against a real Cordis context.
- **The self-check's warning was unreachable.** Cordis's logger only fills an
  in-memory ring unless an exporter is registered, and the shipped DSH
  compositions register none — so the warning (and every other `ctx.logger` line)
  reaches neither the terminal nor the UI. The same fact is now rendered by
  `/router status` as a `Worker delegation:` line, and the visibility limit is
  stated in SPEC §13 and both READMEs.
- **`orchestration.mode: auto` was never exercised by the test suite.** Both E2E
  fixtures pinned `mode: off`, which is exactly how the boot regression escaped;
  `--dump-config` cannot substitute, because it composes configuration without
  instantiating a plugin. The upgrade-path fixture now mirrors a real
  pre-alignment profile (`mode: auto`), and a new
  `e2e/orchestration-overlay.yml` boots the default configuration with the
  web-only `subagent-model-selection-settings` row mounted.

### Fixed in review

An independent adversarial review (with mutation testing) audited this round
before release. Its findings, all fixed:

- **An embedded 402 in the failure text was not matched.** `failure.status`
  and the balance keywords were handled, but `"HTTP 402 Payment Required"` fell
  through to the status regex, which listed 429 and 5xx only — so exactly the
  adapters that fold the status into the message kept a dead account pinned.
- **A completed message without usage did not age the prompt cache.**
  `lastActivityAt` was set after the `if (!usage) return` early return, so the
  state still read "no message has completed yet" and the warm-cache downgrade
  gate stayed open — the cost inversion cache-aware routing exists to prevent.
- **A forced model borrowed the verdict's tier.** `/route-force <provider/model>`
  while the Judge said `smart` reported `decisionTier: 'smart'`, enough to start
  an orchestration turn on a user-pinned model. The tier now comes from the
  model itself.
- **`downgradeMemory` larger than `window.size` silently pinned the router to
  Smart.** The streak lives in the window, so the requirement now saturates at
  the window size and `/router status` reports the cap.
- **The `⚠ legacy` warning fired for the inert default.** A config carrying the
  pre-EV `sameFamilyThreshold: 0.9` was told an override was in force (and that
  the strong cache divisor applied) when neither was true.
- **The GUI hint for `minConfidence` stated the opposite of the code** about
  holds and the downgrade streak.
- **The worker-model self-check stayed silent when the harness exposes no
  `subagent-model-selection` service** — which is precisely when delegation is
  not selectable. It now warns, and the decision is a unit-tested pure function.
- Removed state and exports that nothing read: `orchestration.startedAt` and
  `remainingCooldownMs`.
- Documentation corrections: SPEC §10 no longer lists the removed knob or the
  wrong defaults for the two intentionally-unset legacy leaves; SPEC §2 and §4
  agree that a hold **breaks** the streak; telemetry scope is the routed
  top-level agent, not "every message"; the ROADMAP no longer claims rounds
  settle on result (they settle on dispatch, deliberately); the README backoff
  ladder is 1m → 4m → 16m → 1h04m → 4h16m → 6h, not "1h"; `SPEC.md`,
  `ROADMAP.md` and `ALIGNMENT.md` now ship in the npm tarball instead of being
  linked from the README but absent from the package.

The review also proved two boundaries were held by the code but not by the
suite (`pSmart >= θ` and the inclusive idle gate); both now have equality tests.
Re-running the review's mutations against the updated suite: **11/11 caught**.

### Migration

Schemastery passes unknown keys through, so removals are inert leftovers rather
than load failures. Meaning changes are the ones to watch:

| Key | Before | Now |
|---|---|---|
| `routing.window.threshold` | the downgrade bar | **legacy** raw-θ override; the old default `0.6` is inert, only a different value is honoured (and flagged `⚠ legacy` in `/router status`) |
| `routing.cacheAware.sameFamilyThreshold` | the raised downgrade bar | **legacy** sentinel: a non-default value implies `sameFamilyPenalty = 3.0`; the old default `0.9` is inert |
| `orchestration.requireSmartModel` | could force orchestration without a resolvable Smart model | removed (ignored) |
| `failover.speedWindowSize` | TPS window size | removed (ignored) |

To migrate deliberately: set `routing.economics.mode` (or `reworkPenalty`) and
leave `routing.window.threshold` unset.

### Documentation

- Added [`SPEC.md`](SPEC.md) — the normative contract (decision pipeline, EV
  rule, decision memory, cache-aware routing, Judge contract, failover
  signatures, orchestration, config reference, commands, gates).
- Added [`ALIGNMENT.md`](ALIGNMENT.md) — the upstream alignment audit and
  prioritised work list, including §R3 (the installation-verification round).
- `SPEC.md` §1.4 ("Cordis plugin invariants") states the four rules this plugin's
  code must satisfy — declare what you need, probe what is optional, never guess a
  platform constant, and never let an optional capability change loadability —
  each with a regression in the suite. §13 records that the stock compositions
  export no `ctx.logger` sink, so anything a user must be able to read has to be
  surfaced by a command.
- `ROADMAP.md`: retired the "v0.x maps one-to-one" note, recorded the port
  baseline (upstream v1.0.0) and the alignment target (v1.6.0), and added an
  upstream-version alignment table.

## [0.5.0] - 2026-08-15

### Changed

- **GUI card redesigned for the review round** — the card now matches the
  host-plane look and interaction states exactly (native `PluginCard` chrome:
  hover border, open background, focus-visible outlines, the DSW chevron SVG
  instead of a text triangle, `label-primary` save button, disabled opacity)
  and fixes the review findings:
  - **Title is the plugin name**: the card header now reads **"Shift-Router"**
    (was "模型路由 / Model router"), consistent with the plugin's own name.
  - **Card description carries the author signature**:
    `…。作者：green-dalii` / `… Author: green-dalii` (review round 3).
  - **Line-height normalization (review round 3)** — fixes a real layout bug:
    several inline styles carried native-CSS *pixel* line-heights as React
    *unitless numbers* (`lineHeight: 17`), which CSS interprets as **17 ×
    font-size** — group headings ballooned to ~176px and override/unsaved
    badges to ~187px. All text now uses tight unitless multipliers (single
    line `1.2`, multi-line hint `1.3`), fixed-height controls drop
    line-height entirely, and field hints are clamped to 2 lines with a
    hover tooltip. Measured effect: card ~3000px → ~1900px; every element's
    computed line-height is now < 2.2× its font size.
  - **Clean, grouped layout**: seven bordered section blocks (General /
    Models / Routing / Orchestration / Failover / Telemetry / Logs & UX) with
    one-line summaries, sub-groups for the Routing section (Judge / Decision
    window / Cache-aware), and the native field-separator rhythm.
  - **Compact settings-row form** (review round 2): each scalar field is one
    grid row — label + hint on the left, control right-aligned on the same
    line — instead of three stacked lines. Measured effect: per-field height
    ~108px → ~59px, card height ~4077px → ~3000px, with controls uniformly
    right-aligned and no overflow.
  - **No more duplicated hint text**: units and ranges moved out of the
    descriptions into unit suffixes inside the numeric inputs (`ms`, `tokens`,
    `0–1`, `rounds`, `calls`), and every hint was rewritten in plain language
    (the old `快速层占比达到该值即保持快速（[0,1]）。 ([0,1])` duplication is
    gone).
- **Fast / Smart model specification + fallback order are now in the card**:
  a new Models section with an ordered row editor for `tiers.fast.models` and
  `tiers.smart.models`. The row order is the in-tier fallback order — the
  first available model wins, the rest are its fallbacks — which is exactly
  how `findBestModelForTier` / failover consume the chain. **Provider and
  model dropdowns are auto-loaded from DSH's runtime model catalog**
  (`llm.models`, the same catalog the DSH settings surface reads): only
  providers with a currently advertised model list appear — the declarative
  `llm.providers` directory (dormant routes) is intentionally not read, so
  the card shows exactly the models DSH is configured with, in any
  deployment, with nothing hardcoded. A "Custom…" escape covers values
  outside the catalog and a graceful free-text fallback covers catalog
  loading/failure. Only `pricing` remains CLI/patch-only.
- **Controls polished**: booleans render as toggle switches (`role="switch"`)
  whose ON state uses the business accent (`--dsw-alias-state-business-primary`,
  a mid-tone blue in both themes) with a static white shadowed knob — clearly
  readable in light and dark themes (the previous white-on-near-white dark
  ON state is fixed); enums as a styled select with the DSW chevron, model
  rows in the native grid layout with dashed empty state and icon remove
  buttons.
- Client form model extended: `models` field type, `ModelRow`, row-draft
  parsing (blank rows dropped, half-filled rows block save), and save-plan
  support for the tier chains (batched into one `tiers` section write,
  deep-pruned so cleared chains don't leave `{fast:{}}` shells).

### Added

- Tests: 109 unit tests (added model-chain draft parsing, tier-chain save
  plans, cleared-chain pruning, the model-catalog loader incl. the wire
  `result.ok`/`value` envelope, and updated the GUI/CLI registry parity:
  model lists are now GUI-exposed, `pricing` stays CLI-only).
- **`CONTRIBUTING.md` rewritten for the DSH environment** (review round 3):
  the DSH dev loop (live config changes / HMR for patch edits vs build +
  restart for host and client code, the in-process client-bundle cache, the
  package-name mount requirement, the settings-whitelist patch), the manual
  browser E2E recipe, registry-parity and line-height guidelines, and the
  local-review commit workflow.
- **`ROADMAP.md` added** (review round 3), modeled on the upstream
  pi-shift-router ROADMAP: released-version table (v0.1.0–v0.5.0), a
  DSH-adapted planned table (cost deep view, log-to-file, tool-result
  classification, cross-turn orchestration, multi-worker fanout, GUI pricing
  editor, catalog live refresh, CI coverage), explicit non-goals, and
  cross-links.

## [0.4.0] - 2026-08-15

### Added

- **GUI configuration card** — the package now ships a browser-side (client)
  module that registers a "Model router" card in the GUI's Settings → Plugins
  → Plugin configuration section (the `settings.plugin.item` slot of the
  official `dsh-client-ui-settings-plugins` section). The card:
  - renders every **scalar** leaf of the `shift-router` settings namespace as
    a form (booleans, numbers, enums), grouped by section, with staged saving,
    per-field reset-to-default, override markers, and a read-only notice when
    the deployment stores settings read-only;
  - writes the same namespace `/router config` edits (per-section
    `settings.mutate`-equivalent scope writes, revision-fenced), so the two
    surfaces stay consistent in real time;
  - is built by the extended `npm run build` pipeline (`tsc` host → `tsc`
    client → `tsdown` client bundle, `dist/client.js`, CJS closure-factory per
    the `packages/client/tsdown.client.ts` protocol) and discovered through
    the `dsh.client` manifest — the plugin must be mounted by package name
    (`dsh-shift-router`) for the card to be served.
  - **Upstream whitelist caveat (0.1.0-rc.6)**: the Web API proxy
    (`@deepseek-ai/dsh-host-apiproxy`) only serves settings namespaces on its
    hardcoded `WEB_SETTINGS_NAMESPACES` list to the browser; a third-party
    namespace is filtered out of `settings.describe` even when registered.
    `scripts/expose-gui-settings.mjs` adds `shift-router` to that list in the
    profile's installed copy (idempotent) — run it once per profile and
    restart; the README documents the upstream "deferred work" comment.
- Tests: 95 unit tests (added the client form model: path helpers, draft
  parsing, section-patch save plan, GUI/CLI field-registry parity against
  `CONFIG_FIELDS`, and the whitelist-patch logic).

### Changed

- `package.json`: new `dsh.client` manifest, `exports["./client"]`, and a
  two-program `build`/`typecheck` (`tsconfig.client.json` + `tsdown.config.ts`).

## [0.3.0] - 2026-08-15

### Added

- **Interactive `/router config` editor** — the command now renders a numbered
  field list with current values (one row per editable leaf, type-annotated),
  plus four editing subcommands:
  - `get <N|path>` — show one field's current value.
  - `set <N|path> <value>` — set one field by index or dotted path (JSON
    values auto-parsed); indexes are stable (registry order).
  - `unset <N|path>` — clear a single user override via the official
    `settings.mutate` path-op write (`{op:'unset'}`), so the field reverts to
    its composition default without touching the rest of the user section.
  - `diff` — list the raw user-section overrides the settings layer currently
    holds, each with its effective value.
- Tests: 72 unit tests (added `/router config` editor helpers: field registry
  integrity, index/path resolution, path reading, value formatting, leaf
  flattening).

## [0.2.0] - 2026-08-15

### Changed

- **Orchestration hard caps are now enforced, not just prompted**:
  - Every `subagent` delegation while an orchestration turn is active increments `orchestration.rounds` (`tools/pre-execute`); every failed (`isError`) subagent result increments `orchestration.escalations` (`tools/result`).
  - At the cap the `subagent` tool is denied outright and the orchestrator system-prompt section switches to a "wrap up now" notice (`buildCapNotice`).
- **`routing.mode` is now functional** (was display-only): `auto` = judge + routing + failover + orchestration; `manual` = only explicit `/route-force` overrides (no judge); `off` = fully passive for model selection.
- **Removed `ux.quietMode` and the `/router quiet` command** — the plugin sends no notifications, so the toggle was dead config.
- Hardcoded runtime parameters moved into `Config` (all with safe defaults, now range-validated):
  - `routing.judgeMaxTokens` (was `JUDGE_MAX_TOKENS`), `routing.judgePromptCap` (was `JUDGE_PROMPT_CAP`).
  - `failover.baseMs` / `failover.maxMs` / `failover.startAttempts4xx` / `failover.speedWindowSize` (were module constants).
  - `telemetry.callLogCap` (bounds the per-message attribution log).
- Config schema now range-constrains numeric fields (`min`/`max`/`natural`/`percent`) so invalid configuration fails loudly at load and on `/router config set` — never silently misbehaves. Dropped the `as never` nested-default hacks (leaf defaults cover missing objects).
- `agent/request-error` attributes the failure to the exact model last put on the wire (`lastRequestProvider`/`lastRequestModel`, recorded in `agent/request`) instead of scanning session events.
- Telemetry attributes each message to the tier that owns its model (`findTierForModel`) rather than the router's current tier, so manual overrides / same-provider switches are billed to the right tier.
- Model-availability memo is cleared on every config refresh, so adapter/config changes are re-probed instead of serving stale results.
- `/router config` surfaces the schema's rejection message on failed `set`/`reset` instead of a generic error.
- `scope.watch()` disposal is registered as an effect (explicit teardown on HMR reload).
- `processRoute` stamps window entries with the injected `now` (deterministic, pure).

### Added

- Packaging: `prepare` script (self-contained `tsc` build for git installs), `exports` map, `README.zh-CN.md` in `files`.
- Tests: 62 unit tests (added failover-policy, cap-enforcement, config-schema, and deterministic-timestamp cases).

### Removed

- `@deepseek-ai/dsh-scope` direct dependency (transitive only).

## [0.1.0] - 2026-08-14

### Added

- Initial release — a DeepSeek Harness adaptation of pi-shift-router.
- Two-tier (Fast ↔ Smart) LLM-Judge routing:
  - Judge runs on the Fast-tier model chain via `ctx.llm.stream()` (harness adapters/credentials; no hand-built fetch).
  - `agent/pre-step` turn-start classification; `agent/request` per-step model override.
  - Instant upgrades; confidence-weighted sliding-window downgrade gate.
  - Cache-aware routing (same-provider threshold raise + warm-cache hold).
- Runtime failover:
  - `agent/request-error` cooldown marking + `{kind:'retry'}` same-tier fallback.
  - Exponential backoff 1m → 4m → 16m → 1h → 6h (4xx starts at 16m).
  - Cooldown recovery on a successful assistant message.
- Task-level orchestration:
  - Smart verdicts escalate to a CTO run with an injected orchestrator system-prompt section.
  - Hard caps: `maxRounds` and `escalationThreshold`.
  - Adapted to the DSH `subagent` tool contract (fresh-session workers, deployment-pinned worker model).
- Configuration:
  - Schemastery `Config` schema; `shift-router` settings namespace.
  - Editable live via the GUI settings panel and `/router config set|set-fast|set-smart|reset` (persisted).
- Commands: `/router` (status/stats/on/off/quiet/verbose/orchestrate/config) and `/route-force`.
- Cost telemetry: per-tier tokens/throughput and optional pricing table; savings vs. all-turns-on-Smart baseline.
- Tests: 52 unit tests (routing engine, failover, judge parsing, orchestration) + credential-free headless e2e (fake adapter, settings persistence probe).
