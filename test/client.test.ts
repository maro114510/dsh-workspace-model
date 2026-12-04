import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const dom = new JSDOM('<!doctype html><div id="app"></div>', { pretendToBeVisual: true })
;(globalThis as any).window = dom.window
;(globalThis as any).document = dom.window.document
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
after(() => dom.window.close())

let factory: any
;(window as any).__ModuleLoader__ = { load: (m: any) => (factory = m.factory) }
await import('../lib/client.js')
const plugin = factory((name: string) => (assert.equal(name, 'react'), React))

const groups = [
  { id: 'p1', name: 'P1', models: [{ id: 'm1', name: 'M1', efforts: [] }] },
  { id: 'p2', name: 'P2', models: [{ id: 'm3', name: 'M3', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] }] },
]

async function mount(state: object, save: { ok: boolean; body: object } = { ok: true, body: { ok: true } }) {
  const calls: { url: string; init: any }[] = []
  let menu: any
  let Overlay: any
  const icons: Record<string, unknown> = {}
  plugin.apply({
    effect: (fn: () => unknown) => fn(),
    contextMenus: { register: (def: any) => ((menu = def), () => {}) },
    slots: { inject: (_n: string, cb: () => void) => cb(), register: (m: any, c: unknown) => (m.name === 'contextMenu.icon' ? (icons[m.key] = c) : (Overlay = c)) },
  })
  ;(globalThis as any).fetch = async (url: string, init: any = {}) => {
    calls.push({ url, init })
    const r = init.method === 'POST' ? save : { ok: true, body: state }
    return { ok: r.ok, status: r.ok ? 200 : 500, json: async () => r.body }
  }
  const container = document.getElementById('app')!
  const root = createRoot(container)
  await act(async () => root.render(React.createElement(Overlay)))
  const [item] = await menu.resolve({ path: '/work/a' })
  await act(async () => item.run())
  await act(async () => new Promise((r) => setTimeout(r, 0)))
  const selects = () => [...container.querySelectorAll('select')]
  const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text)!
  const choose = (select: HTMLSelectElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, value)
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  return { icons, calls, container, menu, selects, button, choose, close: () => act(async () => root.unmount()) }
}

const ready = { ok: true, binding: null, groups }

test('the workspace menu offers one entry, and only for a workspace with a path', async () => {
  const env = await mount(ready)
  assert.equal(env.menu.target, 'workspace')
  assert.deepEqual(await env.menu.resolve(null), [])
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model…')
  assert.equal(typeof env.icons[item.icon.key], 'function', 'the menu item points at a registered icon')
  await env.close()
})

test('choosing a model and an effort posts them for the workspace and closes the dialog', async () => {
  const env = await mount(ready)
  assert.equal(env.selects().length, 1)
  await env.choose(env.selects()[0], 'p2\u0000m3')
  assert.equal(env.selects().length, 2)
  await env.choose(env.selects()[1], 'high')
  await act(async () => env.button('Save').click())
  await act(async () => new Promise((r) => setTimeout(r, 0)))
  const post = env.calls.find((c) => c.init.method === 'POST')!
  assert.deepEqual(JSON.parse(post.init.body), { path: '/work/a', selection: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } })
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  await env.close()
})

test('an existing binding is preselected, and following the default clears it', async () => {
  const env = await mount({ ...ready, binding: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } })
  assert.equal(env.selects()[0].value, 'p2\u0000m3')
  assert.equal(env.selects()[1].value, 'high')
  await env.choose(env.selects()[0], '')
  await act(async () => env.button('Save').click())
  await act(async () => new Promise((r) => setTimeout(r, 0)))
  assert.deepEqual(JSON.parse(env.calls.find((c) => c.init.method === 'POST')!.init.body), { path: '/work/a', selection: null })
  await env.close()
})

test('a binding whose model left the catalog is shown as following the default', async () => {
  const env = await mount({ ...ready, binding: { provider: 'gone', model: 'zzz' } })
  assert.equal(env.selects()[0].value, '')
  await env.close()
})

test('a failed save keeps the dialog open and shows the reason', async () => {
  const env = await mount(ready, { ok: false, body: { ok: false, message: 'boom' } })
  await env.choose(env.selects()[0], 'p1\u0000m1')
  await act(async () => env.button('Save').click())
  await act(async () => new Promise((r) => setTimeout(r, 0)))
  assert.match(env.container.querySelector('[role=alert]')!.textContent!, /boom/)
  assert.equal(env.button('Save').disabled, false)
  await env.close()
})

test('a catalog load failure shows an error and disables Save', async () => {
  const env = await mount({ ok: false, message: 'offline' })
  assert.match(env.container.querySelector('[role=alert]')!.textContent!, /offline/)
  assert.equal(env.button('Save').disabled, true)
  await env.close()
})

test('while the catalog is loading, a loading note is shown and Save stays disabled', async () => {
  const env = await mount(new Promise(() => {}))
  assert.match(env.container.querySelector('[role=status]')!.textContent!, /Loading models/)
  assert.equal(env.selects().length, 0)
  assert.equal(env.button('Save').disabled, true)
  await env.close()
})
