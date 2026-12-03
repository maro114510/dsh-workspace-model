import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const dom = new JSDOM('<!doctype html><div id="app"></div>', { pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
after(() => dom.window.close())

let factory
window.__ModuleLoader__ = { load: (mod) => { factory = mod.factory } }
await import('../client.js')
const plugin = factory((name) => {
  assert.equal(name, 'react')
  return React
})

const CATALOG = {
  groups: [
    { id: 'p1', name: 'P1', models: [{ id: 'm1', name: 'M1' }] },
    { id: 'p2', name: 'P2', models: [{ id: 'm3', name: 'M3', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }] },
  ],
  failures: [],
}

/** Mounts the plugin against a fake client context and a scripted fetch. */
async function mount({ state, save = { ok: true } } = {}) {
  const calls = []
  const toasts = []
  const registered = { menus: [], overlays: [], dictionaries: [] }
  const dictionaryFor = (ns) => (key) => registered.dictionaries[0]?.en[key] ?? key
  const ctx = {
    effect: (fn) => fn(),
    locale: { bind: dictionaryFor, register: (_ns, dict) => { registered.dictionaries.push(dict) } },
    slots: { inject: (_name, cb) => cb(), register: (meta, component) => { if (meta.name === 'shell.overlay') registered.overlays.push(component) } },
    contextMenus: { register: (def) => { registered.menus.push(def); return () => {} }, notify: (text, ok) => toasts.push([text, ok]) },
  }
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    const isSave = init.method === 'POST'
    const payload = isSave ? save : state
    if (payload instanceof Error) throw payload
    return { ok: payload.ok !== false, status: payload.ok === false ? 500 : 200, json: async () => payload.body ?? payload }
  }
  plugin.apply(ctx)
  const container = document.getElementById('app')
  const root = createRoot(container)
  await act(async () => { root.render(React.createElement(registered.overlays[0])) })
  return { calls, toasts, registered, container, root, menu: registered.menus[0] }
}

const ready = { ok: true, path: '/work/a', binding: null, defaults: { provider: 'p1', model: 'm1' }, catalog: CATALOG }
const selects = (container) => [...container.querySelectorAll('select')]
const button = (container, text) => [...container.querySelectorAll('button')].find((b) => b.textContent === text)
async function change(select, value) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set
    setter.call(select, value)
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
}
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

test('registers a workspace menu entry, and the label reflects the binding', async () => {
  const env = await mount({ state: { ok: true, binding: null } })
  assert.equal(env.menu.target, 'workspace')
  assert.deepEqual((await env.menu.resolve(null)), [])
  const [plain] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(plain.label, 'Workspace model')
  assert.match(env.calls.at(-1).url, /catalog=0&path=%2Fwork%2Fa/)
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, binding: { provider: 'p2', model: 'm3' } }) })
  const [bound] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(bound.label, 'Workspace model: p2 · m3')
  globalThis.fetch = async () => { throw new Error('down') }
  assert.equal((await env.menu.resolve({ path: '/work/a' }))[0].label, 'Workspace model')
  await act(async () => env.root.unmount())
})

test('choosing a model and effort saves them, toasts, and closes', async () => {
  const env = await mount({ state: ready })
  const [item] = await env.menu.resolve({ path: '/work/a', displayTitle: 'A' })
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  await act(async () => item.run())
  await flush()
  const [modelSelect] = selects(env.container)
  assert.equal(selects(env.container).length, 1)
  await change(modelSelect, 'p2\u0000m3')
  assert.equal(selects(env.container).length, 2)
  await change(selects(env.container)[1], 'high')
  await act(async () => button(env.container, 'Save').click())
  await flush()
  const post = env.calls.find((c) => c.init.method === 'POST')
  assert.deepEqual(JSON.parse(post.init.body), { path: '/work/a', selection: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } })
  assert.deepEqual(env.toasts, [['Workspace model saved', true]])
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  await act(async () => env.root.unmount())
})

test('an existing binding is preselected and "follow default" clears it', async () => {
  const bound = { ...ready, binding: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } }
  const env = await mount({ state: bound })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await flush()
  assert.equal(selects(env.container)[0].value, 'p2\u0000m3')
  assert.equal(selects(env.container)[1].value, 'high')
  await change(selects(env.container)[0], '')
  await act(async () => button(env.container, 'Save').click())
  await flush()
  const post = env.calls.find((c) => c.init.method === 'POST')
  assert.deepEqual(JSON.parse(post.init.body), { path: '/work/a', selection: null })
  assert.deepEqual(env.toasts, [['Workspace model cleared', true]])
  await act(async () => env.root.unmount())
})

test('a failed save keeps the dialog open and shows the reason', async () => {
  const env = await mount({ state: ready, save: { ok: false, body: { ok: false, message: 'boom' } } })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await flush()
  await change(selects(env.container)[0], 'p1\u0000m1')
  await act(async () => button(env.container, 'Save').click())
  await flush()
  assert.match(env.container.querySelector('[role=alert]').textContent, /boom/)
  assert.ok(env.container.querySelector('[role=dialog]'))
  assert.equal(button(env.container, 'Save').disabled, false)
  await act(async () => env.root.unmount())
})

test('a catalog load failure shows an error and disables Save', async () => {
  const env = await mount({ state: new Error('offline') })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model')
  await act(async () => item.run())
  await flush()
  assert.ok(env.container.querySelector('[role=dialog]'))
  assert.match(env.container.querySelector('[role=alert]').textContent, /Could not load the model catalog/)
  assert.equal(button(env.container, 'Save').disabled, true)
  await act(async () => env.root.unmount())
})

test('Escape closes the dialog from inside it', async () => {
  const env = await mount({ state: ready })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await flush()
  await act(async () => env.container.querySelector('[role=dialog]').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  await act(async () => env.root.unmount())
})
test('the menu entry still appears when the label lookup hangs', async () => {
  const env = await mount({ state: ready })
  globalThis.fetch = (url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  const started = Date.now()
  const [item] = await env.menu.resolve({ path: '/work/a' }, new AbortController().signal)
  assert.equal(item.label, 'Workspace model')
  assert.ok(Date.now() - started < 900, 'must answer before the host drops the entry at 1000 ms')
  await act(async () => env.root.unmount())
})

test('a binding whose model left the catalog shows "follow default" and a warning', async () => {
  const env = await mount({ state: { ...ready, binding: { provider: 'gone', model: 'zzz' } } })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await flush()
  assert.equal(selects(env.container)[0].value, '')
  assert.match(env.container.textContent, /gone\/zzz/)
  await act(async () => env.root.unmount())
})

test('an inherited binding is explained', async () => {
  const env = await mount({ state: { ...ready, inherited: { path: '/work/root', provider: 'p2', model: 'm3' } } })
  const [item] = await env.menu.resolve({ path: '/work/root/wt' })
  await act(async () => item.run())
  await flush()
  assert.match(env.container.textContent, /\/work\/root/)
  await act(async () => env.root.unmount())
})

test('Escape closes the dialog even when focus is outside it, and focus returns to the opener', async () => {
  const env = await mount({ state: ready })
  const opener = document.createElement('button')
  document.body.appendChild(opener)
  opener.focus()
  const [item] = await env.menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await flush()
  assert.ok(env.container.querySelector('[role=dialog]'))
  await act(async () => document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  assert.equal(document.activeElement, opener)
  await act(async () => env.root.unmount())
})
