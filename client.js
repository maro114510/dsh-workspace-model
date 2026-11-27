window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-workspace-model',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-plugin-workspace-model'
    const ROUTE_STATE = 'api/dsh-plugin-workspace-model/state'
    const ROUTE_BINDING = 'api/dsh-plugin-workspace-model/binding'
    const OVERLAY_ID = 'workspace-model'
    const ICON_KEY = 'workspace.model'
    const FOLLOW = ''
    const LABEL_TIMEOUT_MS = 500

    const en = {
      'menu.set': 'Workspace model',
      'menu.current': 'Workspace model: {model}',
      'dialog.title': 'Workspace model',
      'dialog.model': 'Model',
      'dialog.effort': 'Reasoning effort',
      'dialog.follow': 'Follow the global default',
      'dialog.effortAuto': 'Auto (provider default)',
      'dialog.following': 'No workspace model is set; new sessions use the global default ({model}).',
      'dialog.loading': 'Loading models…',
      'dialog.empty': 'No models available. Add a provider in Settings → Models.',
      'dialog.failures': '{count} provider(s) could not list models.',
      'dialog.stale': 'The saved model ({model}) is no longer available. Saving without choosing another model clears it.',
      'dialog.inherited': 'No model is set here; sessions inherit the one set on {path}.',
      'dialog.save': 'Save',
      'dialog.saving': 'Saving…',
      'dialog.close': 'Close',
      'toast.saved': 'Workspace model saved',
      'toast.cleared': 'Workspace model cleared',
      'error.load': 'Could not load the model catalog. Is the plugin host half loaded?',
      'error.save': 'Could not save the workspace model: {reason}',
    }
    const ja = {
      'menu.set': 'ワークスペースのモデル',
      'menu.current': 'ワークスペースのモデル: {model}',
      'dialog.title': 'ワークスペースのモデル',
      'dialog.model': 'モデル',
      'dialog.effort': '推論強度',
      'dialog.follow': '全体の既定に従う',
      'dialog.effortAuto': '自動（プロバイダーの既定）',
      'dialog.following': 'このワークスペースのモデルは未設定で、新しいセッションは全体の既定（{model}）を使う。',
      'dialog.loading': 'モデルを読み込み中…',
      'dialog.empty': '使えるモデルがない。設定の「モデル」でプロバイダーを追加する。',
      'dialog.failures': '{count}件のプロバイダーでモデル一覧を取得できなかった。',
      'dialog.stale': '保存済みのモデル（{model}）は使えなくなっている。別のモデルを選ばずに保存すると解除される。',
      'dialog.inherited': 'ここにはモデルを設定していない。{path}の設定を引き継ぐ。',
      'dialog.save': '保存',
      'dialog.saving': '保存中…',
      'dialog.close': '閉じる',
      'toast.saved': 'ワークスペースのモデルを保存した',
      'toast.cleared': 'ワークスペースのモデルを解除した',
      'error.load': 'モデル一覧を読み込めない。プラグインのホスト側が読み込まれているか確認する。',
      'error.save': 'ワークスペースのモデルを保存できなかった: {reason}',
    }

    const CSS = [
      '.wsm-root{pointer-events:auto;position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px}',
      '.wsm-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}',
      '.wsm-dialog{position:relative;box-sizing:border-box;display:flex;flex-direction:column;gap:14px;width:min(440px,100%);padding:22px 24px 20px;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);outline:none}',
      '.wsm-title{margin:0;font-size:16px;line-height:24px;font-weight:500}',
      '.wsm-path{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.wsm-field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.wsm-select{box-sizing:border-box;width:100%;height:32px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}',
      '.wsm-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}',
      '.wsm-error{padding:6px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:16px}',
      '.wsm-footer{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}',
      '.wsm-button{height:28px;padding:0 12px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}',
      '.wsm-button:disabled{cursor:not-allowed;opacity:.4}',
      '.wsm-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}',
    ].join('\n')

    function interpolate(t, key, params) {
      const template = t(key)
      return params === undefined ? template : template.replace(/\{(\w+)\}/g, (m, n) => (params[n] === undefined ? m : String(params[n])))
    }

    /** "provider\u0000model" keeps one select value per model. */
    const encode = (provider, model) => provider + '\u0000' + model
    const decode = (value) => {
      const index = value.indexOf('\u0000')
      return { provider: value.slice(0, index), model: value.slice(index + 1) }
    }

    function findModel(catalog, provider, model) {
      for (const group of catalog.groups) {
        if (group.id !== provider) continue
        for (const item of group.models) if (item.id === model) return item
      }
      return undefined
    }

    function createStore() {
      let target = null
      const listeners = new Set()
      return {
        get: () => target,
        open(next) {
          target = next
          listeners.forEach((l) => l())
        },
        close() {
          target = null
          listeners.forEach((l) => l())
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    function DialogView({ store, t, notify }) {
      const target = React.useSyncExternalStore(store.subscribe, store.get)
      if (target === null) return null
      return h(DialogBody, { key: target.path, target, store, t, notify })
    }

    function DialogBody({ target, store, t, notify }) {
      const [state, setState] = React.useState({ status: 'loading', data: null, error: null })
      const [modelValue, setModelValue] = React.useState(FOLLOW)
      const [effort, setEffort] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const panelRef = React.useRef(null)

      React.useEffect(() => {
        const controller = new AbortController()
        fetch(ROUTE_STATE + '?path=' + encodeURIComponent(target.path), { credentials: 'same-origin', signal: controller.signal })
          .then((r) => r.json())
          .then((body) => {
            if (body.ok !== true) throw new Error(body.message ?? 'bad response')
            let stale = null
            if (body.binding !== null) {
              if (findModel(body.catalog, body.binding.provider, body.binding.model) !== undefined) {
                setModelValue(encode(body.binding.provider, body.binding.model))
                setEffort(body.binding.reasoningEffort ?? '')
              } else {
                stale = body.binding.provider + '/' + body.binding.model // keep the select honest: it shows "follow default"
              }
            }
            setState({ status: 'ready', data: body, error: null, stale })
          })
          .catch((error) => {
            if (!controller.signal.aborted) setState({ status: 'failed', data: null, error: t('error.load') + (error?.message ? ' (' + error.message + ')' : '') })
          })
        return () => controller.abort()
      }, [target.path])

      React.useEffect(() => {
        const previous = document.activeElement
        if (panelRef.current !== null) panelRef.current.focus()
        return () => {
          if (previous !== null && typeof previous.focus === 'function') previous.focus()
        }
      }, [])

      // Escape closes the dialog even when focus has left it.
      React.useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape' && !saving) store.close()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [saving])

      const data = state.data
      const selected = data !== null && modelValue !== FOLLOW ? decode(modelValue) : null
      const model = selected !== null ? findModel(data.catalog, selected.provider, selected.model) : undefined
      const efforts = model?.reasoning?.efforts ?? []
      const close = () => store.close()

      async function save() {
        setSaving(true)
        const selection = selected === null ? null : { provider: selected.provider, model: selected.model }
        if (selection !== null && effort !== '' && efforts.some((e) => e.id === effort)) selection.reasoningEffort = effort
        try {
          const response = await fetch(ROUTE_BINDING, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: target.path, selection }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || body === null || body.ok !== true) throw new Error(body?.message ?? 'HTTP ' + response.status)
          notify(t(selection === null ? 'toast.cleared' : 'toast.saved'), true)
          close()
        } catch (error) {
          setSaving(false)
          setState((prev) => ({ ...prev, error: t('error.save', { reason: error?.message ?? String(error) }) }))
        }
      }

      const body = []
      if (state.status === 'loading') body.push(h('div', { className: 'wsm-note', key: 'loading' }, t('dialog.loading')))
      if (state.status === 'ready' && data.catalog.groups.length === 0) body.push(h('div', { className: 'wsm-note', key: 'empty' }, t('dialog.empty')))
      if (state.status === 'ready' && data.catalog.groups.length > 0) {
        body.push(
          h(
            'label',
            { className: 'wsm-field', key: 'model' },
            t('dialog.model'),
            h(
              'select',
              { className: 'wsm-select', value: modelValue, disabled: saving, 'aria-label': t('dialog.model'), onChange: (e) => { setModelValue(e.target.value); setEffort('') } },
              h('option', { value: FOLLOW }, t('dialog.follow')),
              ...data.catalog.groups.map((group) =>
                h('optgroup', { key: group.id, label: group.name }, ...group.models.map((m) => h('option', { key: m.id, value: encode(group.id, m.id) }, m.name))),
              ),
            ),
          ),
        )
        if (efforts.length > 0) {
          body.push(
            h(
              'label',
              { className: 'wsm-field', key: 'effort' },
              t('dialog.effort'),
              h(
                'select',
                { className: 'wsm-select', value: effort, disabled: saving, 'aria-label': t('dialog.effort'), onChange: (e) => setEffort(e.target.value) },
                h('option', { value: '' }, t('dialog.effortAuto')),
                ...efforts.map((e) => h('option', { key: e.id, value: e.id }, e.name)),
              ),
            ),
          )
        }
        if (state.stale) body.push(h('div', { className: 'wsm-note', key: 'stale' }, t('dialog.stale', { model: state.stale })))
        if (data.binding === null && data.inherited !== null && data.inherited !== undefined) {
          body.push(h('div', { className: 'wsm-note', key: 'inherited' }, t('dialog.inherited', { path: data.inherited.path })))
        }
        if (data.binding === null && !data.inherited && data.defaults !== null) {
          const fallback = findModel(data.catalog, data.defaults.provider, data.defaults.model)
          body.push(h('div', { className: 'wsm-note', key: 'following' }, t('dialog.following', { model: fallback?.name ?? data.defaults.provider + '/' + data.defaults.model })))
        }
        if (data.catalog.failures.length > 0) body.push(h('div', { className: 'wsm-note', key: 'failures' }, t('dialog.failures', { count: data.catalog.failures.length })))
      }
      if (state.error !== null) body.push(h('div', { className: 'wsm-error', key: 'error', role: 'alert' }, state.error))

      return h(
        'div',
        { className: 'wsm-root', role: 'presentation' },
        h('style', null, CSS),
        h('div', { className: 'wsm-mask', 'aria-hidden': 'true', onClick: saving ? undefined : close }),
        h(
          'div',
          {
            className: 'wsm-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('dialog.title'),
            tabIndex: -1,
            ref: panelRef,
          },
          h('h2', { className: 'wsm-title' }, t('dialog.title')),
          h('div', { className: 'wsm-path', title: target.path }, target.displayTitle !== '' ? target.displayTitle + ' · ' + target.path : target.path),
          ...body,
          h(
            'div',
            { className: 'wsm-footer' },
            h('button', { type: 'button', className: 'wsm-button', disabled: saving, onClick: close }, t('dialog.close')),
            h('button', { type: 'button', className: 'wsm-button wsm-primary', disabled: saving || state.status !== 'ready', onClick: save }, saving ? t('dialog.saving') : t('dialog.save')),
          ),
        ),
      )
    }

    function ModelIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true },
        h('rect', { x: 3, y: 3, width: 10, height: 10, rx: 2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M6 6.5h4M6 9.5h2.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
      )
    }

    return {
      inject: ['slots', 'locale', 'contextMenus'],
      apply(ctx) {
        const bound = ctx.locale.bind(NS)
        const t = (key, params) => interpolate(bound, key, params)

        ctx.effect(() => ctx.locale.register(NS, { en, ja }), 'dsh-plugin-workspace-model: dictionaries')
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key: ICON_KEY }, ModelIcon))

        const store = createStore()

        ctx.effect(
          () =>
            ctx.contextMenus.register({
              id: 'workspace-model',
              target: 'workspace',
              order: 150,
              resolve: async (target, signal) => {
                if (target === null || typeof target.path !== 'string' || target.path === '') return []
                let label = t('menu.set')
                // The host drops a menu entry whose resolve() takes over a second, so give up on the label early.
                const controller = new AbortController()
                const timer = setTimeout(() => controller.abort(), LABEL_TIMEOUT_MS)
                signal?.addEventListener('abort', () => controller.abort())
                try {
                  const response = await fetch(ROUTE_STATE + '?catalog=0&path=' + encodeURIComponent(target.path), { credentials: 'same-origin', signal: controller.signal })
                  const body = await response.json().catch(() => null)
                  if (body !== null && body.ok === true && body.binding !== null) {
                    label = t('menu.current', { model: body.binding.provider + ' · ' + body.binding.model })
                  }
                } catch {
                  /* fall back to the plain label; the menu must still open */
                } finally {
                  clearTimeout(timer)
                }
                return [
                  {
                    id: 'workspace-model',
                    label,
                    icon: { key: ICON_KEY },
                    run: () => store.open({ path: target.path, displayTitle: typeof target.displayTitle === 'string' ? target.displayTitle : '' }),
                  },
                ]
              },
            }),
          'dsh-plugin-workspace-model: workspace menu',
        )

        const Dialog = function WorkspaceModelDialog() {
          return h(DialogView, {
            store,
            t,
            notify: (text, success) => {
              try {
                ctx.contextMenus.notify?.(text, success)
              } catch {
                /* a failed toast does not affect the saved result */
              }
            },
          })
        }
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: OVERLAY_ID, order: 40, locale: NS }, Dialog))
      },
    }
  },
})
