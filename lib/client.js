"use strict";
window.__ModuleLoader__.load({
    id: 'dsh-workspace-model',
    factory(require) {
        const React = require('react');
        const h = React.createElement;
        const SEP = '\u0000';
        const NS = 'dsh-workspace-model';
        const STATE_URL = 'api/dsh-workspace-model/state?path=';
        const BINDING_URL = 'api/dsh-workspace-model/binding';
        // Surface and ink come from the static palette, not the --dsw-alias-* tokens: skins such as the wallpaper glass plugin
        // turn those aliases translucent and light while text stays white, which made the dialog unreadable.
        const CSS = [
            '.wsm-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;pointer-events:auto}',
            '.wsm-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1)}',
            '.wsm-dialog{--wsm-bg:var(--dsw-static-neutral-bluish-00);--wsm-ink:var(--dsw-static-neutral-bluish-1000);--wsm-sub:var(--dsw-static-neutral-bluish-700);--wsm-line:rgba(0,0,0,.12)}',
            'body[data-ds-dark-theme] .wsm-dialog{--wsm-bg:var(--dsw-static-neutral-bluish-850);--wsm-ink:var(--dsw-static-neutral-bluish-50);--wsm-sub:var(--dsw-static-neutral-bluish-300);--wsm-line:rgba(255,255,255,.16)}',
            '.wsm-dialog{position:relative;display:flex;flex-direction:column;gap:12px;width:min(420px,calc(100% - 48px));padding:20px 24px;border-radius:var(--dsw-radius-panel);background:var(--wsm-bg);box-shadow:var(--dsw-elevation-prominent);color:var(--wsm-ink);outline:none}',
            '.wsm-dialog h2{margin:0;font-size:16px;font-weight:500}',
            '.wsm-note{font-size:12px;line-height:16px;color:var(--wsm-sub);overflow-wrap:anywhere}',
            '.wsm-dialog label{display:flex;flex-direction:column;gap:4px;font-size:12px}',
            '.wsm-dialog select{height:32px;padding:0 8px;font:inherit;color:inherit;background:transparent;border:1px solid var(--wsm-line);border-radius:var(--dsw-radius-md)}',
            '.wsm-error{color:var(--dsw-alias-state-error-primary);font-size:12px}',
            '.wsm-footer{display:flex;justify-content:flex-end;gap:8px}',
            '.wsm-footer button{height:28px;padding:0 12px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;cursor:pointer}',
            '.wsm-footer button:disabled{opacity:.4;cursor:not-allowed}',
            '.wsm-footer .wsm-primary{background:var(--wsm-ink);color:var(--wsm-bg)}',
        ].join('');
        const EN = {
            'menu.title': 'Workspace model…',
            'menu.bound': 'Workspace model: {provider}/{model}',
            'dialog.title': 'Workspace model',
            'dialog.model': 'Model',
            'dialog.effort': 'Reasoning effort',
            'dialog.auto': 'Auto',
            'dialog.followDefault': 'Follow the global default',
            'dialog.inherited': 'No model is set here; sessions inherit the one set on {path}.',
            'dialog.stale': 'The saved model ({model}) is no longer available. Choose another model or follow the global default.',
            'dialog.unavailable': '{model} (unavailable)',
            'dialog.unavailableEffort': '{effort} (unavailable)',
            'dialog.loading': 'Loading models…',
            'dialog.empty': 'No models are available.',
            'dialog.addProvider': 'Add a provider in Settings → Models.',
            'dialog.failures': 'Could not list models for {names}.',
            'dialog.loadFailed': 'Could not load models: {reason}',
            'dialog.saveFailed': 'Could not save: {reason}',
            'dialog.cancel': 'Cancel',
            'dialog.save': 'Save',
            'dialog.saving': 'Saving…',
            'error.invalidPath': 'The workspace path is invalid.',
            'error.modelUnavailable': 'That model is no longer available.',
            'error.effortUnavailable': 'That reasoning effort is not available for the model.',
            'error.providerTimeout': 'The provider did not answer in time. Try again.',
            'error.bindingsUnreadable': 'The bindings file bindings.json could not be read. Fix or remove it, then reopen this dialog.',
            'error.modelInfoUnavailable': 'The model information could not be read. Try again.',
            'error.internal': 'The server could not complete the request.',
        };
        const JA = {
            'menu.title': 'ワークスペースモデル…',
            'menu.bound': 'ワークスペースモデル: {provider}/{model}',
            'dialog.title': 'ワークスペースモデル',
            'dialog.model': 'モデル',
            'dialog.effort': '推論の強さ',
            'dialog.auto': '自動',
            'dialog.followDefault': '全体の既定に従う',
            'dialog.inherited': 'ここにはモデルを設定していない。{path}の設定を引き継ぐ。',
            'dialog.stale': '保存済みのモデル（{model}）は使えなくなっている。別のモデルを選ぶか、全体の既定に従うを選んで保存する。',
            'dialog.unavailable': '{model}（使用不可）',
            'dialog.unavailableEffort': '{effort}（使用不可）',
            'dialog.loading': 'モデルを読み込み中…',
            'dialog.empty': '使えるモデルがない。',
            'dialog.addProvider': '設定の「モデル」でプロバイダーを追加する。',
            'dialog.failures': '{names}のモデル一覧を取得できなかった。',
            'dialog.loadFailed': 'モデルを読み込めなかった: {reason}',
            'dialog.saveFailed': '保存できなかった: {reason}',
            'dialog.cancel': 'キャンセル',
            'dialog.save': '保存',
            'dialog.saving': '保存中…',
            'error.invalidPath': 'ワークスペースのパスが正しくない。',
            'error.modelUnavailable': 'そのモデルは使えなくなっている。',
            'error.effortUnavailable': 'その推論の強さはこのモデルで使えない。',
            'error.providerTimeout': 'プロバイダーが時間内に応答しなかった。もう一度試す。',
            'error.bindingsUnreadable': '割り当てファイルbindings.jsonを読めなかった。直すか削除してから、このダイアログを開き直す。',
            'error.modelInfoUnavailable': 'モデル情報を取得できなかった。もう一度試す。',
            'error.internal': 'サーバーが処理を完了できなかった。',
        };
        const ERROR_KEYS = {
            'invalid-path': 'error.invalidPath',
            'model-unavailable': 'error.modelUnavailable',
            'effort-unavailable': 'error.effortUnavailable',
            'provider-timeout': 'error.providerTimeout',
            'bindings-unreadable': 'error.bindingsUnreadable',
            'model-info-unavailable': 'error.modelInfoUnavailable',
            'internal-error': 'error.internal',
        };
        const fill = (template, params) => template.replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match));
        let t = (key, params) => fill(EN[key] ?? key, params);
        class HttpError extends Error {
            status;
            body;
            constructor(status, body) {
                super('HTTP ' + status);
                this.status = status;
                this.body = body;
            }
        }
        /** Read the body once, without assuming it is JSON: a proxy error page must show its status, not a parse error. */
        async function request(url, init = {}) {
            const res = await fetch(url, init);
            const text = await res.text();
            let body = null;
            if (text) {
                try {
                    body = JSON.parse(text);
                }
                catch { }
            }
            if (!res.ok || body?.ok === false)
                throw new HttpError(res.status, body);
            if (!body)
                throw new HttpError(res.status, null);
            return body;
        }
        function errorText(error) {
            if (error instanceof HttpError) {
                const code = error.body?.error;
                if (typeof code === 'string' && ERROR_KEYS[code])
                    return t(ERROR_KEYS[code]);
                if (typeof error.body?.message === 'string' && error.body.message)
                    return error.body.message;
                return 'HTTP ' + error.status;
            }
            return error instanceof Error ? error.message : String(error);
        }
        /** Outline folder with a sparkle, drawn like the neighbouring menu icons: 16px, currentColor. */
        function ModelIcon() {
            const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' };
            return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true }, h('path', { ...stroke, d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.2 1.5h5.2A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z' }), h('path', { d: 'M8 6.6l.7 1.7 1.7.7-1.7.7L8 11.4l-.7-1.7L5.6 9l1.7-.7z', fill: 'currentColor' }));
        }
        // The menu action opens the dialog by setting this path; the overlay component subscribes to it.
        let target = null;
        let lastFocus = null;
        let menuFocus = null;
        let returnFocus = null;
        const listeners = new Set();
        const open = (path) => {
            if (path !== null && target === null) {
                const active = document.activeElement;
                // Prefer what was focused before the menu opened: the menu item itself is unmounted by now.
                const back = lastFocus?.isConnected ? lastFocus : menuFocus ?? active;
                returnFocus = back && typeof back.focus === 'function' ? back : null;
                menuFocus = null;
            }
            target = path;
            listeners.forEach((listener) => listener());
        };
        const subscribe = (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        };
        const findModel = (groups, choice) => {
            const [provider, model] = choice.split(SEP);
            return groups.find((g) => g.id === provider)?.models.find((m) => m.id === model);
        };
        const focusable = (root) => root
            ? [...root.querySelectorAll('button,select,input,textarea,a[href],[tabindex]')].filter((element) => element.getAttribute('tabindex') !== '-1' && !element.hasAttribute('disabled'))
            : [];
        function Body({ path }) {
            const [state, setState] = React.useState(null);
            const [choice, setChoice] = React.useState('');
            const [effort, setEffort] = React.useState('');
            const [initial, setInitial] = React.useState({
                choice: '',
                effort: '',
            });
            const [error, setError] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            const dialog = React.useRef(null);
            const select = React.useRef(null);
            const previous = React.useRef(returnFocus);
            const saving = React.useRef(null);
            React.useEffect(() => {
                let alive = true;
                const controller = new AbortController();
                (async () => {
                    try {
                        const body = await request(STATE_URL + encodeURIComponent(path), {
                            credentials: 'same-origin',
                            signal: controller.signal,
                        });
                        if (!alive)
                            return;
                        const effective = body.binding ?? body.inherited?.binding ?? null;
                        const nextChoice = effective ? effective.provider + SEP + effective.model : '';
                        const nextEffort = effective?.reasoningEffort ?? '';
                        setState(body);
                        setChoice(nextChoice);
                        setEffort(nextEffort);
                        setInitial({ choice: nextChoice, effort: nextEffort });
                    }
                    catch (e) {
                        if (!alive || controller.signal.aborted)
                            return;
                        setError(t('dialog.loadFailed', { reason: errorText(e) }));
                    }
                })();
                return () => {
                    alive = false;
                    controller.abort();
                };
            }, [path]);
            React.useEffect(() => () => saving.current?.abort(), []);
            React.useEffect(() => {
                dialog.current?.focus();
                const onKeyDown = (event) => {
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        open(null);
                        return;
                    }
                    if (event.key !== 'Tab')
                        return;
                    const items = focusable(dialog.current);
                    if (!items.length) {
                        event.preventDefault();
                        return;
                    }
                    const active = document.activeElement;
                    if (!dialog.current?.contains(active)) {
                        event.preventDefault();
                        items[0].focus();
                    }
                    else if (event.shiftKey && (active === items[0] || active === dialog.current)) {
                        event.preventDefault();
                        items[items.length - 1].focus();
                    }
                    else if (!event.shiftKey && (active === items[items.length - 1] || active === dialog.current)) {
                        event.preventDefault();
                        items[0].focus();
                    }
                };
                document.addEventListener('keydown', onKeyDown);
                return () => {
                    document.removeEventListener('keydown', onKeyDown);
                    const back = previous.current;
                    if (back?.isConnected)
                        back.focus();
                };
            }, []);
            // The select appears only after the state arrives; move focus to it unless the user already moved elsewhere.
            React.useEffect(() => {
                if (state && document.activeElement === dialog.current)
                    select.current?.focus();
            }, [state]);
            const groups = state?.groups ?? [];
            const failures = state?.failures ?? [];
            const inherited = state?.inherited ?? null;
            const effective = state?.binding ?? inherited?.binding ?? null;
            const effectiveChoice = effective ? effective.provider + SEP + effective.model : '';
            const chosenStale = !!choice && !findModel(groups, choice);
            const unavailable = !!effective && !findModel(groups, effectiveChoice);
            const modelChanged = choice !== initial.choice;
            const dirty = modelChanged || effort !== initial.effort;
            // A missing model only becomes savable by choosing another one; changing its effort alone would post a value the user did not pick.
            const blocked = !state || busy || (chosenStale && !modelChanged) || (!!inherited && (!dirty || choice === ''));
            const efforts = findModel(groups, choice)?.efforts ?? [];
            async function save() {
                if (blocked)
                    return;
                saving.current?.abort();
                const controller = new AbortController();
                saving.current = controller;
                setBusy(true);
                setError('');
                const [provider, model] = choice.split(SEP);
                const selection = choice ? { provider, model, ...(effort ? { reasoningEffort: effort } : {}) } : null;
                try {
                    await request(BINDING_URL, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ path, selection }),
                        signal: controller.signal,
                    });
                    if (controller.signal.aborted)
                        return;
                    saving.current = null;
                    open(null);
                }
                catch (e) {
                    if (controller.signal.aborted)
                        return;
                    setBusy(false);
                    setError(t('dialog.saveFailed', { reason: errorText(e) }));
                }
            }
            return h('div', { className: 'wsm-root' }, h('style', null, CSS), h('div', { className: 'wsm-mask', onClick: () => open(null) }), h('div', {
                ref: dialog,
                className: 'wsm-dialog',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': t('dialog.title'),
                tabIndex: -1,
            }, h('h2', null, t('dialog.title')), h('div', { className: 'wsm-note' }, path), inherited &&
                h('div', { className: 'wsm-note', role: 'status', 'data-wsm': 'inherited' }, t('dialog.inherited', { path: inherited.path })), unavailable &&
                !inherited &&
                h('div', { className: 'wsm-note', role: 'status', 'data-wsm': 'stale' }, t('dialog.stale', { model: effective.provider + '/' + effective.model })), !state && !error && h('div', { className: 'wsm-note', role: 'status' }, t('dialog.loading')), state &&
                h('label', null, t('dialog.model'), h('select', {
                    ref: select,
                    value: choice,
                    onChange: (e) => {
                        setChoice(e.target.value);
                        setEffort('');
                    },
                }, 
                // An inherited binding cannot be cleared from here: removing this workspace's (absent) entry would not stop the ancestor.
                !inherited && h('option', { value: '' }, t('dialog.followDefault')), ...groups.map((g) => h('optgroup', { key: g.id, label: g.name }, ...g.models.map((m) => h('option', { key: m.id, value: g.id + SEP + m.id }, m.name)))), unavailable &&
                    h('option', { value: effectiveChoice }, t('dialog.unavailable', { model: effective.provider + '/' + effective.model })))), state &&
                (efforts.length > 0 || effort) &&
                h('label', null, t('dialog.effort'), h('select', { value: effort, onChange: (e) => setEffort(e.target.value) }, h('option', { value: '' }, t('dialog.auto')), ...efforts.map((x) => h('option', { key: x.id, value: x.id }, x.name)), effort && !efforts.some((x) => x.id === effort) && h('option', { value: effort }, t('dialog.unavailableEffort', { effort })))), state &&
                groups.length === 0 &&
                h('div', { className: 'wsm-note', role: 'status' }, t('dialog.empty') + (failures.length === 0 ? ' ' + t('dialog.addProvider') : '')), state &&
                failures.length > 0 &&
                h('div', { className: 'wsm-note', role: 'status', 'data-wsm': 'failures' }, t('dialog.failures', { names: failures.map((failure) => failure.name).join(', ') })), error && h('div', { className: 'wsm-error', role: 'alert' }, error), h('div', { className: 'wsm-footer' }, h('button', { type: 'button', onClick: () => open(null) }, t('dialog.cancel')), h('button', { type: 'button', className: 'wsm-primary', disabled: blocked, onClick: save }, busy ? t('dialog.saving') : t('dialog.save')))));
        }
        function Dialog() {
            const path = React.useSyncExternalStore(subscribe, () => target);
            return path === null ? null : h(Body, { key: path, path });
        }
        return {
            inject: ['slots', 'contextMenus'],
            apply(ctx) {
                target = null;
                lastFocus = null;
                menuFocus = null;
                returnFocus = null;
                t = (key, params) => fill(EN[key] ?? key, params);
                const locale = ctx.get?.('locale');
                if (locale) {
                    ctx.effect(() => locale.register(NS, { zh: EN, en: EN, ja: JA }), 'dsh-workspace-model: locale');
                    const bound = locale.bind(NS);
                    t = (key, params) => {
                        try {
                            const value = bound(key, params);
                            return value === key && EN[key] ? fill(EN[key], params) : value;
                        }
                        catch {
                            return fill(EN[key] ?? key, params);
                        }
                    };
                }
                // Remember the control that opened the menu so closing the dialog can return focus to it,
                // after the menu item that carried the action is gone.
                ctx.effect(() => {
                    const onFocusIn = (event) => {
                        const element = event.target;
                        if (!element || element === document.body || typeof element.focus !== 'function')
                            return;
                        if (element.closest('[role="menu"]') || element.closest('.wsm-root'))
                            return;
                        lastFocus = element;
                    };
                    document.addEventListener('focusin', onFocusIn);
                    return () => document.removeEventListener('focusin', onFocusIn);
                }, 'dsh-workspace-model: focus memory');
                ctx.effect(() => ctx.contextMenus.register({
                    id: 'workspace-model',
                    target: 'workspace',
                    order: 150,
                    resolve: async (workspace, signal) => {
                        if (!workspace?.path)
                            return [];
                        // This runs before the menu takes focus, so the trigger is still the active element.
                        const active = document.activeElement;
                        menuFocus = active && active !== document.body && typeof active.focus === 'function' ? active : null;
                        let label = t('menu.title');
                        try {
                            const body = await request(STATE_URL + encodeURIComponent(workspace.path) + '&catalog=0', {
                                credentials: 'same-origin',
                                signal,
                            });
                            const binding = body.binding ?? body.inherited?.binding ?? null;
                            if (binding)
                                label = t('menu.bound', { provider: binding.provider, model: binding.model });
                        }
                        catch {
                            // The menu must still open when the binding cannot be read.
                        }
                        return [{ id: 'workspace-model', label, icon: { key: 'workspace-model' }, run: () => open(workspace.path) }];
                    },
                }), 'dsh-workspace-model: workspace menu');
                ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key: 'workspace-model' }, ModelIcon));
                ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'workspace-model', order: 40 }, Dialog));
            },
        };
    },
});
