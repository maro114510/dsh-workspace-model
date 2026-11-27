/**
 * Workspace model (host half).
 *
 * Keeps one default model selection (provider, model, optional reasoning effort)
 * per workspace directory. When an agent is created for a blank top-level
 * session in that workspace, the stored selection is applied before the first
 * request. Sessions with history, subagents, and sessions created with an
 * explicit route are left alone.
 *
 * Self-contained on purpose: only Node built-ins are imported, and host services
 * are looked up by name with defensive checks.
 *
 * Routes (identity-checked by the host connection layer):
 *   GET  /api/dsh-plugin-workspace-model/state?path=<abs dir>[&catalog=0]
 *   POST /api/dsh-plugin-workspace-model/binding  { path, selection|null }
 *
 * @module @local/dsh-plugin-workspace-model
 */

import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve as resolvePath } from 'node:path'

const PLUGIN_ID = '@local/dsh-plugin-workspace-model'
const DATA_DIR_NAME = 'workspace-model'
const DATA_FILE_NAME = 'bindings.json'
const ROUTE_STATE = '/api/dsh-plugin-workspace-model/state'
const ROUTE_BINDING = '/api/dsh-plugin-workspace-model/binding'
const MAX_BODY_CHARS = 64 * 1024

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ dataDir?: string }} [config]
 */
export function apply(ctx, config = {}) {
  const runtime = createRuntime(ctx, resolveDataDir(config))
  ctx.effect(() => runtime.installHooks(), PLUGIN_ID + ': hooks')
  ctx.inject(['connection'], (child) => {
    for (const route of runtime.routes) {
      child.effect(() => runtime.registerRoute(route), PLUGIN_ID + ': ' + route.path)
    }
  })
}

function resolveDataDir(config) {
  const configured = typeof config?.dataDir === 'string' ? config.dataDir.trim() : ''
  if (configured !== '') return configured
  const home = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return join(home !== '' ? home : join(homedir(), '.dsh'), DATA_DIR_NAME)
}

function createRuntime(ctx, dataDir) {
  /** @type {Map<string, {provider: string, model: string, reasoningEffort?: string}> | null} */
  let bindings = null
  let loadPromise = null
  let writeChain = Promise.resolve()
  const reported = new Set()

  function report(key, error) {
    if (reported.has(key)) return
    reported.add(key)
    try {
      console.warn('[' + PLUGIN_ID + '] ' + key + ': ' + errorMessage(error))
    } catch {
      /* logging must never affect the host */
    }
  }

  /* ----------------------------- bindings ------------------------------ */

  const dataFile = () => join(dataDir, DATA_FILE_NAME)

  /**
   * Reads the table once; concurrent callers share the same promise.
   * A missing file is an empty table. An unparsable file is moved aside so the
   * next save cannot silently destroy it. Any other read failure is thrown and
   * not cached, so a transient error never turns into an empty table.
   */
  function load() {
    if (bindings !== null) return Promise.resolve(bindings)
    loadPromise ??= readTable().then(
      (map) => {
        bindings ??= map
        return bindings
      },
      (error) => {
        loadPromise = null
        throw error
      },
    )
    return loadPromise
  }

  async function readTable() {
    const map = new Map()
    let text
    try {
      text = await readFile(dataFile(), 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return map
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      const aside = dataFile() + '.corrupt-' + Date.now()
      await rename(dataFile(), aside)
      report('corrupt', new Error('moved unparsable bindings to ' + aside + ': ' + errorMessage(error)))
      return map
    }
    const raw = parsed?.bindings
    if (raw !== null && typeof raw === 'object') {
      for (const [path, value] of Object.entries(raw)) {
        const selection = normalizeSelection(value)
        if (isAbsolute(path) && selection !== null) map.set(path, selection)
      }
    }
    return map
  }

  /** Serialized read-modify-write; the file is replaced atomically. */
  function mutate(path, selection) {
    const task = writeChain.then(async () => {
      const next = new Map(await load())
      if (selection === null) next.delete(path)
      else next.set(path, selection)
      const payload = { version: 1, bindings: Object.fromEntries([...next].sort(([a], [b]) => a.localeCompare(b))) }
      await mkdir(dirname(dataFile()), { recursive: true })
      const temporary = dataFile() + '.' + process.pid + '.' + Date.now() + '.tmp'
      await writeFile(temporary, JSON.stringify(payload, null, 2) + '\n', 'utf8')
      await rename(temporary, dataFile())
      bindings = next
    })
    writeChain = task.catch(() => {})
    return task
  }

  /* ----------------------------- workspaces ---------------------------- */

  /**
   * Canonical workspace path for any directory: a registered workspace's own
   * path wins, and symlinks are resolved so /tmp and /private/tmp share a binding.
   */
  async function canonicalPath(path) {
    let candidate = resolvePath(path)
    const registry = ctx.get('workspaceRegistry')
    if (typeof registry?.resolveByPath === 'function') {
      try {
        const workspace = await registry.resolveByPath(path)
        if (typeof workspace?.path === 'string' && workspace.path !== '') candidate = workspace.path
      } catch (error) {
        report('workspace-resolve', error)
      }
    }
    try {
      return await realpath(candidate)
    } catch {
      return candidate // the directory may not exist (any more); keep the lexical path
    }
  }

  /**
   * `exact` is the binding stored at the workspace itself (what the dialog edits).
   * `effective` is the nearest binding on the path or any ancestor, so git
   * worktrees and sub-directories inherit the workspace's model.
   */
  async function bindingFor(path) {
    const canonical = await canonicalPath(path)
    const table = await load()
    let effective = null
    for (let dir = canonical; ; dir = dirname(dir)) {
      const selection = table.get(dir)
      if (selection !== undefined) {
        effective = { path: dir, selection }
        break
      }
      if (dirname(dir) === dir) break
    }
    return { canonical, exact: table.get(canonical) ?? null, effective }
  }

  function globalDefault() {
    const service = ctx.get('agentDefaultModel')
    if (typeof service?.currentSelection !== 'function') return null
    try {
      return normalizeSelection(service.currentSelection())
    } catch (error) {
      report('default-selection', error)
      return null
    }
  }

  /* ----------------------------- catalog ------------------------------- */

  function llmService() {
    const llm = ctx.get('llm')
    return typeof llm?.listProviders === 'function' && typeof llm?.listModels === 'function' ? llm : null
  }

  async function reasoningOf(llm, provider, model) {
    if (typeof llm.resolveModelInfo !== 'function') return null
    try {
      const reasoning = (await llm.resolveModelInfo(provider, model))?.reasoning
      const efforts = []
      for (const effort of Array.isArray(reasoning?.efforts) ? reasoning.efforts : []) {
        const id = effort?.id === undefined || effort?.id === null ? '' : String(effort.id)
        if (id === '') continue
        efforts.push({ id, name: typeof effort.name === 'string' && effort.name !== '' ? effort.name : id })
      }
      if (efforts.length === 0) return null
      const defaultEffort = reasoning.defaultEffort === undefined ? undefined : String(reasoning.defaultEffort)
      return defaultEffort !== undefined && efforts.some((e) => e.id === defaultEffort) ? { efforts, defaultEffort } : { efforts }
    } catch (error) {
      report('model-info', error)
      return null
    }
  }

  async function buildCatalog() {
    const llm = llmService()
    const catalog = { groups: [], failures: [] }
    if (llm === null) return catalog
    let providers = []
    try {
      providers = llm.listProviders()
    } catch (error) {
      report('providers', error)
    }
    for (const provider of Array.isArray(providers) ? providers : []) {
      if (typeof provider?.id !== 'string' || provider.id === '') continue
      const name = typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id
      try {
        const models = []
        const listed = await llm.listModels(provider.id)
        for (const model of Array.isArray(listed) ? listed : []) {
          if (typeof model?.id !== 'string' || model.id === '') continue
          const entry = { id: model.id, name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id }
          const reasoning = await reasoningOf(llm, provider.id, model.id)
          if (reasoning !== null) entry.reasoning = reasoning
          models.push(entry)
        }
        if (models.length > 0) catalog.groups.push({ id: provider.id, name, models })
      } catch (error) {
        catalog.failures.push({ id: provider.id, name, message: errorMessage(error) })
      }
    }
    return catalog
  }

  /** Checks a requested selection against the live catalog. */
  async function validate(input) {
    const selection = normalizeSelection(input)
    if (selection === null) return { kind: 'invalid-selection' }
    const llm = llmService()
    if (llm === null) return { kind: 'catalog-unavailable' }
    try {
      const providers = llm.listProviders()
      if (!(Array.isArray(providers) ? providers : []).some((p) => p?.id === selection.provider)) {
        return { kind: 'provider-unavailable' }
      }
      const models = await llm.listModels(selection.provider)
      if (!(Array.isArray(models) ? models : []).some((m) => m?.id === selection.model)) return { kind: 'model-unavailable' }
      if (selection.reasoningEffort !== undefined) {
        const reasoning = await reasoningOf(llm, selection.provider, selection.model)
        if (reasoning === null || !reasoning.efforts.some((e) => e.id === selection.reasoningEffort)) {
          return { kind: 'effort-unavailable' }
        }
      }
      return { kind: 'ok', selection }
    } catch (error) {
      report('validate', error)
      return { kind: 'catalog-unavailable', message: errorMessage(error) }
    }
  }

  /* ----------------------------- sessions ------------------------------ */

  function isTopLevel(session) {
    const header = session?.header
    return header != null && header.parentSession === undefined && header.origin !== 'subagent' && header.isSeeded !== true
  }

  function isBlank(session) {
    const agents = ctx.get('agents')
    if (typeof agents?.turnBoundaryOf !== 'function') return true
    try {
      const boundary = agents.turnBoundaryOf(session)
      if (boundary === null || typeof boundary !== 'object') return true
      if (boundary.openTurnStartSeq !== null && boundary.openTurnStartSeq !== undefined) return false
      return !(typeof boundary.lastTurn === 'number' && boundary.lastTurn !== 0)
    } catch (error) {
      report('turn-boundary', error)
      return true
    }
  }

  /** The creator chose a route different from the deployment default: keep it. */
  function hasExplicitRoute(agent) {
    try {
      const current = agent?.model?.current?.()
      const defaults = globalDefault()
      return current != null && defaults !== null && !sameSelection(normalizeSelection(current), defaults)
    } catch {
      return false
    }
  }

  async function handleAgentCreated(payload) {
    try {
      const agent = payload?.agent
      const session = agent?.session
      const cwd = session?.header?.cwd
      if (typeof cwd !== 'string' || cwd === '' || typeof agent?.model?.select !== 'function') return
      if (!isTopLevel(session) || !isBlank(session)) return
      // A blank session reopened as a "new" one (resume) follows the workspace default too.
      if (payload.source !== 'resume' && hasExplicitRoute(agent)) return
      const { effective } = await bindingFor(cwd)
      if (effective === null) return
      // The binding may have gone stale (provider removed, model retired); the host would then fail the first request.
      const verdict = await validate(effective.selection)
      if (verdict.kind === 'ok' || verdict.kind === 'catalog-unavailable') agent.model.select(effective.selection)
      else report('stale:' + effective.path, new Error('bound model is no longer available: ' + verdict.kind))
    } catch (error) {
      report('agent-created', error)
    }
  }

  /** After saving, move the workspace's not-yet-started sessions to the new default. */
  async function retargetBlankSessions(canonical, selection) {
    const registry = ctx.get('agents')
    if (typeof registry?.list !== 'function') return 0
    let applied = 0
    for (const agent of registry.list()) {
      try {
        const cwd = agent?.session?.header?.cwd
        if (typeof cwd !== 'string' || cwd === '' || typeof agent?.model?.select !== 'function') continue
        if (!isTopLevel(agent.session) || !isBlank(agent.session)) continue
        if ((await bindingFor(cwd)).effective?.path !== canonical) continue
        agent.model.select(selection)
        applied += 1
      } catch (error) {
        report('retarget', error)
      }
    }
    return applied
  }

  function installHooks() {
    const dispose = ctx.on('agent/created', (payload) => handleAgentCreated(payload))
    return () => {
      try {
        const result = dispose?.()
        if (typeof result?.then === 'function') result.catch(() => {})
      } catch {
        /* ignore teardown failures */
      }
    }
  }

  /* ------------------------------ routes ------------------------------- */

  async function handleState(request) {
    const url = new URL(request.url)
    const path = (url.searchParams.get('path') ?? '').trim()
    if (!isAbsolute(path)) return errorResponse(400, 'invalid-path', 'path must be an absolute directory path')
    const { canonical, exact, effective } = await bindingFor(path)
    return jsonResponse({
      ok: true,
      path: canonical,
      binding: exact,
      inherited: exact === null && effective !== null ? { path: effective.path, ...effective.selection } : null,
      defaults: globalDefault(),
      catalog: url.searchParams.get('catalog') === '0' ? { groups: [], failures: [] } : await buildCatalog(),
    })
  }

  async function handleBinding(request) {
    const body = await readJsonBody(request)
    if (body === null) return errorResponse(400, 'invalid-body', 'request body must be a JSON object')
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (!isAbsolute(path)) return errorResponse(400, 'invalid-path', 'path must be an absolute directory path')
    let selection = null
    if (body.selection !== null && body.selection !== undefined) {
      const verdict = await validate(body.selection)
      if (verdict.kind !== 'ok') return errorResponse(400, verdict.kind, verdict.message ?? verdict.kind)
      selection = verdict.selection
    }
    const canonical = await canonicalPath(path)
    try {
      await mutate(canonical, selection)
    } catch (error) {
      report('persist', error)
      return errorResponse(500, 'persist-failed', errorMessage(error))
    }
    const applied = selection === null ? 0 : await retargetBlankSessions(canonical, selection)
    return jsonResponse({ ok: true, path: canonical, binding: selection, applied })
  }

  function guard(handler) {
    return async (request) => {
      try {
        const response = await handler(request)
        return request.method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response
      } catch (error) {
        report('route', error)
        return errorResponse(500, 'internal-error', errorMessage(error))
      }
    }
  }

  function registerRoute(route) {
    try {
      const registry = ctx.get('connection')?.fetch
      if (typeof registry?.register !== 'function') throw new Error('connection fetch registry is unavailable')
      const dispose = registry.register({ path: route.path, methods: route.methods, requestBody: 'buffered', fetch: guard(route.handler) })
      return () => {
        try {
          const result = dispose?.()
          if (typeof result?.then === 'function') result.catch(() => {})
        } catch (error) {
          report('route-dispose:' + route.path, error)
        }
      }
    } catch (error) {
      report('route:' + route.path, error)
      return () => {}
    }
  }

  return {
    routes: [
      { path: ROUTE_STATE, methods: ['GET', 'HEAD'], handler: handleState },
      { path: ROUTE_BINDING, methods: ['POST'], handler: handleBinding },
    ],
    registerRoute,
    installHooks,
  }
}

/* -------------------------------- helpers -------------------------------- */

function normalizeSelection(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const provider = typeof value.provider === 'string' ? value.provider.trim() : ''
  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (provider === '' || model === '') return null
  const selection = { provider, model }
  const effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort.trim() : ''
  if (effort !== '') selection.reasoningEffort = effort
  return selection
}

function sameSelection(left, right) {
  if (left === null || right === null) return left === right
  return left.provider === right.provider && left.model === right.model && (left.reasoningEffort ?? '') === (right.reasoningEffort ?? '')
}

async function readJsonBody(request) {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_CHARS) return null
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function errorResponse(status, code, message) {
  return jsonResponse({ ok: false, error: code, message: String(message ?? code) }, status)
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error) {
  return error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
}
