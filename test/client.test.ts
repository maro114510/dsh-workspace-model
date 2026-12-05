import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' })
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
const ready = { ok: true, binding: null, groups }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

type Options = {
  state?: any
  menu?: any
  save?: any
  locale?: 'en' | 'ja' | null
  path?: string
}

async function mount(options: Options = {}) {
  const calls: { url: string; init: any }[] = []
  const dictionaries: Record<string, Record<string, string>> = {}
  const active = options.locale ?? 'en'
  const locale =
    active === null
      ? undefined
      : {
          register(_ns: string, dicts: Record<string, Record<string, string>>) {
            Object.assign(dictionaries, dicts)
            return () => {}
          },
          bind() {
            return (key: string, params?: Record<string, unknown>) => {
              const dict = dictionaries[active] ?? dictionaries.en ?? {}
              const template = dict[key] ?? dictionaries.en?.[key] ?? key
              return template.replace(/\{(\w+)\}/g, (match, name: string) =>
                params && name in params ? String(params[name]) : match,
              )
            }
          },
        }
  let menu: any
  let Overlay: any
  const icons: Record<string, unknown> = {}
  plugin.apply({
    effect: (fn: () => unknown) => fn(),
    get: (name: string) => (name === 'locale' ? locale : undefined),
    contextMenus: { register: (def: any) => ((menu = def), () => {}) },
    slots: {
      inject: (_n: string, cb: () => void) => cb(),
      register: (m: any, c: unknown) => (m.name === 'contextMenu.icon' ? (icons[m.key] = c) : (Overlay = c)),
    },
  })
  const respond = async (value: any) => {
    const resolved = await (typeof value === 'function' ? value() : value)
    return resolved instanceof Response ? resolved : json(resolved)
  }
  ;(globalThis as any).fetch = async (url: string, init: any = {}) => {
    calls.push({ url, init })
    if (init.method === 'POST') return respond(options.save ?? { ok: true })
    if (url.includes('catalog=0')) return respond(options.menu ?? { ok: true, binding: null, groups: [] })
    return respond(options.state ?? ready)
  }
  const container = document.getElementById('app')!
  const root = createRoot(container)
  await act(async () => root.render(React.createElement(Overlay)))
  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }
  const open = async (path = options.path ?? '/work/a') => {
    const [item] = await menu.resolve({ path })
    await act(async () => item.run())
    await flush()
  }
  const selects = () => [...container.querySelectorAll('select')] as HTMLSelectElement[]
  const saveButton = () => container.querySelector('.wsm-primary') as HTMLButtonElement
  const cancelButton = () => container.querySelector('.wsm-footer button') as HTMLButtonElement
  const choose = (select: HTMLSelectElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, value)
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
    })
  const pressDocument = (key: string) =>
    act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })
  const posts = () => calls.filter((call) => call.init.method === 'POST')
  const close = () => act(async () => root.unmount())
  return { icons, calls, container, menu, selects, saveButton, cancelButton, choose, press, pressDocument, posts, open, flush, close }
}

test('the workspace menu offers one entry, and only for a workspace with a path', async () => {
  const env = await mount()
  assert.equal(env.menu.target, 'workspace')
  assert.deepEqual(await env.menu.resolve(null), [])
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model…')
  assert.equal(typeof env.icons[item.icon.key], 'function', 'the menu item points at a registered icon')
  await env.close()
})

test('the menu shows the saved provider and model without loading the catalog', async () => {
  const env = await mount({ menu: { ok: true, binding: { provider: 'p2', model: 'm3' }, groups: [] } })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model: p2/m3')
  const state = env.calls.find((call) => call.url.includes('catalog=0'))!
  assert.match(state.url, /catalog=0/)
  await env.close()
})

test('the menu keeps its plain label when no binding is set', async () => {
  const env = await mount()
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model…')
  await env.close()
})

test('choosing a model and an effort posts them for the workspace and closes the dialog', async () => {
  const env = await mount()
  await env.open()
  assert.equal(env.selects().length, 1)
  await env.choose(env.selects()[0], 'p2\u0000m3')
  assert.equal(env.selects().length, 2)
  await env.choose(env.selects()[1], 'high')
  await act(async () => env.saveButton().click())
  await env.flush()
  const post = env.posts()[0]
  assert.deepEqual(JSON.parse(post.init.body), { path: '/work/a', selection: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } })
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  await env.close()
})

test('an existing binding is preselected, and following the default clears it', async () => {
  const env = await mount({ state: { ...ready, binding: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } } })
  await env.open()
  assert.equal(env.selects()[0].value, 'p2\u0000m3')
  assert.equal(env.selects()[1].value, 'high')
  await env.choose(env.selects()[0], '')
  await act(async () => env.saveButton().click())
  await env.flush()
  assert.deepEqual(JSON.parse(env.posts()[0].init.body), { path: '/work/a', selection: null })
  await env.close()
})

test('a saved binding that left the catalog stays selected and cannot be saved unchanged', async () => {
  const env = await mount({ state: { ...ready, binding: { provider: 'gone', model: 'zzz', reasoningEffort: 'high' } } })
  await env.open()
  assert.equal(env.selects()[0].value, 'gone\u0000zzz')
  assert.match(env.selects()[0].selectedOptions[0].textContent!, /unavailable/)
  assert.equal(env.selects()[1].value, 'high', 'the saved effort stays')
  assert.equal(env.saveButton().disabled, true)
  await act(async () => env.saveButton().click())
  assert.equal(env.posts().length, 0)
  await env.choose(env.selects()[1], '')
  assert.equal(env.saveButton().disabled, true, 'an effort-only change does not make a missing model savable')
  await env.choose(env.selects()[0], '')
  assert.equal(env.saveButton().disabled, false)
  await act(async () => env.saveButton().click())
  await env.flush()
  assert.equal(env.posts().length, 1)
  assert.deepEqual(JSON.parse(env.posts()[0].init.body), { path: '/work/a', selection: null })
  await env.close()
})

test('an inherited binding is shown with its ancestor and needs an explicit change to save', async () => {
  const env = await mount({
    state: {
      ...ready,
      binding: null,
      inherited: { path: '/work/a', binding: { provider: 'p2', model: 'm3', reasoningEffort: 'high' } },
    },
  })
  await env.open()
  const note = env.container.querySelector('[data-wsm=inherited]')!
  assert.match(note.textContent!, /\/work\/a/)
  assert.equal(note.getAttribute('role'), 'status')
  assert.equal(env.selects()[0].value, 'p2\u0000m3')
  assert.equal([...env.selects()[0].options].some((option) => option.value === ''), false, 'an inherited binding cannot be cleared here')
  assert.equal(env.selects()[1].value, 'high')
  assert.equal(env.saveButton().disabled, true)
  await env.choose(env.selects()[0], 'p1\u0000m1')
  assert.equal(env.saveButton().disabled, false)
  await env.close()
})

test('a workspace with its own binding shows no inherited note', async () => {
  const env = await mount({ state: { ...ready, binding: { provider: 'p2', model: 'm3' } } })
  await env.open()
  assert.equal(env.container.querySelector('[data-wsm=inherited]'), null)
  await env.close()
})

test('a stored effort stays visible and is submitted when the model lists no efforts', async () => {
  const env = await mount({
    state: {
      ...ready,
      binding: { provider: 'p2', model: 'm3', reasoningEffort: 'high' },
      groups: [{ id: 'p2', name: 'P2', models: [{ id: 'm3', name: 'M3', efforts: [] }] }],
    },
  })
  await env.open()
  assert.equal(env.selects().length, 2)
  assert.equal(env.selects()[1].value, 'high')
  assert.match(env.selects()[1].selectedOptions[0].textContent!, /high/)
  await act(async () => env.saveButton().click())
  await env.flush()
  assert.deepEqual(JSON.parse(env.posts()[0].init.body).selection, { provider: 'p2', model: 'm3', reasoningEffort: 'high' })
  await env.close()
})

test('an empty catalog says so and names the providers that failed', async () => {
  const env = await mount({
    state: { ok: true, binding: null, groups: [groups[0]], failures: [{ id: 'p2', name: 'P2', reason: 'timeout' }] },
  })
  await env.open()
  assert.match(env.container.textContent!, /Could not list models for P2/)
  assert.doesNotMatch(env.container.textContent!, /No models are available/)
  assert.equal(env.container.querySelector('[data-wsm=failures]')!.getAttribute('role'), 'status')
  await env.close()
})

test('when every provider failed, the name-them note replaces the add-provider advice', async () => {
  const env = await mount({ state: { ok: true, binding: null, groups: [], failures: [{ id: 'p1', name: 'P1', reason: 'error' }] } })
  await env.open()
  assert.match(env.container.textContent!, /No models are available/)
  assert.match(env.container.textContent!, /Could not list models for P1/)
  assert.doesNotMatch(env.container.textContent!, /Add a provider/)
  await env.close()
})

test('an empty catalog without failures shows the no-models notice', async () => {
  const env = await mount({ state: { ok: true, binding: null, groups: [] } })
  await env.open()
  assert.match(env.container.textContent!, /No models are available/)
  await env.close()
})

test('a non-JSON error response shows its status instead of a parse error', async () => {
  const env = await mount({ state: new Response('<html>bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }) })
  await env.open()
  const alert = env.container.querySelector('[role=alert]')!
  assert.match(alert.textContent!, /HTTP 502/)
  assert.doesNotMatch(alert.textContent!, /JSON/)
  await env.close()
})

test('while the catalog is loading, a loading note is shown, focus stays in the dialog, and Save is disabled', async () => {
  const env = await mount({ state: new Promise(() => {}) })
  await env.open()
  assert.match(env.container.querySelector('[role=status]')!.textContent!, /Loading models/)
  assert.equal(env.selects().length, 0)
  assert.equal(env.saveButton().disabled, true)
  const dialog = env.container.querySelector('[role=dialog]')!
  assert.ok(dialog.contains(document.activeElement))
  await env.close()
})

test('a catalog load failure names the bindings file and disables Save', async () => {
  const env = await mount({ state: json({ ok: false, error: 'bindings-unreadable' }, 500) })
  await env.open()
  assert.match(env.container.querySelector('[role=alert]')!.textContent!, /bindings\.json/)
  assert.equal(env.saveButton().disabled, true)
  await env.close()
})

test('each known save error is shown as a sentence, and an unknown code stays raw', async () => {
  const cases: [string, RegExp][] = [
    ['invalid-path', /workspace path is invalid/i],
    ['model-unavailable', /no longer available/i],
    ['effort-unavailable', /reasoning effort is not available/i],
    ['provider-timeout', /did not answer in time/i],
    ['bindings-unreadable', /bindings\.json/],
    ['model-info-unavailable', /model information could not be read/i],
    ['internal-error', /could not complete the request/i],
    ['weird-code', /weird-code/],
  ]
  for (const [code, expected] of cases) {
    const env = await mount({ save: json({ ok: false, error: code, message: code }, 400) })
    await env.open()
    await env.choose(env.selects()[0], 'p1\u0000m1')
    await act(async () => env.saveButton().click())
    await env.flush()
    assert.match(env.container.querySelector('[role=alert]')!.textContent!, expected, code)
    await env.close()
  }
})

test('a non-JSON save failure shows its status', async () => {
  const env = await mount({ save: new Response('<html>bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }) })
  await env.open()
  await env.choose(env.selects()[0], 'p1\u0000m1')
  await act(async () => env.saveButton().click())
  await env.flush()
  assert.match(env.container.querySelector('[role=alert]')!.textContent!, /HTTP 502/)
  await env.close()
})

test('Escape closes the dialog, focus moves into it, Tab cycles, and focus returns to the opener', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  const env = await mount()
  await env.open()
  assert.equal(document.activeElement, env.selects()[0], 'the first select takes focus')
  const last = env.saveButton()
  last.focus()
  await env.press('Tab')
  assert.equal(document.activeElement, env.selects()[0])
  env.selects()[0].focus()
  await env.press('Tab', { shiftKey: true })
  assert.equal(document.activeElement, last)
  await env.pressDocument('Escape')
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  assert.equal(document.activeElement, opener)
  opener.remove()
  await env.close()
})

test('focus returns to the menu trigger even when a menu item had focus when the dialog opened', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  const env = await mount()
  opener.focus()
  opener.blur()
  const [item] = await env.menu.resolve({ path: '/work/a' })
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  const menuItem = document.createElement('button')
  menu.append(menuItem)
  document.body.append(menu)
  menuItem.focus()
  await act(async () => item.run())
  await env.flush()
  await env.pressDocument('Escape')
  assert.equal(env.container.querySelector('[role=dialog]'), null)
  assert.equal(document.activeElement, opener)
  opener.remove()
  menu.remove()
  await env.close()
})

test('closing the dialog aborts a pending save, and its late response does not close a new dialog', async () => {
  let resolveSave: (value: Response) => void = () => {}
  const pendingSave = new Promise<Response>((resolve) => (resolveSave = resolve))
  const env = await mount({ save: pendingSave })
  await env.open('/work/a')
  await env.choose(env.selects()[0], 'p1\u0000m1')
  await act(async () => env.saveButton().click())
  const post = env.posts()[0]
  assert.ok(post.init.signal instanceof AbortSignal)
  assert.equal(post.init.signal.aborted, false)
  await act(async () => env.cancelButton().click())
  assert.equal(post.init.signal.aborted, true)
  await env.open('/work/b')
  assert.ok(env.container.querySelector('[role=dialog]'))
  await act(async () => {
    resolveSave(json({ ok: true }))
    await new Promise((r) => setTimeout(r, 0))
  })
  assert.ok(env.container.querySelector('[role=dialog]'), 'the late save does not close the new dialog')
  await env.close()
})

test('closing the dialog aborts the state request that is still in flight', async () => {
  const env = await mount({ state: new Promise(() => {}) })
  await env.open()
  const call = env.calls.find((c) => !c.init.method && !c.url.includes('catalog=0'))!
  assert.ok(call.init.signal instanceof AbortSignal)
  assert.equal(call.init.signal.aborted, false)
  await env.close()
  assert.equal(call.init.signal.aborted, true)
})

test('without a locale service the English text renders', async () => {
  const env = await mount({ locale: null, menu: { ok: true, binding: { provider: 'p2', model: 'm3' }, groups: [] } })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'Workspace model: p2/m3')
  await env.open()
  assert.equal(env.container.querySelector('[role=dialog] h2')!.textContent, 'Workspace model')
  await env.close()
})

test('with Japanese active the menu and the dialog render in Japanese', async () => {
  const env = await mount({ locale: 'ja', menu: { ok: true, binding: { provider: 'p2', model: 'm3' }, groups: [] } })
  const [item] = await env.menu.resolve({ path: '/work/a' })
  assert.equal(item.label, 'ワークスペースモデル: p2/m3')
  await env.open()
  assert.equal(env.container.querySelector('[role=dialog] h2')!.textContent, 'ワークスペースモデル')
  await env.close()
})
