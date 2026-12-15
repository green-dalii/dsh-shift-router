/**
 * dsh-shift-router — client-side model catalog
 *
 * The card's provider/model controls are fed by the **Host generation's model
 * catalog**: the same remote the `/model` selector reads. Nothing here invents,
 * caches or hardcodes a list — a wrong source fails silently, because the only
 * symptom is that a dropdown becomes a text box (ALIGNMENT.md §R7).
 *
 * The remote moved, the envelope did not. DSH 0.3.0 moved the catalog out of
 * the `session` namespace into `models` and renamed the method
 * (`session.modelCatalog()` → `models.catalog()`); the response shape and its
 * `ok`/`error` envelope are identical, and the type moved with it
 * (`@deepseek-ai/dsh-api-session-controller/types` →
 * `@deepseek-ai/dsh-api-settings-controller/types`). One artifact therefore
 * serves both generations: the loader asks the host which call it has, and
 * degrades to `CATALOG_UNAVAILABLE` when the host has neither (SPEC §12.1).
 *
 * The module is pure apart from the one awaited call: the mapping from the wire
 * shape is testable against real response envelopes (provider groups,
 * per-provider failures, the failure envelope, a thrown transport error).
 */

import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalog as HostModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'

/** One selectable provider or model. */
export interface CatalogEntry {
  id: string
  /** Display name; falls back to the id. */
  name: string
}

/** One provider the Host could not enumerate, with the reason it reported. */
export interface CatalogFailure {
  id: string
  name: string
  message: string
}

/** The card's catalog snapshot. */
export interface ModelCatalog {
  status: 'loading' | 'ready' | 'failed'
  /** Why the whole read failed (status `failed` with no per-provider cause). */
  error?: string
  /** Providers that currently serve a request, in catalog order. */
  providers: CatalogEntry[]
  /** Models each provider advertises, in provider order. */
  modelsByProvider: Record<string, CatalogEntry[]>
  /** Providers whose lookup failed; a failure is shown, never hidden. */
  failures: CatalogFailure[]
  /** The deployment default selection, when the Host reports one. */
  default?: { provider: string; model: string }
}

/**
 * `catalog.error` sentinel: the client assembly provided no catalog remote at
 * all, which the card states in its own words (a Host error would come with a
 * code and a message instead).
 */
export const CATALOG_UNAVAILABLE = 'model-catalog-unavailable'

export const EMPTY_CATALOG: ModelCatalog = {
  status: 'loading',
  providers: [],
  modelsByProvider: {},
  failures: [],
}

/** The envelope every generated remote answers with. */
type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

/**
 * The remote face the card consumes — a subset of `ctx.remote`, structurally
 * typed so the bundle value-imports nothing and a test needs no client runtime.
 */
export interface ModelCatalogRemote {
  /** DSH 0.3.0 on: the settings controller's `models` namespace. */
  models?: {
    catalog(): Promise<RemoteResult<HostModelCatalog>>
  }
  /** Up to DSH 0.2.2: the session controller's `session` namespace. */
  session?: {
    modelCatalog(): Promise<RemoteResult<HostModelCatalog>>
  }
}

/**
 * Narrow a client remote to the catalog face this plugin can use.
 *
 * The host's remote is a generated union of namespaces, and this plugin needs
 * one method out of one of two of them. The narrowing is a RUNTIME check, not a
 * cast: a namespace that does not carry the expected method is dropped, so the
 * face the loader receives names only calls that exist. A host that carries
 * neither yields `undefined`, and the card says so (SPEC §12.2).
 *
 * @param remote - the client remote, or anything else; the probe is total.
 * @returns the catalog face, or `undefined` when this host offers no catalog.
 */
export function modelCatalogRemoteOf(remote: unknown): ModelCatalogRemote | undefined {
  const models = readNamespaceCall(remote, 'models', 'catalog')
  if (models !== undefined) {
    return { models: { catalog: models.call } }
  }
  const session = readNamespaceCall(remote, 'session', 'modelCatalog')
  if (session !== undefined) {
    return { session: { modelCatalog: session.call } }
  }
  return undefined
}

/**
 * Read one namespace catalog call, or undefined.
 *
 * Each access is guarded separately: on a host where that namespace service
 * was not injected, reading it THROWS (Cordis: cannot get property without
 * inject) rather than returning undefined, and that must not stop the probe
 * from trying the other namespace.
 *
 * @param remote - the client remote, or anything else; the probe is total.
 * @param namespace - the namespace to read.
 * @param method - the catalog method that namespace carries.
 * @returns the call bound to its namespace, or undefined.
 */
function readNamespaceCall(
  remote: unknown,
  namespace: string,
  method: string,
): { call: () => Promise<RemoteResult<HostModelCatalog>> } | undefined {
  try {
    const holder = (remote as Record<string, unknown> | null | undefined)?.[namespace] as
      | Record<string, unknown>
      | undefined
    const fn = holder?.[method]
    if (holder !== undefined && isCatalogCall(fn)) {
      return { call: () => fn.call(holder) }
    }
  } catch {
    // Not injected on this host: that namespace is not a face this host offers.
  }
  return undefined
}

/**
 * Whether a value is the catalog call this plugin can invoke.
 * @param value - the candidate.
 * @returns true when the value is callable.
 */
function isCatalogCall(
  value: unknown,
): value is () => Promise<RemoteResult<HostModelCatalog>> {
  return typeof value === 'function'
}

/**
 * Map the Host catalog onto the card's flat shape.
 * @param host - the catalog as the Host reports it.
 * @returns the card's snapshot, with provider failures preserved.
 */
export function mapHostCatalog(host: HostModelCatalog): ModelCatalog {
  const providers: CatalogEntry[] = []
  const modelsByProvider: Record<string, CatalogEntry[]> = {}
  for (const group of host.groups) {
    providers.push({ id: group.id, name: group.name || group.id })
    modelsByProvider[group.id] = group.models.map((model) => ({
      id: model.id,
      name: model.name || model.id,
    }))
  }
  const failures = host.failures.map((failure) => ({
    id: failure.id,
    name: failure.name || failure.id,
    message: failure.message,
  }))
  const fallback = host.default
  return {
    status: 'ready',
    providers,
    modelsByProvider,
    failures,
    ...(fallback === undefined
      ? {}
      : { default: { provider: fallback.provider, model: fallback.model } }),
  }
}

/**
 * Pick the catalog call this host offers.
 *
 * The probe reads STRUCTURE, never a version string: a host that carries the
 * `models` namespace answers there, a host that still carries the `session`
 * one answers there, and a host that carries neither has no catalog to read.
 *
 * @param remote - the client remote.
 * @returns the catalog call, or `undefined` when this host offers none.
 */
export function catalogReader(
  remote: ModelCatalogRemote,
): (() => Promise<RemoteResult<HostModelCatalog>>) | undefined {
  const models = remote.models
  if (models !== undefined && typeof models.catalog === 'function') {
    return () => models.catalog()
  }
  const session = remote.session
  if (session !== undefined && typeof session.modelCatalog === 'function') {
    return () => session.modelCatalog()
  }
  return undefined
}

/**
 * Read the deployment's model catalog.
 *
 * Any failure — the remote's own `ok:false` envelope, a thrown transport error,
 * or a host that offers no catalog call at all — degrades to `failed` with the
 * reason attached, so the card can say why its dropdowns are unavailable instead
 * of rendering empty controls.
 * @param remote - the client remote.
 * @returns the catalog snapshot.
 */
export async function loadModelCatalog(remote: ModelCatalogRemote): Promise<ModelCatalog> {
  const read = catalogReader(remote)
  if (read === undefined) {
    return { ...EMPTY_CATALOG, status: 'failed', error: CATALOG_UNAVAILABLE }
  }
  try {
    const response = await read()
    if (!response.ok) {
      return {
        ...EMPTY_CATALOG,
        status: 'failed',
        error: `${response.error.code}: ${response.error.message}`,
      }
    }
    return mapHostCatalog(response.value)
  } catch (error) {
    return {
      ...EMPTY_CATALOG,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/** The forwarded events after which the Host's catalog may have changed. */
export const CATALOG_REFRESH_EVENTS = [
  'llm/adapters-updated',
  'settings/document-updated',
  'credentials/reference-updated',
] as const
