import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'

const ROOT_A = '/work/a'
const ROOT_B = '/work/b'
const DEFAULT = { provider: 'p1', model: 'm1' }
const BOUND = { provider: 'p2', model: 'm3', reasoningEffort: 'high' }

/** Minimal fake of the host context the plugin touches. */
async function setup({ preset } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'wsm-'))
  if (preset !== undefined) await writeFile(join(dataDir, 'bindings.json'), preset)
  const listeners = {}
  const routes = {}
  const agents = []
  const services = {
    llm: {
      listProviders: () => [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }],
      listModels: async (id) =>
        id === 'p1' ? [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2' }] : [{ id: 'm3', name: 'M3' }],
      resolveModelInfo: async (_provider, model) =>
        model === 'm3' ? { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } } : {},
    },
    agentDefaultModel: { currentSelection: () => DEFAULT },
    // Exact match only, like the real registry: sub-directories and worktrees are not registered.
    workspaceRegistry: { resolveByPath: async (p) => (p === ROOT_A || p === ROOT_B ? { id: p, path: p } : undefined), list: () => [] },
    agents: { list: () => agents, turnBoundaryOf: (s) => s.boundary ?? { openTurnStartSeq: null, lastTurn: 0 } },
    connection: { fetch: { register: (route) => { routes[route.path] = route; return () => delete routes[route.path] } } },
  }
  const scope = {
    get: (name) => services[name],
    on: (name, fn) => { listeners[name] = fn; return () => delete listeners[name] },
    effect: (fn) => { fn() },
    inject: (_deps, cb) => cb(scope),
  }
  apply(scope, { dataDir })
  const get = (query) => routes['/api/dsh-plugin-workspace-model/state'].fetch(new Request('http://x/api/dsh-plugin-workspace-model/state?' + query))
  const post = (body) => routes['/api/dsh-plugin-workspace-model/binding'].fetch(new Request('http://x/api/dsh-plugin-workspace-model/binding', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }))
  return { dataDir, listeners, routes, agents, services, get, post }
}

function fakeAgent(cwd, { header = {}, boundary, current } = {}) {
  const selected = []
  return {
    selected,
    session: { header: { cwd, ...header }, boundary },
    model: { current: () => current, select: (s) => selected.push(s) },
  }
}

const created = (env, agent, source = 'startup') => env.listeners['agent/created']({ agent, source })

test('applies the bound model to a blank top-level session in that workspace', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const agent = fakeAgent(ROOT_A + '/sub')
  await created(env, agent)
  assert.deepEqual(agent.selected, [BOUND])
})

test('leaves sessions in other workspaces and unbound workspaces alone', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const other = fakeAgent(ROOT_B)
  await created(env, other)
  assert.deepEqual(other.selected, [])
})

test('does not touch a session that already has history', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const agent = fakeAgent(ROOT_A, { boundary: { openTurnStartSeq: null, lastTurn: 3 } })
  await created(env, agent)
  assert.deepEqual(agent.selected, [])
})

test('does not touch subagent or forked sessions', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  for (const header of [{ origin: 'subagent' }, { parentSession: 's0' }, { isSeeded: true }]) {
    const agent = fakeAgent(ROOT_A, { header })
    await created(env, agent)
    assert.deepEqual(agent.selected, [], JSON.stringify(header))
  }
})

test('respects an explicit route unless the session is resumed', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const explicit = fakeAgent(ROOT_A, { current: { provider: 'p1', model: 'm2' } })
  await created(env, explicit)
  assert.deepEqual(explicit.selected, [])
  const resumed = fakeAgent(ROOT_A, { current: { provider: 'p1', model: 'm2' } })
  await created(env, resumed, 'resume')
  assert.deepEqual(resumed.selected, [BOUND])
})

test('POST persists the binding and GET returns it', async () => {
  const env = await setup()
  const res = await env.post({ path: ROOT_A, selection: BOUND })
  assert.equal(res.status, 200)
  const file = JSON.parse(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'))
  assert.deepEqual(file.bindings[ROOT_A], { provider: 'p2', model: 'm3', reasoningEffort: 'high' })
  const state = await (await env.get('path=' + encodeURIComponent(ROOT_A))).json()
  assert.deepEqual(state.binding, BOUND)
  assert.deepEqual(state.defaults, DEFAULT)
  assert.equal(state.catalog.groups.length, 2)
  assert.deepEqual(state.catalog.groups[1].models[0].reasoning.efforts.map((e) => e.id), ['low', 'high'])
})

test('a new instance reloads bindings from disk', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const again = await setup({ preset: await readFile(join(env.dataDir, 'bindings.json'), 'utf8') })
  const agent = fakeAgent(ROOT_A)
  await created(again, agent)
  assert.deepEqual(agent.selected, [BOUND])
})

test('POST null clears the binding', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  const res = await env.post({ path: ROOT_A, selection: null })
  assert.equal(res.status, 200)
  const agent = fakeAgent(ROOT_A)
  await created(env, agent)
  assert.deepEqual(agent.selected, [])
})

test('rejects relative paths, bad bodies, and unavailable selections', async () => {
  const env = await setup()
  assert.equal((await env.post({ path: 'rel', selection: BOUND })).status, 400)
  assert.equal((await env.post('not json')).status, 400)
  assert.equal((await env.get('path=rel')).status, 400)
  const cases = [
    [{ provider: 'nope', model: 'm1' }, 'provider-unavailable'],
    [{ provider: 'p1', model: 'zzz' }, 'model-unavailable'],
    [{ provider: 'p1', model: 'm1', reasoningEffort: 'high' }, 'effort-unavailable'],
    [{ provider: 'p2', model: 'm3', reasoningEffort: 'ultra' }, 'effort-unavailable'],
    [{ provider: 'p1' }, 'invalid-selection'],
  ]
  for (const [selection, code] of cases) {
    const res = await env.post({ path: ROOT_A, selection })
    assert.equal(res.status, 400, code)
    assert.equal((await res.json()).error, code)
  }
})

test('saving retargets blank live sessions of the workspace only', async () => {
  const env = await setup()
  const blank = fakeAgent(ROOT_A)
  const started = fakeAgent(ROOT_A, { boundary: { openTurnStartSeq: 4, lastTurn: 0 } })
  const elsewhere = fakeAgent(ROOT_B)
  env.agents.push(blank, started, elsewhere)
  const body = await (await env.post({ path: ROOT_A, selection: BOUND })).json()
  assert.equal(body.applied, 1)
  assert.deepEqual(blank.selected, [BOUND])
  assert.deepEqual(started.selected, [])
  assert.deepEqual(elsewhere.selected, [])
})

test('a corrupt bindings file behaves as empty and saving still works', async () => {
  const env = await setup({ preset: '{oops' })
  const agent = fakeAgent(ROOT_A)
  await created(env, agent)
  assert.deepEqual(agent.selected, [])
  assert.equal((await env.post({ path: ROOT_A, selection: BOUND })).status, 200)
})

test('a symlinked path and its real path share one binding', async () => {
  const base = await mkdtemp(join(tmpdir(), 'wsm-link-'))
  const real = join(base, 'real')
  const link = join(base, 'link')
  await mkdir(real)
  await symlink(real, link)
  const env = await setup()
  env.services.workspaceRegistry.resolveByPath = async () => undefined
  const { realpath } = await import('node:fs/promises')
  const canonicalReal = await realpath(real)
  await env.post({ path: link, selection: BOUND })
  const agent = fakeAgent(canonicalReal)
  await created(env, agent)
  assert.deepEqual(agent.selected, [BOUND])
  const state = await (await env.get('path=' + encodeURIComponent(real))).json()
  assert.equal(state.path, canonicalReal)
})

test('concurrent saves for different workspaces both survive', async () => {
  const env = await setup()
  await Promise.all([
    env.post({ path: ROOT_A, selection: BOUND }),
    env.post({ path: ROOT_B, selection: { provider: 'p1', model: 'm2' } }),
  ])
  const file = JSON.parse(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'))
  assert.deepEqual(Object.keys(file.bindings).sort(), [ROOT_A, ROOT_B])
})

test('sub-directories and worktrees inherit the nearest bound ancestor', async () => {
  const env = await setup()
  await env.post({ path: ROOT_A, selection: BOUND })
  for (const cwd of [ROOT_A + '/.agents/worktrees/feat/x', ROOT_A + '/pkg/deep']) {
    const agent = fakeAgent(cwd)
    await created(env, agent)
    assert.deepEqual(agent.selected, [BOUND], cwd)
  }
  const sibling = fakeAgent('/work/ab')
  await created(env, sibling)
  assert.deepEqual(sibling.selected, [], 'a path that merely shares a string prefix must not match')
  const state = await (await env.get('path=' + encodeURIComponent(ROOT_A + '/pkg'))).json()
  assert.equal(state.binding, null)
  assert.deepEqual(state.inherited, { path: ROOT_A, ...BOUND })
})

test('a binding closer to the session wins over an ancestor binding', async () => {
  const env = await setup()
  const near = { provider: 'p1', model: 'm2' }
  await env.post({ path: ROOT_A, selection: BOUND })
  await env.post({ path: ROOT_A + '/pkg', selection: near })
  const agent = fakeAgent(ROOT_A + '/pkg/deep')
  await created(env, agent)
  assert.deepEqual(agent.selected, [near])
})

test('saving at a workspace retargets blank sessions of its worktrees too', async () => {
  const env = await setup()
  const inWorktree = fakeAgent(ROOT_A + '/.agents/worktrees/x')
  env.agents.push(inWorktree)
  await env.post({ path: ROOT_A, selection: BOUND })
  assert.deepEqual(inWorktree.selected, [BOUND])
})

test('an unparsable bindings file is moved aside, never silently overwritten', async () => {
  const env = await setup({ preset: '{"bindings": {"/work/a": ' })
  assert.equal((await env.post({ path: ROOT_B, selection: BOUND })).status, 200)
  const names = await readdir(env.dataDir)
  const aside = names.find((n) => n.startsWith('bindings.json.corrupt-'))
  assert.ok(aside, names.join(','))
  assert.equal(await readFile(join(env.dataDir, aside), 'utf8'), '{"bindings": {"/work/a": ')
})

test('an unreadable bindings file fails the save and is left untouched', async () => {
  const env = await setup()
  await mkdir(join(env.dataDir, 'bindings.json'))
  const res = await env.post({ path: ROOT_A, selection: BOUND })
  assert.equal(res.status, 500)
  const agent = fakeAgent(ROOT_A)
  await created(env, agent)
  assert.deepEqual(agent.selected, [])
  assert.deepEqual(await readdir(join(env.dataDir, 'bindings.json')), [])
})

test('a first-load race between a read and a save keeps every binding', async () => {
  const env = await setup({ preset: JSON.stringify({ version: 1, bindings: { [ROOT_B]: { provider: 'p1', model: 'm2' } } }) })
  await Promise.all([env.get('path=' + encodeURIComponent(ROOT_A)), env.post({ path: ROOT_A, selection: BOUND })])
  const state = await (await env.get('path=' + encodeURIComponent(ROOT_B) + '&catalog=0')).json()
  assert.deepEqual(state.binding, { provider: 'p1', model: 'm2' })
  const file = JSON.parse(await readFile(join(env.dataDir, 'bindings.json'), 'utf8'))
  assert.deepEqual(Object.keys(file.bindings).sort(), [ROOT_A, ROOT_B])
})

test('a stale binding is not applied, but a healthy one still is', async () => {
  const stale = JSON.stringify({ version: 1, bindings: { [ROOT_A]: { provider: 'gone', model: 'zzz' }, [ROOT_B]: BOUND } })
  const env = await setup({ preset: stale })
  const a = fakeAgent(ROOT_A)
  const b = fakeAgent(ROOT_B)
  await created(env, a)
  await created(env, b)
  assert.deepEqual(a.selected, [])
  assert.deepEqual(b.selected, [BOUND])
})

test('HEAD returns headers without a body', async () => {
  const env = await setup()
  const res = await env.routes['/api/dsh-plugin-workspace-model/state'].fetch(new Request('http://x/s?path=' + encodeURIComponent(ROOT_A), { method: 'HEAD' }))
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '')
})
