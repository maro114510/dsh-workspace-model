"use strict";
window.__ModuleLoader__.load({
    id: 'dsh-workspace-model',
    factory(require) {
        const React = require('react');
        const h = React.createElement;
        const SEP = '\u0000';
        // Surface and ink come from the static palette, not the --dsw-alias-* tokens: skins such as the wallpaper glass plugin
        // turn those aliases translucent and light while text stays white, which made the dialog unreadable.
        const CSS = [
            '.wsm-root{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;pointer-events:auto}',
            '.wsm-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1)}',
            '.wsm-dialog{--wsm-bg:var(--dsw-static-neutral-bluish-00);--wsm-ink:var(--dsw-static-neutral-bluish-1000);--wsm-sub:var(--dsw-static-neutral-bluish-700);--wsm-line:rgba(0,0,0,.12)}',
            'body[data-ds-dark-theme] .wsm-dialog{--wsm-bg:var(--dsw-static-neutral-bluish-850);--wsm-ink:var(--dsw-static-neutral-bluish-50);--wsm-sub:var(--dsw-static-neutral-bluish-300);--wsm-line:rgba(255,255,255,.16)}',
            '.wsm-dialog{position:relative;display:flex;flex-direction:column;gap:12px;width:min(420px,calc(100% - 48px));padding:20px 24px;border-radius:var(--dsw-radius-panel);background:var(--wsm-bg);box-shadow:var(--dsw-elevation-prominent);color:var(--wsm-ink)}',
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
        /** Outline folder with a sparkle, drawn like the neighbouring menu icons: 16px, currentColor. */
        function ModelIcon() {
            const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinejoin: 'round' };
            return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true }, h('path', { ...stroke, d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.2 1.5h5.2A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z' }), h('path', { d: 'M8 6.6l.7 1.7 1.7.7-1.7.7L8 11.4l-.7-1.7L5.6 9l1.7-.7z', fill: 'currentColor' }));
        }
        // The menu action opens the dialog by setting this path; the overlay component subscribes to it.
        let target = null;
        const listeners = new Set();
        const open = (path) => {
            target = path;
            listeners.forEach((listener) => listener());
        };
        const subscribe = (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        };
        function Body({ path }) {
            const [state, setState] = React.useState(null);
            const [choice, setChoice] = React.useState('');
            const [effort, setEffort] = React.useState('');
            const [error, setError] = React.useState('');
            const [busy, setBusy] = React.useState(false);
            React.useEffect(() => {
                fetch('api/dsh-workspace-model/state?path=' + encodeURIComponent(path), { credentials: 'same-origin' })
                    .then((r) => r.json())
                    .then((s) => {
                    if (!s.ok)
                        throw new Error(s.message);
                    setState(s);
                    const b = s.binding;
                    // A saved model that left the catalog is shown as "follow default" rather than a blank select.
                    if (b && s.groups.some((g) => g.id === b.provider && g.models.some((m) => m.id === b.model))) {
                        setChoice(b.provider + SEP + b.model);
                        setEffort(b.reasoningEffort ?? '');
                    }
                })
                    .catch((e) => setError('Could not load models: ' + e.message));
            }, [path]);
            const [provider, model] = choice.split(SEP);
            const efforts = state?.groups.find((g) => g.id === provider)?.models.find((m) => m.id === model)?.efforts ?? [];
            async function save() {
                setBusy(true);
                const selection = choice ? { provider, model, ...(effort ? { reasoningEffort: effort } : {}) } : null;
                try {
                    const res = await fetch('api/dsh-workspace-model/binding', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ path, selection }),
                    });
                    const body = await res.json().catch(() => ({}));
                    if (!res.ok)
                        throw new Error(body.message ?? 'HTTP ' + res.status);
                    open(null);
                }
                catch (e) {
                    setBusy(false);
                    setError('Could not save: ' + e.message);
                }
            }
            return h('div', { className: 'wsm-root' }, h('style', null, CSS), h('div', { className: 'wsm-mask', onClick: () => open(null) }), h('div', { className: 'wsm-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Workspace model' }, h('h2', null, 'Workspace model'), h('div', { className: 'wsm-note' }, path), !state && !error && h('div', { className: 'wsm-note', role: 'status' }, 'Loading models…'), state &&
                h('label', null, 'Model', h('select', { value: choice, onChange: (e) => (setChoice(e.target.value), setEffort('')) }, h('option', { value: '' }, 'Follow the global default'), ...state.groups.map((g) => h('optgroup', { key: g.id, label: g.name }, ...g.models.map((m) => h('option', { key: m.id, value: g.id + SEP + m.id }, m.name)))))), efforts.length > 0 &&
                h('label', null, 'Reasoning effort', h('select', { value: effort, onChange: (e) => setEffort(e.target.value) }, h('option', { value: '' }, 'Auto'), ...efforts.map((x) => h('option', { key: x.id, value: x.id }, x.name)))), error && h('div', { className: 'wsm-error', role: 'alert' }, error), h('div', { className: 'wsm-footer' }, h('button', { type: 'button', onClick: () => open(null) }, 'Cancel'), h('button', { type: 'button', className: 'wsm-primary', disabled: busy || !state, onClick: save }, 'Save'))));
        }
        function Dialog() {
            const path = React.useSyncExternalStore(subscribe, () => target);
            return path === null ? null : h(Body, { key: path, path });
        }
        return {
            inject: ['slots', 'contextMenus'],
            apply(ctx) {
                ctx.effect(() => ctx.contextMenus.register({
                    id: 'workspace-model',
                    target: 'workspace',
                    order: 150,
                    resolve: async (t) => t?.path ? [{ id: 'workspace-model', label: 'Workspace model…', icon: { key: 'workspace-model' }, run: () => open(t.path) }] : [],
                }), 'dsh-workspace-model: workspace menu');
                ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key: 'workspace-model' }, ModelIcon));
                ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'workspace-model', order: 40 }, Dialog));
            },
        };
    },
});
