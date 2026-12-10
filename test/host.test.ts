import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { apply } from '../lib/index.js'

const A = '/work/a'
const B = '/work/b'
const DEFAULT = { provider: 'p1', model: 'm1' }
const BOUND = { provider: 'p2', model: 'm3', reasoningEffort: 'high' }

async function setup(preset?: string, edit?: (services: Record<string, any>) => void) {
  const dataDir = await mkdtemp(join(tmpdir(), 'wsm-'))
  if (preset !== undefined) await writeFile(join(dataDir, 'bindings.json'), preset)
  const listeners: Record<string, (p: any) => Promise<void>> = {}
  const routes: Record<string, any> = {}
  const live: any[] = []
  const services: Record<string, any> = {
    llm: {
      listProviders: () => [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }],
      listModels: async (id: string) => (id === 'p1' ? [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2' }] : [{ id: 'm3', name: 'M3' }]),
      resolveModelInfo: async (_p: string, m: string) => (m === 'm3' ? { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } } : {}),
    },
    agentDefaultModel: { currentSelection: () => DEFAULT },
    // Exact match only, like the real registry: sub-directories and worktrees are not registered.
    workspaceRegistry: { resolveByPath: async (p: string) => (p === A || p === B ? { path: p } : undefined) },
    agents: { turnBoundaryOf: (s: any) => s.boundary ?? { openTurnStartSeq: null, lastTurn: 0 }, list: () => live },
    connection: { fetch: { register: (r: any) => ((routes[r.path] = r), () => {}) } },
  }
  edit?.(services)
  const scope: any = {
    get: (name: string) => services[name],
    on: (name: string, fn: any) => ((listeners[name] = fn), () => {}),
    effect: (fn: () => unknown) => fn(),
    inject: (_deps: string[], cb: (c: any) => void) => cb(scope),
  }
  apply(scope, { dataDir })
  const call = (path: string, init?: RequestInit) => routes[path.split('?')[0]].fetch(new Request('http://x' + path, init))
  return {
    services,
    dataDir,
    emit: (name: string, payload: any = {}) => listeners[name]?.(payload),
    state: (path: string, options: { catalog?: boolean; method?: string } = {}) => {
      const query = new URLSearchParams({ path })
      if (options.catalog === false) query.set('catalog', '0')
      return call('/api/dsh-workspace-model/state?' + query, options.method ? { method: options.method } : undefined).then((r: Response) => r.json())
    },
    head: (path: string) => call('/api/dsh-workspace-model/state?path=' + encodeURIComponent(path), { method: 'HEAD' }),
    save: (body: unknown) => call('/api/dsh-workspace-model/binding', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }) as Promise<Response>,
    /** An already-announced session: it reports the model it holds, the deployment default until one is selected. */
    open: (cwd: string, extra: { header?: object; boundary?: object; current?: object } = {}) => {
      let recorded: unknown
      const selected: unknown[] = []
      const agent = {
        selected,
        session: { header: { cwd, ...extra.header }, boundary: extra.boundary },
        model: { current: () => recorded ?? extra.current ?? DEFAULT, select: (s: unknown) => (selected.push(s), (recorded = s)) },
      }
      live.push(agent)
      return agent
    },
    create: (cwd: string, extra: { header?: object; boundary?: object; current?: object; source?: string } = {}) => {
      const selected: unknown[] = []
      const agent = { session: { header: { cwd, ...extra.header }, boundary: extra.boundary }, model: { current: () => extra.current, select: (s: unknown) => selected.push(s) } }
      return listeners['agent/created']({ agent, source: extra.source ?? 'startup' }).then(() => selected)
    },
  }
}

test('a blank top-level session in a bound workspace starts on the bound model', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A), [BOUND])
})

test('other workspaces and unbound workspaces are left alone', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(B), [])
  assert.deepEqual(await env.create('/work/ab'), [], 'a shared string prefix is not an ancestor')
})

test('sessions with history, subagents, and forks are not touched', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A, { boundary: { openTurnStartSeq: null, lastTurn: 2 } }), [])
  assert.deepEqual(await env.create(A, { boundary: { openTurnStartSeq: 5, lastTurn: 0 } }), [])
  for (const header of [{ origin: 'subagent' }, { parentSession: 's0' }, { isSeeded: true }]) {
    assert.deepEqual(await env.create(A, { header }), [], JSON.stringify(header))
  }
})

test('a model the creator chose explicitly is kept; the deployment default is not explicit', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A, { current: { provider: 'p1', model: 'm2' } }), [])
  assert.deepEqual(await env.create(A, { current: DEFAULT }), [BOUND])
})

test('a resumed blank session receives the current binding even when it records an older model', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A, { current: { provider: 'p1', model: 'm2' }, source: 'resume' }), [BOUND])
})

test('a resumed session with history, a subagent, or a fork receives nothing', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A, { boundary: { openTurnStartSeq: null, lastTurn: 2 }, source: 'resume' }), [])
  for (const header of [{ origin: 'subagent' }, { parentSession: 's0' }, { isSeeded: true }]) {
    assert.deepEqual(await env.create(A, { header, source: 'resume' }), [], JSON.stringify(header))
  }
})

test('a resumed session in an unbound workspace keeps its recorded model', async () => {
  const env = await setup()
  const old = { provider: 'p2', model: 'm3' }
  assert.deepEqual(await env.create(B, { current: old, source: 'resume' }), [])
})

test('a session is not treated as blank when the turn-boundary service is missing', async () => {
  const env = await setup(undefined, (services) => delete services.agents)
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A), [])
  assert.deepEqual(await env.create(A, { source: 'resume' }), [])
})

test('a session receives nothing when the deployment default is unknown', async () => {
  const env = await setup(undefined, (services) => delete services.agentDefaultModel)
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A, { current: DEFAULT }), [])
  assert.deepEqual(await env.create(A), [])
})

test('sub-directories and worktrees inherit the nearest bound ancestor', async () => {
  const env = await setup()
  const near = { provider: 'p1', model: 'm2' }
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(await env.create(A + '/.agents/worktrees/x'), [BOUND])
  await env.save({ path: A + '/pkg', selection: near })
  assert.deepEqual(await env.create(A + '/pkg/deep'), [near])
  assert.deepEqual(await env.create(A + '/other'), [BOUND])
})

test('a stored effort the model no longer lists is dropped and the model is kept', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: { provider: 'p2', model: 'm3', reasoningEffort: 'ultra' } } })
  const env = await setup(preset)
  assert.deepEqual(await env.create(A), [{ provider: 'p2', model: 'm3' }])
  assert.equal(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'), preset)
})

test('a stored model the provider no longer lists falls back to the deployment default', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: { provider: 'p2', model: 'gone' } } })
  const env = await setup(preset)
  assert.deepEqual(await env.create(A), [DEFAULT])
  assert.equal(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'), preset)
})

test('a stored provider that is no longer registered falls back to the deployment default', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: { provider: 'gone', model: 'm1' } } })
  const env = await setup(preset)
  assert.deepEqual(await env.create(A), [DEFAULT])
})

test('a resumed blank session on a stale model moves to the deployment default', async () => {
  const stale = { provider: 'p2', model: 'gone', reasoningEffort: 'high' }
  const env = await setup(JSON.stringify({ version: 1, bindings: { [A]: stale } }))
  assert.deepEqual(await env.create(A, { current: stale, source: 'resume' }), [DEFAULT])
})

test('a stored effort is dropped when the model declares no reasoning efforts', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: { provider: 'p1', model: 'm1', reasoningEffort: 'high' } } })
  const env = await setup(preset)
  assert.deepEqual(await env.create(A), [{ provider: 'p1', model: 'm1' }])
})

test('a stored effort is dropped when the model information cannot be read', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: BOUND } })
  const env = await setup(preset, (services) => {
    services.llm.resolveModelInfo = async () => {
      throw new Error('down')
    }
  })
  const warn = mock.method(console, 'warn', () => {})
  try {
    assert.deepEqual(await env.create(A), [{ provider: 'p2', model: 'm3' }])
  } finally {
    warn.mock.restore()
  }
})

test('a stored binding is not applied when its provider cannot be listed', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: BOUND } })
  const env = await setup(preset, (services) => {
    services.llm.listModels = async () => {
      throw new Error('down')
    }
  })
  const warn = mock.method(console, 'warn', () => {})
  try {
    assert.deepEqual(await env.create(A), [DEFAULT])
  } finally {
    warn.mock.restore()
  }
})

test('a model-list update makes the next session validate against the new list', async () => {
  let models = [{ id: 'm3', name: 'M3' }]
  const env = await setup(JSON.stringify({ version: 1, bindings: { [A]: { provider: 'p2', model: 'm3' } } }), (services) => {
    services.llm.listModels = async () => models
  })
  assert.deepEqual(await env.create(A), [{ provider: 'p2', model: 'm3' }])
  models = []
  await env.emit('llm/models-updated', 'p2')
  assert.deepEqual(await env.create(A), [DEFAULT])
})

test('a saved binding is persisted, reported by state, and reloaded by a new instance', async () => {
  const env = await setup()
  assert.equal((await env.save({ path: A, selection: BOUND })).status, 200)
  const state = await env.state(A)
  assert.deepEqual(state.binding, BOUND)
  assert.deepEqual(state.groups.map((g: any) => g.id), ['p1', 'p2'])
  assert.deepEqual(state.groups[1].models[0].efforts.map((e: any) => e.id), ['low', 'high'])
  const again = await setup(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'))
  assert.deepEqual(await again.create(A), [BOUND])
})

test('saving null clears the binding', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  assert.equal((await env.save({ path: A, selection: null })).status, 200)
  assert.deepEqual(await env.create(A), [])
})

test('invalid paths, bodies, and selections are rejected with 400', async () => {
  const env = await setup()
  assert.equal((await env.save({ path: 'rel', selection: BOUND })).status, 400)
  assert.equal((await env.save('not json')).status, 400)
  const cases: [object, string][] = [
    [{ provider: 'nope', model: 'm1' }, 'model-unavailable'],
    [{ provider: 'p1', model: 'zzz' }, 'model-unavailable'],
    [{ provider: 'p1', model: 'm1', reasoningEffort: 'high' }, 'effort-unavailable'],
    [{ provider: 'p2', model: 'm3', reasoningEffort: 'ultra' }, 'effort-unavailable'],
    [{ provider: 'p1' }, 'model-unavailable'],
  ]
  for (const [selection, error] of cases) {
    const res = await env.save({ path: A, selection })
    assert.equal(res.status, 400, error)
    assert.equal((await res.json()).error, error)
  }
})

test('an unparsable bindings file fails the save and is left untouched', async () => {
  const env = await setup('{"bindings": {"/work/a": ')
  assert.equal((await env.save({ path: A, selection: BOUND })).status, 500)
  assert.equal(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'), '{"bindings": {"/work/a": ')
  assert.deepEqual(await env.create(A), [])
  assert.deepEqual((await readdir(env.dataDir)).sort(), ['bindings.json'])
})

test('concurrent first-load and saves keep every binding', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [B]: { provider: 'p1', model: 'm2' } } })
  const env = await setup(preset)
  await Promise.all([env.state(A), env.save({ path: A, selection: BOUND }), env.save({ path: '/work/c', selection: DEFAULT })])
  const file = JSON.parse(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'))
  assert.deepEqual(Object.keys(file.bindings).sort(), [A, B, '/work/c'])
})

test('the bindings file is cached until the plugin reloads', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  await writeFile(join(env.dataDir, 'bindings.json'), JSON.stringify({ version: 1, bindings: { [B]: DEFAULT } }))
  assert.deepEqual((await env.state(A, { catalog: false })).binding, BOUND)
  assert.deepEqual(await env.create(B), [], 'the replaced file is not read again')
})

test('a symlinked path and its real path share one binding', async () => {
  const base = await mkdtemp(join(tmpdir(), 'wsm-link-'))
  await mkdir(join(base, 'real'))
  await symlink(join(base, 'real'), join(base, 'link'))
  const env = await setup()
  await env.save({ path: join(base, 'link'), selection: BOUND })
  assert.deepEqual(await env.create(await realpath(join(base, 'real'))), [BOUND])
})


/** Resolve when the code under test has reached the operation whose timeout the test advances. */
function deferred() {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

test('providers are listed in parallel', async () => {
  const env = await setup()
  env.services.llm.listModels = (id: string) => new Promise((ok) => setTimeout(() => ok([{ id: 'm' + id, name: id }]), 100))
  const began = Date.now()
  assert.equal((await env.state(A)).groups.length, 2)
  assert.ok(Date.now() - began < 180, 'two 100ms providers take about 100ms, not 200ms')
})

test('a provider that never answers is dropped after the timeout and the others remain', async () => {
  const env = await setup()
  const reached = deferred()
  env.services.llm.listModels = (id: string) => {
    if (id !== 'p1') return Promise.resolve([{ id: 'm3', name: 'M3' }])
    reached.resolve()
    return new Promise(() => {})
  }
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.state(A)
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    const state = await pending
    assert.deepEqual(state.groups.map((g: any) => g.id), ['p2'])
    assert.match(String(warn.mock.calls[0].arguments[0]), /p1 did not list/)
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

/** Records each provider id whose models are listed, so a test can see which providers were asked again. */
function countListings(env: Awaited<ReturnType<typeof setup>>) {
  const asked: string[] = []
  const listModels = env.services.llm.listModels
  env.services.llm.listModels = (id: string) => (asked.push(id), listModels(id))
  return asked
}

test('two consecutive state requests list each provider once', async () => {
  const env = await setup()
  const asked = countListings(env)
  await env.state(A)
  const second = await env.state(A)
  assert.deepEqual(asked, ['p1', 'p2'])
  assert.deepEqual(second.groups.map((g: any) => g.id), ['p1', 'p2'])
})

test('state requests that arrive while the list is being built share that build', async () => {
  const env = await setup()
  const slowListModels = env.services.llm.listModels
  env.services.llm.listModels = (id: string) => new Promise((ok) => setTimeout(() => ok(slowListModels(id)), 50))
  const asked = countListings(env)
  await Promise.all([env.state(A), env.state(B)])
  assert.deepEqual(asked, ['p1', 'p2'])
})

test('after the set of providers changes, the next state request lists the providers again', async () => {
  const env = await setup()
  const asked = countListings(env)
  await env.state(A)
  await env.emit('llm/adapters-updated')
  await env.state(A)
  assert.deepEqual(asked, ['p1', 'p2', 'p1', 'p2'])
})

test('a reused list is kept for 10 minutes and listed again after that', async () => {
  const env = await setup()
  const asked = countListings(env)
  const tenMinutes = 10 * 60_000
  mock.timers.enable({ apis: ['Date'], now: 0 })
  try {
    await env.state(A)
    mock.timers.tick(tenMinutes - 1)
    await env.state(A)
    assert.deepEqual(asked, ['p1', 'p2'], 'still reused just before 10 minutes')
    mock.timers.tick(1)
    await env.state(A)
    assert.deepEqual(asked, ['p1', 'p2', 'p1', 'p2'])
  } finally {
    mock.timers.reset()
  }
})

test('a provider that returned no models or failed is listed again on the next request, while the healthy one is not', async () => {
  const env = await setup()
  const answers: (() => Promise<any[]>)[] = [async () => [], async () => Promise.reject(new Error('down')), async () => [{ id: 'm1', name: 'M1' }]]
  const asked: string[] = []
  env.services.llm.listModels = (id: string) => (asked.push(id), id === 'p1' ? answers.shift()!() : Promise.resolve([{ id: 'm3', name: 'M3' }]))
  const warn = mock.method(console, 'warn', () => {})
  try {
    await env.state(A)
    await env.state(A)
    const third = await env.state(A)
    assert.deepEqual(asked, ['p1', 'p2', 'p1', 'p1'])
    assert.deepEqual(third.groups.map((g: any) => g.id), ['p1', 'p2'])
  } finally {
    warn.mock.restore()
  }
})

test('a provider whose model information failed is listed again instead of cached without its efforts', async () => {
  const env = await setup()
  let down = true
  env.services.llm.resolveModelInfo = async (_provider: string, model: string) => {
    if (model !== 'm3') return {}
    if (down) throw new Error('flaky')
    return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }
  }
  const asked = countListings(env)
  const warn = mock.method(console, 'warn', () => {})
  try {
    // Both lookup attempts fail: the rows are still usable, but empty efforts are not the model's answer.
    const first = await env.state(A)
    assert.deepEqual(first.groups.map((g: any) => g.id), ['p1', 'p2'])
    assert.deepEqual(first.groups[1].models[0].efforts, [])
    down = false
    const second = await env.state(A)
    assert.deepEqual(second.groups[1].models[0].efforts.map((e: any) => e.id), ['low', 'high'])
    assert.deepEqual(asked, ['p1', 'p2', 'p2'], 'only the provider with incomplete information is listed again')
    const third = await env.state(A)
    assert.deepEqual(third.groups[1].models[0].efforts.map((e: any) => e.id), ['low', 'high'])
    assert.deepEqual(asked, ['p1', 'p2', 'p2'], 'the completed listing is reused')
  } finally {
    warn.mock.restore()
  }
})

test('a provider that timed out is listed again on the next request', async () => {
  const env = await setup()
  let hangs = true
  const reached = deferred()
  const asked: string[] = []
  env.services.llm.listModels = (id: string) => {
    asked.push(id)
    if (id === 'p1' && hangs) {
      hangs = false
      reached.resolve()
      return new Promise(() => {})
    }
    return Promise.resolve([{ id: 'm' + id, name: id }])
  }
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.state(A)
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    assert.deepEqual((await pending).groups.map((g: any) => g.id), ['p2'])
    assert.deepEqual((await env.state(A)).groups.map((g: any) => g.id), ['p1', 'p2'])
    assert.deepEqual(asked, ['p1', 'p2', 'p1'])
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

test('a save that follows an open does not list the providers again', async () => {
  const env = await setup()
  const asked = countListings(env)
  await env.state(A)
  assert.equal((await env.save({ path: A, selection: BOUND })).status, 200)
  assert.deepEqual(asked, ['p1', 'p2'])
})

test('saving a binding moves an open blank session of that workspace to it', async () => {
  const env = await setup()
  const session = env.open(A)
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual(session.selected, [BOUND])
})

test('saving a binding leaves sessions with history, subagents, and forks alone', async () => {
  const env = await setup()
  const started = env.open(A, { boundary: { openTurnStartSeq: null, lastTurn: 2 } })
  const running = env.open(A, { boundary: { openTurnStartSeq: 5, lastTurn: 0 } })
  const others = [{ origin: 'subagent' }, { parentSession: 's0' }, { isSeeded: true }].map((header) => env.open(A, { header }))
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual([started, running, ...others].map((s) => s.selected), [[], [], [], [], []])
})

test('saving a binding keeps a model picked in a blank session', async () => {
  const env = await setup()
  const picked = env.open(A, { current: { provider: 'p1', model: 'm2' } })
  const following = env.open(A)
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual([picked.selected, following.selected], [[], [BOUND]])
})

test('rebinding moves a blank session that holds the old binding to the new one', async () => {
  const env = await setup()
  const next = { provider: 'p1', model: 'm2' }
  await env.save({ path: A, selection: BOUND })
  const holding = env.open(A, { current: BOUND })
  await env.save({ path: A, selection: next })
  assert.deepEqual(holding.selected, [next])
})

test('clearing a binding returns only the blank sessions that held it to the deployment default', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  const holding = env.open(A, { current: BOUND })
  const atDefault = env.open(A)
  const picked = env.open(A, { current: { provider: 'p1', model: 'm2' } })
  await env.save({ path: A, selection: null })
  assert.deepEqual([holding.selected, atDefault.selected, picked.selected], [[DEFAULT], [], []])
})

test('clearing a nested binding moves its blank session to the nearest remaining ancestor binding', async () => {
  const env = await setup()
  const near = { provider: 'p1', model: 'm2' }
  await env.save({ path: A, selection: BOUND })
  await env.save({ path: A + '/pkg', selection: near })
  const holding = env.open(A + '/pkg', { current: near })
  await env.save({ path: A + '/pkg', selection: null })
  assert.deepEqual(holding.selected, [BOUND])
})

test('a save reaches sub-directories of the workspace, not other workspaces or a shared prefix', async () => {
  const env = await setup()
  const inside = env.open(A + '/pkg')
  const sharedPrefix = env.open('/work/ab')
  const other = env.open(B)
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual([inside.selected, sharedPrefix.selected, other.selected], [[BOUND], [], []])
})

test('a save leaves a session alone when a nearer binding still applies to it', async () => {
  const env = await setup()
  await env.save({ path: A + '/pkg', selection: { provider: 'p1', model: 'm2' } })
  const nearer = env.open(A + '/pkg')
  const inherits = env.open(A + '/other')
  await env.save({ path: A, selection: BOUND })
  assert.deepEqual([nearer.selected, inherits.selected], [[], [BOUND]])
})

test('a failure while listing live sessions does not fail a save that already persisted the binding', async () => {
  const env = await setup()
  env.services.agents.list = () => {
    throw new Error('closed')
  }
  const warn = mock.method(console, 'warn', () => {})
  try {
    const res = await env.save({ path: A, selection: BOUND })
    assert.equal(res.status, 200)
    assert.deepEqual((await env.state(A, { catalog: false })).binding, BOUND)
    assert.equal(warn.mock.callCount(), 1)
  } finally {
    warn.mock.restore()
  }
})

test('a session that cannot be moved neither fails the save nor blocks the others', async () => {
  const env = await setup()
  const broken = env.open(A)
  broken.model.select = () => {
    throw new Error('closed')
  }
  const fine = env.open(A)
  const warn = mock.method(console, 'warn', () => {})
  try {
    const res = await env.save({ path: A, selection: BOUND })
    assert.equal(res.status, 200)
    assert.deepEqual(fine.selected, [BOUND])
    assert.deepEqual((await env.state(A)).binding, BOUND)
    assert.equal(warn.mock.callCount(), 1)
  } finally {
    warn.mock.restore()
  }
})

test('state reports the nearest inherited binding and keeps an own binding unchanged', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  const inner = A + '/pkg/deep'
  const inherited = await env.state(inner)
  assert.equal(inherited.binding, null)
  assert.deepEqual(inherited.inherited, { path: A, binding: BOUND })
  const own = { provider: 'p1', model: 'm2' }
  await env.save({ path: A + '/pkg', selection: own })
  const state = await env.state(inner)
  assert.deepEqual(state.binding, null)
  assert.deepEqual(state.inherited, { path: A + '/pkg', binding: own })
  const exact = await env.state(A + '/pkg')
  assert.deepEqual(exact.binding, own)
  assert.equal(exact.inherited, undefined)
})

test('a state request without the catalog lists no provider', async () => {
  const env = await setup()
  await env.save({ path: A, selection: BOUND })
  const asked = countListings(env)
  const state = await env.state(A, { catalog: false })
  assert.deepEqual(asked, [])
  assert.deepEqual(state.binding, BOUND)
  assert.deepEqual(state.groups, [])
})

test('a HEAD request lists no provider', async () => {
  const env = await setup()
  const asked = countListings(env)
  const res = await env.head(A)
  assert.equal(res.status, 200)
  assert.equal(res.body, null)
  assert.deepEqual(asked, [])
})

test('state lists a provider that timed out or returned no models', async () => {
  const env = await setup()
  const reached = deferred()
  env.services.llm.listModels = (id: string) => {
    if (id !== 'p1') return Promise.resolve([])
    reached.resolve()
    return new Promise(() => {})
  }
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.state(A)
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    const state = await pending
    assert.deepEqual(state.groups, [])
    assert.deepEqual(state.failures, [
      { id: 'p1', name: 'P1', reason: 'timeout' },
      { id: 'p2', name: 'P2', reason: 'empty' },
    ])
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

test('state lists a provider that failed', async () => {
  const env = await setup()
  env.services.llm.listModels = (id: string) => (id === 'p1' ? Promise.reject(new Error('down')) : Promise.resolve([{ id: 'm3', name: 'M3' }]))
  const warn = mock.method(console, 'warn', () => {})
  try {
    const state = await env.state(A)
    assert.deepEqual(state.groups.map((g: any) => g.id), ['p2'])
    assert.deepEqual(state.failures, [{ id: 'p1', name: 'P1', reason: 'error' }])
  } finally {
    warn.mock.restore()
  }
})

test('a save checks only the provider the user chose', async () => {
  const env = await setup()
  env.services.llm.listModels = (id: string) => (id === 'p1' ? new Promise(() => {}) : Promise.resolve([{ id: 'm3', name: 'M3' }]))
  const asked = countListings(env)
  const res = await env.save({ path: A, selection: BOUND })
  assert.equal(res.status, 200)
  assert.deepEqual(asked, ['p2'])
})

test('a save whose chosen provider times out reports a distinct code', async () => {
  const env = await setup()
  const reached = deferred()
  env.services.llm.listModels = (id: string) => {
    if (id !== 'p2') return Promise.resolve([{ id: 'm1', name: 'M1' }])
    reached.resolve()
    return new Promise(() => {})
  }
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.save({ path: A, selection: BOUND })
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    const res = await pending
    assert.equal(res.status, 504)
    assert.equal((await res.json()).error, 'provider-timeout')
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

test('a one-off model-info failure does not reject a save that carries the stored effort', async () => {
  const env = await setup()
  let failed = false
  const resolve = env.services.llm.resolveModelInfo
  env.services.llm.resolveModelInfo = async (provider: string, model: string) => {
    if (model === 'm3' && !failed) {
      failed = true
      throw new Error('flaky')
    }
    return resolve(provider, model)
  }
  const res = await env.save({ path: A, selection: BOUND })
  assert.equal(res.status, 200)
  assert.deepEqual((await env.state(A, { catalog: false })).binding, BOUND)
})

test('a stored effort survives when model information stays unavailable', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: BOUND } })
  const env = await setup(preset, (services) => {
    services.llm.resolveModelInfo = async () => {
      throw new Error('down')
    }
  })
  const warn = mock.method(console, 'warn', () => {})
  try {
    const res = await env.save({ path: A, selection: BOUND })
    assert.equal(res.status, 200)
  } finally {
    warn.mock.restore()
  }
})

test('a model-info lookup during a save is bounded and does not hang the request', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: BOUND } })
  const reached = deferred()
  let calls = 0
  const env = await setup(preset, (services) => {
    services.llm.resolveModelInfo = async (_provider: string, model: string) => {
      if (model !== 'm3') return {}
      calls++
      if (calls === 1) return {}
      reached.resolve()
      return new Promise(() => {})
    }
  })
  await env.state(A) // cache the provider with an empty effort list for m3
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.save({ path: A, selection: BOUND })
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    const res = await pending
    assert.equal(res.status, 200)
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

test('a stored effort inherited from an ancestor is accepted when model information is unavailable', async () => {
  const preset = JSON.stringify({ version: 1, bindings: { [A]: BOUND } })
  const env = await setup(preset, (services) => {
    services.llm.resolveModelInfo = async () => {
      throw new Error('down')
    }
  })
  const warn = mock.method(console, 'warn', () => {})
  try {
    const res = await env.save({ path: A + '/pkg', selection: BOUND })
    assert.equal(res.status, 200)
    assert.deepEqual((await env.state(A + '/pkg', { catalog: false })).binding, BOUND)
  } finally {
    warn.mock.restore()
  }
})

test('a timed-out provider has its model-info lookups aborted', async () => {
  const env = await setup()
  const reached = deferred()
  const signals: { provider: string; signal?: AbortSignal }[] = []
  env.services.llm.resolveModelInfo = (provider: string, _model: string, signal?: AbortSignal) => {
    signals.push({ provider, signal })
    if (provider !== 'p1') return Promise.resolve({})
    reached.resolve()
    return new Promise(() => {})
  }
  const warn = mock.method(console, 'warn', () => {})
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = env.state(A)
    await reached.promise
    await new Promise((r) => setImmediate(r))
    mock.timers.tick(10_000)
    await pending
    assert.ok(signals.filter((s) => s.provider === 'p1').every((s) => s.signal?.aborted))
    assert.ok(signals.filter((s) => s.provider === 'p2').every((s) => !s.signal?.aborted))
  } finally {
    mock.timers.reset()
    warn.mock.restore()
  }
})

test('a corrupt bindings file is reported with its own code and names the file', async () => {
  const env = await setup('{"bindings": {"/work/a": ')
  const state = await env.state(A)
  assert.equal(state.ok, false)
  assert.equal(state.error, 'bindings-unreadable')
  assert.match(state.message, /bindings\.json/)
  const res = await env.save({ path: A, selection: BOUND })
  assert.equal(res.status, 500)
  assert.equal((await res.json()).error, 'bindings-unreadable')
})

test('a bindings file in the released format loads and is preserved when another path is saved', async () => {
  const fixture = await readFile(new URL('./fixtures/bindings-v1.json', import.meta.url), 'utf8')
  const env = await setup(fixture)
  assert.deepEqual((await env.state(A)).binding, BOUND)
  assert.equal((await env.save({ path: '/work/c', selection: DEFAULT })).status, 200)
  const bindings = JSON.parse(await readFile(join(env.dataDir, 'bindings.json'), 'utf8')).bindings
  assert.deepEqual(bindings[A], BOUND)
  assert.deepEqual(bindings['/work/legacy'], { provider: 'p1', model: 'm2' })
})
