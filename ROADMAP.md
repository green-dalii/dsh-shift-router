# Roadmap

Release history and planned work for **dsh-shift-router** — the DeepSeek Harness
adaptation of [pi-shift-router](https://github.com/green-dalii/pi-shift-router).

## Upstream alignment

This project versions on its **own** line. It never claimed numeric parity with
upstream, and the earlier note that "the original's v0.x feature line maps onto
our v0.x line one-to-one" is retired: upstream has moved from v0.x through
v1.7.0 while this project's own releases continued in parallel.

- **Port baseline**: upstream **v1.0.0** (2026-08-14) — the commit date of this
  project's first commit, matching upstream's task-level-orchestration release.
- **Alignment target**: upstream **v1.9.0** (`98a6a88`, 2026-11-13) — the
  asynchronous-delegation accounting fixes on top of v1.7.0's pluggable Judge
  sources and decision Judge.
- **Aligned through**: upstream **v1.9.0** for the product scope audited in
  R16 — **delivered in v0.8.0**. The v1.6.0 P0/P1
  + P2 work shipped in v0.6.0, and the v1.7.0 round (R12) shipped in v0.7.0.
  Not portable: pi's classifier layer, OpenCode attribution headers, wizard
  catalog refresh, `pi-tui` packaging rules (ALIGNMENT §R16.4). Still open: the
  GUI (card-button) form of worker-route authorisation, the v1.6.0 pricing
  single-source work, and a real-machine check of `mode: 'decision'` — see
  Planned. The delivery audit is in [`ALIGNMENT.md`](ALIGNMENT.md).
- The full audit, including what was deliberately **not** ported and why, lives
  in [`ALIGNMENT.md`](ALIGNMENT.md); the normative contract is
  [`SPEC.md`](SPEC.md).

| Upstream | Change | Status here |
|---|---|---|
| v0.5–v0.10 | fallback chains, runtime failover, confidence window, cost telemetry, cache-aware routing | ✅ already present (baseline) |
| v1.0.0 | task-level orchestration (Smart CTO delegates to Fast workers), hard caps | ✅ already present (baseline) |
| v1.0.1 | custom providers via `models.json`; wizard stale-list fix | ⛔ not portable (DSH owns providers); catalog refresh tracked below |
| v1.1.0 | orchestration actually triggers; full status-bar telemetry | ✅ adapted (`systemPrompt` section); status-bar half not portable |
| v1.1.1 | logging hygiene; status syncs the actually-running model | ✅ shipped in v0.6.0 (route notices — R9 — replace the log ring as the user-visible surface) |
| v1.2.0 | convergence protocol, ghost-model cleanup, `unsupported_model` failover | ✅ both halves shipped in v0.6.0 (failover; convergence protocol in the P2 round) |
| v1.3.0 | acceptance audit (`audit.ts` + auditor prompt) | ✅ shipped in the P2 round (non-blocking, deterministic checks + detached LLM pass) |
| v1.3.1 | pi-tui runtime dependency + release gates | ⛔ packaging is host-specific; the *gate* intent is tracked below |
| v1.4.0 | **EV economics routing**, gear presets, strict model authority, doc-aware Judge, audit domain | ✅ all four shipped in v0.6.0 (audit domain in the P2 round) |
| v1.4.1 | failover on 402 / Insufficient Balance / 余额不足 | ✅ shipped in v0.6.0 |
| v1.4.2 | Judge-outage **hold**, retry-aware exit, cooldown-aware audit, TPS median, actual-model sync, status dashboard, `decisionTier`, explicit-tier honoured | ✅ hold / `decisionTier` / explicit-tier / actual-model sync in v0.6.0, the audit halves in the P2 round; **TPS deliberately not ported** (DSH renders `tok/s` natively) |
| v1.4.3 | Codex usage-limit failover | ✅ shipped in v0.6.0 |
| v1.5.0 | per-worker cost attribution | ✅ shipped in the P2 round (bounded worker ledger, attributed from the child session) |
| v1.5.1 | verbose logs to a file | ⛔ not needed (DSH does not hand the terminal to plugins); diagnostics use `ctx.logger` (now supplemented by route notices — see R9) |
| v1.6.0 | model catalog from the host registry (single source of truth) | ✅ principle shipped in v0.6.0 (GUI card dropdowns — R7); the DSH-side pricing replacement is ⏳ P3 |
| v1.7.0 | pluggable Judge sources (`fast-chain`/`custom`/`decision` + `normalizeJudgeMode()`), a decision model (Jev / System One class) as Judge, and the judge availability ladder ending in **no routing at all** | ✅ R12 (see below; audit in [`ALIGNMENT.md`](ALIGNMENT.md) §R12) — `mode: 'decision'` is implemented and unit-tested but not yet verified against a live endpoint |
| v1.7.1 | session-attribution headers for direct provider calls; `pi-tui` becomes a peer; host-package packaging gate | ⛔ headers and loader rules are pi-specific. The host-package rule is adopted in DSH form (R16: no `@deepseek-ai/*` in `dependencies`) |
| v1.7.2 | config wizard no longer awaits `ModelRegistry.refresh()`; explicit catalog refresh row | ⛔ no equivalent (DSH's `modelCatalog()` does not refresh). The "do not block the UI on catalog I/O" lesson is recorded in R16.4 |
| v1.8.0 | decision Judges run through pi's classifier layer; judge `orchestrate` reaches the verdict; TypeSafe `/v1` 404 fix; 53-model catalog | ⛔ classifier layer and catalog (no `classify` in `dsh-llm`); ✅ `orchestrate` and `/v1` already covered in R12/R13 |
| v1.9.0 | **delegation you can trust**: launch receipt ≠ completion, background settlement ingestion, round budget 3→6, gate on the verdict, audit treats in-flight workers as deferred, prompt rewrite | ✅ R16 (see below; audit in [`ALIGNMENT.md`](ALIGNMENT.md) §R16) — DSH form: blocking `delegate` tool, verdict gate, budget 6 with legacy migration, packaging gate. Single-turn orchestration preserved |

## Released

| Version | Highlights | Status |
|---------|-----------|--------|
| v0.1.0 | Initial DSH adaptation: two-tier LLM-Judge routing (agent/pre-step + agent/request), runtime failover (agent/request-error, exponential backoff, 4xx/5xx split), task-level orchestration (systemPrompt section), telemetry (session/event), `/router` commands | ✅ |
| v0.2.0 | Orchestration hard caps **enforced** (subagent deny at cap); `routing.mode` functional (auto/manual/off); schema range-validation; failover attribution + tier-billing fixes; model-availability memo invalidation | ✅ |
| v0.3.0 | Interactive `/router config` editor (numbered registry + `get`/`set`/`unset`/`diff` over the settings namespace) | ✅ |
| v0.4.0 | **GUI settings card** (client bundle, `settings.plugin.item` slot) + upstream `WEB_SETTINGS_NAMESPACES` whitelist workaround (`scripts/expose-gui-settings.mjs`) | ✅ |
| v0.5.0 | GUI card redesign per review: Shift-Router title + DSW chevron, grouped row layout, **Fast/Smart model chains in the card with DSH-catalog dropdowns**, dark-theme-safe switches, line-height normalization | ✅ |
| v0.6.0 | **Upstream P0+P1 alignment** (EV routing, gear presets, strict model authority, doc-aware Judge, Judge-outage hold, failover on 402 / usage-limit / `unsupported_model`) + **GUI card review rounds** (R6 registration, R7 model-catalog remote + copy, R8 layout overlap + information architecture) + **runtime visibility** (R9 route notices written into the session). 336 tests / 18 files; `tsc` host + client, `tsdown` build, and `npm run test:e2e` green | ✅ |
| v0.7.0 | **Upstream v1.7.0 alignment** — pluggable Judge sources (`fast-chain`/`custom`/`decision`), a decision model (Jev / System One class) as Judge, and the availability ladder ending in *no routing at all*; **card UX**: one sub-form per mode, translated + explained options; **CI**: the e2e can no longer burn 6 runner-hours. 429 tests / 24 files; coverage 84.45% lines; e2e green in CI (1m18s) | ✅ |
| v0.7.1 | **Desktop boot fix.** The client half no longer lists `settingsScope` (or `settings`) in its declared inject set — a service the user's `dsh-desktop 0.2.0-rc.2` renderer dropped. The fiber previously waited forever for it and aborted the whole plugin tree on every restart. Resolution became an optional probe at activation time, with a no-op fallback scope. 432 tests / 23 files | ✅ |
| v0.7.2 | **v4 session notice fix.** Route notices carry the producer-owned `kind: 'model-selection'` that `dsh-agent` itself uses, so v4 session admission stops rejecting every routed turn. Also added a read-only "settings unavailable" card state — which **misread the symptom**: the card was invisible because 0.2.0-rc.2 had deleted its slot, not because the settings service was missing (ALIGNMENT §R14.2) | ✅ |
| v0.7.4 | **Crash guard for the volatile schema.** `supportsVolatile()` probes the library's prototype instead of assuming 3.18.4, so a carrier whose schemastery lacks `.volatile()` (the 0.1.5-rc.2 CLI generation ships 3.18.2) can no longer fail the whole plugin tree during module evaluation — 0.7.3 did, and no unit test or `tsc` could see it. CI's e2e now installs the declared baseline carrier (`0.2.0-rc.2`). 439 tests / 24 files; coverage 83.69% lines | ✅ |
| v0.7.3 | **The configuration page actually appears on 0.2.0-rc.2.** Two independent root causes fixed: the deleted `settings.plugin.item` slot (the card now registers into `plugins.row.config` / `plugins.bundle.config` on the sidebar Plugins page, and keeps the historical cell for ≤0.1.5-rc.x), and the desktop profile's disabled bundle. Plus the Host half's migration to loader-entry-id namespaces with a volatile-rooted `Config` and the `configForms` transport, and the `subagent-model-selection-settings` rename. Every `@deepseek-ai` devDependency moved to the target runtime. 436 tests / 24 files; coverage 83.76% lines; verified end to end against a real 0.2.0-rc.2 composition (ALIGNMENT §R15.6) | ✅ |
| v0.7.5 | **DSH 0.2.1-rc.2 alignment.** The desktop carrier moved to 0.2.1-rc.2 (2026-10-17), which makes `engines.dsh` the sole compatibility check (when present) and removes `ConfigFormSnapshot.mode`. This release declares `engines.dsh = ">=0.2.0-rc.2 <0.3.0-rc.0"` so the un-audited 0.3.0 generation is rejected by the ceiling, and the `ConfigFormSnapshot` literal drops `mode`. A new `tests/engines-dsh-compat.test.ts` calls the actual upstream `evaluatePluginCompatibility` against the admitted (`0.2.0-rc.2`, `0.2.1-rc.1`, `0.2.1-rc.2`) and rejected (`0.1.5-rc.2`, `0.3.0-rc.1`, `0.3.0`) runtimes; every `@deepseek-ai` devDependency moves to the `0.2.1-rc.2` generation; CI's e2e pin follows. 443 tests / 25 files; coverage ≈ the 0.7.4 line (ALIGNMENT §R15.11) | ✅ |
| v0.9.0 | **DSH 0.2.2 carrier (dual protocol).** Runtime capability probe (`agent.model.select`) selects one of two model-switching channels: `agent/request` wire replacement on 0.2.0/0.2.1, or a synchronous pre-set on `agent/inbox/inserted` plus `agent.model.select()` correction on 0.2.2+. The ceiling moves to `<0.2.3-0`, so desktop `0.2.2-rc.5` loads again. Documented trade-off: on the `select` carrier a single-step turn is session-level routing. Failover degrades to the next step on that carrier (SPEC §8.5). Adds `routing.initialTier` (default `smart`) so an unjudged first turn is not silently downgraded. 536 tests / 27 files; coverage 84.59% lines; e2e green on `0.2.2-rc.5` (select carrier, re-run after the review fixes); the `0.2.1-rc.5` request-carrier run is from before those fixes and not re-run (ALIGNMENT §R18.13) | ✅ |
| v0.8.0 | **Upstream v1.9.0 alignment + blocking delegation.** A launch receipt is no longer scored as a completed worker: a new blocking `delegate` tool waits on `startActivation()`'s `result`, `subagent` is denied while orchestrating, the orchestration gate now requires the Judge's own `orchestrate` verdict, the round budget defaults to 6 with a legacy 3→6 migration, and the packaging gate rejects host packages in `dependencies`. The compatibility ceiling moves to `<0.2.2-alpha.2`: 0.2.2 freezes the step's provider/model before `agent/pre-step` (ALIGNMENT §R17). 459 tests / 26 files; coverage 82.14% lines | ✅ |
| v0.9.1 | **DSH 0.3.0-rc.2 alignment; compatibility gate becomes a floor.** `engines.dsh = ">=0.2.0-rc.2"` with no ceiling (0.9.0 refused every 0.3.x host at install), `dsh-llm` peer ceiling removed, gate asserts the property. Model catalog probes both remote faces (`models.catalog()` / `session.modelCatalog()`), each namespace injected separately; `ctx.tools` reads go through a total probe (0.3.0 `get()` throws where 0.2.x returned `undefined`). Dev baseline and CI e2e pin move to 0.3.0-rc.2; a daily upstream-watch job notices new harness generations. 550 tests / 28 files; coverage 84.82% lines; e2e + browser check green on 0.3.0-rc.2 (ALIGNMENT §R19) | ✅ |
| v0.9.2 | **Documentation optimization round.** Bilingual README restructure (contents, prerequisites, managing, troubleshooting, FAQ, desktop install path), stale number and pointer fixes, CONTRIBUTING synced to the trusted-publisher release flow and current host contracts, Chinese terminology unified (tier vs gear), community health files added (SECURITY, Code of Conduct, issue/PR templates, Dependabot, editorconfig), and SEO/GEO (`llms.txt`, tighter npm description and keywords, repo topics). No runtime changes; gates re-verified (typecheck, 550 tests, build, e2e, browser check) | ✅ |

## Installation verification round (delivered)

A real install into a `web` profile failed to boot; the round that fixed it is
recorded in [ALIGNMENT.md](ALIGNMENT.md) §R3. What it added to the engineering
baseline, permanently:

| Item | Status |
|---|---|
| Plugin loads against a **real Cordis context** with the real `inject` gate (`tests/plugin-load.test.ts`): service absent / early / late (mount race) / authorised, plus prompt-section order, variables and a driven `agent/pre-step` turn | ✅ |
| E2E covers the plugin's **default** orchestration mode with the web-only `subagent-model-selection-settings` row mounted | ✅ `e2e/orchestration-overlay.yml` |
| The upgrade-path fixture mirrors a **real** pre-alignment profile (it previously pinned `orchestration.mode: off`, which is how the boot bug escaped) | ✅ `e2e/legacy-config-overlay.yml` |
| Gates were **mutation-verified**: reverting the fix makes 3 unit tests and 2 E2E scenarios fail | ✅ |
| `/router status` reports the worker-delegation situation (the startup warning goes to a `ctx.logger` that stock compositions never export) | ✅ |
| `ux.promptSectionOrder` replaces a hardcoded platform-ordering literal | ✅ |
| SPEC §1.4 "Cordis plugin invariants" made normative; SPEC §13 states the log-visibility limit | ✅ |

## P2 round (delivered)

The orchestration-depth work plus the promoted SDK catch-up. Definitions and
acceptance criteria are in [ALIGNMENT.md](ALIGNMENT.md) §R4; the normative
contract is SPEC §7, §9, §13.

| Item | Upstream | Status |
|---|---|---|
| **SDK baseline catch-up** (`@deepseek-ai/*` 0.1.0-rc.6 → 0.1.5-rc.2, cordis 4.0.1 → 4.0.2) | — | ✅ build baseline = runtime baseline; three real breaks fixed (SPEC §1.5) |
| **Runtime baseline move to 0.2.0-rc.2** (the desktop carrier) | — | ✅ every `@deepseek-ai` devDependency aligned to the target runtime; five upstream breaks fixed — the `settings.plugin.item` slot deleted, `settingsScope` replaced by `configForms`, namespaces become loader entry ids, `Config` must project a volatile form, and the `subagent-model-selection` namespace renamed (ALIGNMENT §R15) |
| **C3** per-worker cost attribution | v1.5.0 | ✅ bounded worker ledger + `Orchestration spend: $X · N/M workers reported` (DSH form: attributed from the child session, not the tool result) |
| **C5** budget guard | (our own promise) | ✅ `orchestration.maxSpendUsd` wired into `capHit` + `capReason()` as the single authority |
| **C2** convergence protocol | v1.2.0 + v1.3.0 | ✅ structured `## Failure report` contract (what/where/acceptance) + no-repeat-then-takeover rule, sharing the enforced threshold |
| **C1** non-blocking acceptance audit | v1.3.0/v1.4.0/v1.4.2 | ✅ `src/audit.ts` + inlined auditor prompt + `Last audit:` in `/router status` (deterministic checks always; LLM pass detached, cooldown-filtered, delegation-only) |
| **C4(a)** assisted worker route authorisation | v1.0.0+ | ✅ `/router allow-workers [on\|off]` writes/revokes the Fast chain in the host `subagent-model-selection-settings` allowlist (delivered as a command rather than a card button: it works in every profile and is unit-testable; the card edits the Fast chain, which is the input) |
| **C6** cross-turn lifecycle / parallel workers | upstream Phase 3 | ⛔ not aligned — **upstream has not shipped it either** |

## Post-install GUI card round (delivered)

The install succeeded and DSH booted, but the settings card never appeared in
Settings → Plugins → Plugin configuration. Root cause, evidence and the residual
uncertainty are in [ALIGNMENT.md](ALIGNMENT.md) §R6; the contract is SPEC §12.1.

| Item | Status |
|---|---|
| Card registered with `key` (the settings namespace) instead of `id` — `settings.plugin.item` is a **keyed** slot and `SlotCore` throws on anything else | ✅ |
| The slot contract is imported type-only from its declarer instead of re-spelled locally (the local copy said `list`, so `tsc` blessed the wrong call) | ✅ |
| `tests/client-card-slot.test.ts` runs the card's real `apply()` against the harness's real `SlotCore`, in both load orders; the e2e additionally reads the boot payload back from a packed install and asserts the browser half is offered to the client module loader | ✅ 4 tests |
| Mutation-verified: reverting `key` → `id` fails both that test and `npm run typecheck` | ✅ |

## Settings UX round (delivered)

The card rendered, but asked the user to type provider/model ids by hand. The
audit and the remaining gaps are in [ALIGNMENT.md](ALIGNMENT.md) §R7; the rules
are SPEC §12.2 (model source) and §12.3 (card UX).

| Item | Status |
|---|---|
| Model lists come from `ctx.remote.session.modelCatalog()` — the same catalog `/model` reads — read reactively and re-loaded on adapter/settings/credentials changes and connection reset; the e2e reads the same Host catalog back and asserts the deployment advertises its configured routes | ✅ |
| The previous source (`ctx.get('connection')?.api.llm.models()`) does not exist, which is why every model control silently degraded to a text box | ✅ |
| Provider failures, empty or duplicated chains and an identical Fast/Smart primary are surfaced in the card — they used to be startup logs that a stock profile never shows (SPEC §13) | ✅ |
| Chain rows reorder with ↑/↓; numeric controls carry the schema's `min`/`max`/`step`; `legacy` fields are marked inert; the collapsed header summarises the effective config | ✅ |
| Deferred: 0–1 sliders, a routing-section filter, runtime state on the card (needs a browser↔host channel) | recorded |

## Settings layout + information architecture round (delivered)

The card was measured in a real browser (the numbers are in
[ALIGNMENT.md](ALIGNMENT.md) §R8; the rules are SPEC §12.3): elements overlapped, and the
open card showed far too many controls at once.

| Item | Status |
|---|---|
| The model row's role badge overflowed its fixed 20px grid track onto the provider select, and every unit suffix (`ms`, `tokens`, …) sat under the spin buttons of the new number inputs | ✅ fixed (content-sized row, unit moved out of the input) |
| Advanced settings (21) moved behind one *Advanced* disclosure, closed on open; the default view keeps the 9 decisions that change routing plus the two tier chains | ✅ |
| The default-visible set is pinned by a test, so clutter cannot creep back one field at a time | ✅ |
| Every label, hint and section summary rewritten from the user's side (what it does to your requests, when to change it) in both locales | ✅ |
| `e2e/browser-check.mjs`: opt-in real-browser check — card renders, **zero** bounding-box overlaps, the deployment's providers reach the dropdown, the advanced section starts collapsed | ✅ |

## Runtime visibility round (delivered)

An enabled plugin that shows no sign of running is indistinguishable from a broken
one. The audit — including why the `[model changed: …]` line users see is *not*
this plugin — is in [ALIGNMENT.md](ALIGNMENT.md) §R9; the rules are SPEC §13.1.

| Item | Status |
|---|---|
| Route notices: a tier/model switch is written into the session as a `form: 'notice'` message (`[shift-router] …`) instead of only into a log ring no stock profile exports | ✅ |
| The notice text names the plugin, because the durable `source.plugin` field is never rendered by the Chat client | ✅ |
| `ux.routerLogVerbose` now means what it says: every judged turn gets a notice, not just every switch | ✅ |
| No status bar is invented — DSH has no statusbar/toolbar slot; the harness-proven notice channel is used instead | ✅ |

## Judge source + decision model round (R12, delivered)

Upstream v1.7.0 asked *where* a verdict may come from. The audit — including why
the decision transport belongs in this plugin rather than at the LLM seam, and
what we deliberately do differently from upstream — is in
[ALIGNMENT.md](ALIGNMENT.md) §R12; the rules are SPEC §6.3/§6.4/§6.6.

| Item | Status |
|---|---|
| `routing.judge.mode` (`fast-chain` / `custom` / `decision`) + `routing.judge.models`, with `normalizeJudgeMode()` migrating `models`-without-`mode` to `custom` (logged) and an unknown mode back to `fast-chain` (logged) | ✅ |
| Judge availability ladder as one ordered, deduplicated chain: the configured source, then the Fast chain | ✅ |
| Rung 3 = **no routing at all** — no switch (not even the first-turn initial resolution), no orchestration, the wire released to the session's own model, window records a hold entry, **one notice per session** (`planNoJudge()`) | ✅ |
| `mode: 'decision'`: one POST to `<baseUrl>/v1/systemone` carrying a `choice` question (tier) and a `noul` question (orchestrate); `probabilities[choice]` → `confidence`; an out-of-set choice is never guessed — the walk continues | ✅ |
| Decision credentials resolved **per call** through the harness credential seam (settings hold only the reference name); the seam is an optional dependency, so a deployment without it falls to rung 2 instead of failing to load | ✅ |
| `DECISION_MIN_JUDGE_TIMEOUT_MS` (15 s) floor, taken from upstream's measured 1.4–6.6 s per verdict rather than from the feature list | ✅ |
| Resolved-model observability behind an alias (`jev-latest` → `jev-1.13.0`), logged when it moves | ✅ |
| Decision-protocol wire shapes (request body, response parsing, out-of-set rejection, `noul` threshold) unit-tested against fixtures taken from upstream's implementation | ✅ (live verification delivered in R13 — see below) |
| Release is distinguishable from hold end to end: `RouteDecision.released`, a `no judge · not routing` notice, `/router status` wording, and `agent/request` leaving the wire alone for the whole turn | ✅ |
| The source is reachable from both configuration surfaces: `routing.judge.mode` / `.models` / `decision.*` are in `CONFIG_FIELDS` **and** `CARD_FIELDS` under a new *Judge source* sub-group, which required adding a `string` leaf type to both registries | ✅ (verified in a real browser: 0 overlaps / 0 text spills with Advanced open) |
| One sub-form per mode: `visibleWhen` in the field registry gates the Judge's controls, applied identically to the render and the save plan (hidden ⇒ not written, never deleted) | ✅ R13 |
| Every enum value labelled in both languages, and each Judge mode explained individually | ✅ R13 |
| The card renders what the controller publishes (`publishedFields`) — the seam where a unit-tested projection and the actual DOM disagreed until a browser run caught it | ✅ R13 (`ALIGNMENT.md` §R13.3) |
| Live verification of the decision protocol against TypeSafe, with the measurements that make the timeout floor and the Beta posture concrete | ✅ R13 (`ALIGNMENT.md` §R13.5) |

## R16 round — upstream v1.7.1–v1.9.0 (delivered in v0.8.0)

The upstream v1.9.0 release matches a real defect in this port: the Harness
`subagent` tool returns a launch receipt immediately, so counting its tool
result as a completed worker made the acceptance audit vacuous. DSH's subagent
is *more* asynchronous than pi's, so the upstream receipt-text check does not
transfer; the fix is a plugin-owned blocking `delegate` tool that waits on the
service's `result` promise (SPEC §7.6).

| Item | Status |
|---|---|
| Blocking `delegate` tool over `ctx.subagents.startActivation()` (dual rc.2/rc.5 spec) | ✅ `src/delegate.ts`; registered only when the subagent service is mounted |
| Receipt no longer counted as completion; `subagent` denied during orchestration | ✅ `tools/pre-execute` + `tools/result` |
| Orchestration gate reads the Judge verdict, not only the running tier | ✅ `shouldOrchestrate` (hybrid: Smart run + Smart verdict or explicit `orchestrate: true`) |
| Round budget default 3 → 6, range 0–20, legacy default migration | ✅ `types.ts` / `config.ts`; migration logs once |
| Packaging gate: no host package in `dependencies`; remove the tautological assertion | ✅ `tests/packaged-install.test.ts` |
| Tests | 459 passing / 26 files (was 443 / 25); coverage 82.14% lines; `delegate.ts` 100% statements/lines |
| e2e / live orchestration / rc.2 runtime | ⏳ not run (no `dsh` CLI on the maintainer machine this round; recorded in ALIGNMENT §R16.6) |
| lockfile portability (334 mirror URLs) | ⏳ Planned (P2) |

## Planned

| Feature | Priority | Notes |
|---------|----------|-------|
| Orchestration acceptance audit, convergence protocol, per-worker cost attribution | ~~P2~~ | ✅ delivered in the P2 round (see that section) |
| GUI-assisted worker route authorisation (`subagent-model-selection`) | P2 | DSH-specific; the command form shipped as `/router allow-workers`, the card-button form is open (see `ALIGNMENT.md` C4) |
| Cross-turn orchestration lifecycle / parallel specialised workers | P3 | upstream is still Phase 3 (not implemented there either) |
| Real-machine orchestration check (blocking `delegate` → worker → review → audit) | P2 | unit-tested; e2e now runs against `0.3.0-rc.5` (ALIGNMENT §R16.6, §R17.5, §R19, §R20) |
| ~~DSH 0.2.2 carrier support~~ | ~~P1~~ | ✅ delivered in v0.9.0 by the two-channel design: synchronous pre-set on `agent/inbox/inserted` (before the selection snapshot) plus asynchronous correction through `agent.model.select()` (ALIGNMENT §R18, SPEC §2.2/§2.3). Per-turn precision is lost on that carrier — single-step turns become session-level (SPEC §2.3) |
| ~~DSH compatibility gate: floor, not ceiling~~ | ~~P1~~ | ✅ delivered (ALIGNMENT §R19, SPEC §12.1.1): `engines.dsh` is `>=0.2.0-rc.2` with no ceiling, so an upstream harness release no longer needs a plugin release. The audit moved to `.github/workflows/upstream-watch.yml`, which resolves the newest published `@deepseek-ai/dsh` and asks the upstream evaluator about it |
| Upstream report: pre-turn model-selection hook | P2 | the 0.9.0 workaround is shipped, so this is now an improvement rather than a blocker; upstream has no public issue tracker, track in this repo ([#10](https://github.com/green-dalii/dsh-shift-router/issues/10)) |
| `select` carrier: recover per-turn precision | P2 | needs a pre-snapshot async hook upstream. Until then a single-step turn on 0.2.2 runs on the tier chosen before the Judge saw the prompt (SPEC §2.3) |
| DSH 0.2.2+ on the maintainer's desktop | P1 | desktop ships `0.3.0-rc.5`; the dev baseline and CI e2e pin moved to `0.3.0-rc.5` (ALIGNMENT §R20). A real-machine check is the acceptance step before this row closes |
| `package-lock.json` resolved URLs → official registry | P2 | 334/334 point at `registry.npmmirror.com`; upstream #64's `EALLOWREMOTE` failure mode applies (ALIGNMENT §R16.3) |
| `/router config` list-model timeout | P3 | `commands.ts` awaits each provider's `listModels` with no bound; DSH has no registry refresh, but adapter round-trips can still be slow |
| Static reasoning-effort pinning (upstream SPEC §9.5, designed only) | P3 | upstream has not implemented it; DSH host seam exists (`reasoningEffort` on `agent/request`); needs a schema + card + capability filter |
| SPEC route-notice source drift (`kind: 'plugin'` vs implemented `'model-selection'`) | P3 | documentation-only; found during R16 |
| Tool-result classification as a Judge input signal | P3 | upstream: TBD |
| GUI: `pricing` list-of-record editor | P3 | needs list-of-record form support |
| ~~GUI: catalog live refresh on owner events~~ | ~~P3~~ | ✅ delivered (R7): the card re-reads `ctx.remote.session.modelCatalog()` on `llm/adapters-updated`, `settings/document-updated`, `credentials/reference-updated` and `connection/reset` — the row claiming "loads once" was stale |
| Model catalog as the single source of truth for price/availability | P3 | adopts the v1.6.0 principle for DSH (`ctx.llm` instead of the hand-maintained `pricing` table) |
| Config-layer authority display | P3 | upstream v1.4.2; DSH analogue = settings namespace + patch layers |
| Examples directory (frontend / ML / cross-provider cost-saving configs) | ongoing | upstream line |
| ~~CI + coverage thresholds~~ | ~~P3~~ | ✅ delivered: `.github/workflows/ci.yml` runs `typecheck` + `build` + `test:coverage` on Node 22.19 and 24 for every push/PR, and the credential-free e2e on `main`. `vitest.config.ts` enforces a floor over all shipping source plus upstream's core-module bar (≥90 statements/lines, ≥85 branches) on the decision modules |
| `router.ts` **function** coverage 86.95 vs the core bar's 90 (upstream's number) | P3 | every other core module clears 90/85; the configured bar is 85 for `functions` until this closes — named here rather than hidden by a softer number |
| ~~Packaged-install verification gate~~ | ~~P3~~ | ✅ delivered: `tests/packaged-install.test.ts` (built-artifact imports ⊆ `dependencies` ∪ `peerDependencies`, browser requires ⊆ platform seed ∪ `dsh.client`, `files` completeness) + an `npm pack` → install → **boot** scenario in `npm run test:e2e` |
| Unit tests for `src/index.ts` **event-callback bodies** | P3 | the load-safety and `agent/pre-step` paths are covered; the remaining branches are the `agent/request-error` cooldown ladder and the `agent/request` rewrite |
| Decide the remaining display-only hardcodes (`stats.ts` confidence bucket at 0.7, `/router models` truncation) | P3 | recorded as acceptable in ALIGNMENT §R3.7; either make them config or show raw values |
| ~~GUI/CLI: reach the `routing.judge.*` leaves~~ | ~~P3~~ | ✅ delivered in the R12 round: both registries gained the five leaves and the **string** leaf type they needed (ROADMAP row above; verified in a browser) |
| ~~`mode: 'decision'` **live** verification against TypeSafe~~ | ~~P2~~ | ✅ delivered once a key was available: 6 real verdicts, bearer auth accepted, `jev-latest` → `jev-1.13.0`, reply parsed unchanged. Measured 1.4–5.7 s/verdict (the 15 s floor is load-bearing) and a **saturated** tier answer — hard classifier, not graded (ALIGNMENT §R13.5) |


## Explicitly excluded (by design)

The non-goals are normative and live in one place: **SPEC §0** (design non-goals)
and **SPEC §16** (upstream mechanisms deliberately not ported, each with its
reason). One is repeated here only because it is the upstream feature most likely
to be re-proposed: a **plugin-side throughput indicator** — DSH renders `tok/s`
natively from decode time, so porting it would duplicate the harness with a worse
number.

## Super-agent research (tracking only)

The official article *Exploring Super-agent Design* and its prototype are tracked
in GitHub issues; none of this is on the release path. The assessment concluded:
do not fork the prototype, do not fold the event plane into this plugin; validate
with a code-free bundle first.

| Issue | Direction |
|---|---|
| [#9](https://github.com/green-dalii/dsh-shift-router/issues/9) | Roadmap overview and validation order |
| [#3](https://github.com/green-dalii/dsh-shift-router/issues/3) | D: two-week code-free bundle validation |
| [#2](https://github.com/green-dalii/dsh-shift-router/issues/2) | A: isolated prototype trial and API-drift audit |
| [#8](https://github.com/green-dalii/dsh-shift-router/issues/8) | E: `dsh-supervisor` event plane + ticket lifecycle |
| [#4](https://github.com/green-dalii/dsh-shift-router/issues/4) | Fix `engines.dsh` prerelease range |
| [#5](https://github.com/green-dalii/dsh-shift-router/issues/5) | `routing.excludePresets` |
| [#6](https://github.com/green-dalii/dsh-shift-router/issues/6) | Worker preset / subagent route pinning |
| [#7](https://github.com/green-dalii/dsh-shift-router/issues/7) | Orchestration stall detector (Watchdog-lite) |

## Documentation index

- [SPEC.md](SPEC.md) — the normative contract for this project
- [ALIGNMENT.md](ALIGNMENT.md) — the upstream alignment audit and work list
- [README.md](README.md) — user-facing docs (en)
- [README.zh-CN.md](README.zh-CN.md) — user-facing docs (zh)
- [CHANGELOG.md](CHANGELOG.md) — per-version change log
- [CONTRIBUTING.md](CONTRIBUTING.md) — DSH dev loop, build, and E2E notes
- [research/](research/) — background research notes (tracked, **not** shipped): the 2026-10-31 Super-agent assessment and the 2026-11-15 upstream v1.9.0 sync audit
- [pi-shift-router ROADMAP](../pi-shift-router/ROADMAP.md) — the upstream roadmap
