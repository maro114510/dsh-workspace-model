/**
 * Host half: stores one model selection per workspace path and applies it to
 * new blank sessions. Only Node built-ins are imported; host services are looked up by name.
 *
 *   GET  /api/dsh-workspace-model/state?path=<abs dir>
 *   POST /api/dsh-workspace-model/binding  { path, selection | null }
 */
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
const ID = 'dsh-workspace-model';
const STATE = '/api/dsh-workspace-model/state';
const BINDING = '/api/dsh-workspace-model/binding';
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status, error, message = error) => json({ ok: false, error, message }, status);
const CATALOG_TIMEOUT_MS = 10_000;
const CATALOG_TTL_MS = 10 * 60_000;
class TimeoutError extends Error {
    name = 'TimeoutError';
}
const within = (work, ms, message, abort) => new Promise((ok, ng) => {
    const timer = setTimeout(() => {
        abort?.abort();
        ng(new TimeoutError(message));
    }, ms);
    work.then(ok, ng).finally(() => clearTimeout(timer));
});
const same = (a, b) => a?.provider === b?.provider && a?.model === b?.model && (a?.reasoningEffort ?? '') === (b?.reasoningEffort ?? '');
function selectionOf(value) {
    const provider = typeof value?.provider === 'string' ? value.provider.trim() : '';
    const model = typeof value?.model === 'string' ? value.model.trim() : '';
    const effort = typeof value?.reasoningEffort === 'string' ? value.reasoningEffort.trim() : '';
    return provider && model ? { provider, model, ...(effort ? { reasoningEffort: effort } : {}) } : null;
}
export function apply(ctx, config = {}) {
    const dir = config.dataDir?.trim() || join(process.env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'workspace-model');
    const file = join(dir, 'bindings.json');
    const warn = (e) => console.warn(`[${ID}] ${e instanceof Error ? e.message : e}`);
    // An unreadable or unparsable file rejects (and is not cached), so a save can never overwrite it.
    let loaded = null;
    const load = () => (loaded ??= readFile(file, 'utf8')
        .then((text) => {
        const table = {};
        for (const [path, value] of Object.entries(JSON.parse(text).bindings ?? {})) {
            const selection = selectionOf(value);
            if (isAbsolute(path) && selection)
                table[path] = selection;
        }
        return table;
    }, (e) => (e.code === 'ENOENT' ? {} : Promise.reject(e)))
        .catch((e) => {
        loaded = null;
        const error = new Error(`The bindings file ${file} could not be read`, { cause: e });
        return Promise.reject(Object.assign(error, { code: 'bindings-unreadable' }));
    }));
    let queue = Promise.resolve();
    const save = (path, selection) => {
        const task = queue.then(async () => {
            const next = { ...(await load()) };
            if (selection)
                next[path] = selection;
            else
                delete next[path];
            await mkdir(dir, { recursive: true });
            const tmp = `${file}.${process.pid}.tmp`;
            await writeFile(tmp, JSON.stringify({ version: 1, bindings: next }, null, 2) + '\n');
            await rename(tmp, file);
            loaded = Promise.resolve(next);
        });
        queue = task.catch(() => { });
        return task;
    };
    /** Registered workspace path if any, with symlinks resolved. */
    async function canonical(path) {
        let p = resolve(path);
        try {
            p = (await ctx.get('workspaceRegistry')?.resolveByPath(path))?.path ?? p;
        }
        catch { }
        return realpath(p).catch(() => p);
    }
    /** The binding on the path or its nearest ancestor, so git worktrees and sub-directories inherit it. */
    const nearestWithPath = (table, dir) => {
        for (let d = dir;; d = dirname(d)) {
            if (table[d])
                return { path: d, binding: table[d] };
            if (dirname(d) === d)
                return null;
        }
    };
    const nearest = (table, dir) => nearestWithPath(table, dir)?.binding ?? null;
    async function find(path) {
        return nearest(await load(), await canonical(path));
    }
    /** DSH reuses an open blank session as the next conversation without announcing it again, so a saved binding has to reach it here. */
    async function retarget(before, after) {
        const fallback = selectionOf(ctx.get('agentDefaultModel')?.currentSelection?.());
        for (const agent of ctx.get('agents')?.list?.() ?? []) {
            try {
                const cwd = agent.session?.header?.cwd;
                if (typeof cwd !== 'string' || !isTopLevel(agent.session) || !isBlank(agent.session))
                    continue;
                const dir = await canonical(cwd);
                const previous = nearest(before, dir);
                const next = nearest(after, dir);
                if (same(previous, next))
                    continue;
                const current = selectionOf(agent.model.current?.());
                const target = next ?? fallback;
                if (!target || same(current, target) || (!same(current, fallback) && !same(current, previous)))
                    continue;
                agent.model.select(target);
            }
            catch (e) {
                warn(e); // the binding is already saved; one unmovable session must not fail the request
            }
        }
    }
    /** Each provider's result is shared by every request, including ones that arrive while it is still being listed. */
    const listed = new Map();
    ctx.effect(() => ctx.on('llm/adapters-updated', () => listed.clear()), ID + ': llm/adapters-updated');
    ctx.effect(() => ctx.on('llm/models-updated', (provider) => listed.delete(provider)), ID + ': llm/models-updated');
    const effortsOf = (info) => (info?.reasoning?.efforts ?? []).map((e) => ({ id: String(e.id), name: String(e.name ?? e.id) }));
    /** A one-off model-info failure must not strip the effort choices that a later save relies on. */
    async function resolveInfo(llm, provider, model, signal) {
        try {
            return await llm.resolveModelInfo(provider, model, signal);
        }
        catch (e) {
            if (signal?.aborted)
                throw e;
            return llm.resolveModelInfo(provider, model, signal);
        }
    }
    /** One provider's listing, bounded and cancellable; a failure is returned rather than hidden from the state. */
    function providerResult(p) {
        const hit = listed.get(p.id);
        if (hit && (hit.until === undefined || Date.now() < hit.until))
            return hit.result;
        const llm = ctx.get('llm');
        const abort = new AbortController();
        const result = within((async () => {
            let complete = true;
            const models = await Promise.all((await llm.listModels(p.id)).map(async (m) => {
                let info;
                try {
                    info = await resolveInfo(llm, p.id, m.id, abort.signal);
                }
                catch (e) {
                    if (abort.signal.aborted)
                        throw e;
                    complete = false;
                    warn(e);
                }
                return { id: m.id, name: m.name ?? m.id, efforts: effortsOf(info) };
            }));
            return models.length ? { group: { id: p.id, name: p.name ?? p.id, models }, complete } : null;
        })(), CATALOG_TIMEOUT_MS, `provider ${p.id} did not list its models in time`, abort).then((built) => built
            ? { group: built.group, ...(built.complete ? {} : { incomplete: true }) }
            : { group: null, failure: { id: p.id, name: p.name ?? p.id, reason: 'empty' } }, (e) => {
            warn(e); // one provider failing must not hide the others
            return { group: null, failure: { id: p.id, name: p.name ?? p.id, reason: e instanceof TimeoutError ? 'timeout' : 'error' } };
        });
        const entry = { result };
        listed.set(p.id, entry);
        result.then((r) => {
            // Usable rows still reach this request, but metadata that missed its one retry must not be
            // remembered for the whole TTL; the next request asks the provider again.
            if (r.failure || r.incomplete) {
                if (listed.get(p.id) === entry)
                    listed.delete(p.id);
            }
            else
                entry.until = Date.now() + CATALOG_TTL_MS;
        });
        return result;
    }
    /** Providers are listed in parallel, each bounded, so one slow or hung provider cannot stall the whole dialog. */
    async function catalog() {
        const providers = ctx.get('llm')?.listProviders?.() ?? [];
        const results = await Promise.all(providers.map(providerResult));
        return {
            groups: results.flatMap((r) => (r.group ? [r.group] : [])),
            failures: results.flatMap((r) => (r.failure ? [r.failure] : [])),
        };
    }
    const isTopLevel = (s) => s?.header && s.header.parentSession === undefined && s.header.origin !== 'subagent' && s.header.isSeeded !== true;
    /** Without a readable boundary the session cannot be shown to be blank, so it is left alone. */
    const isBlank = (s) => {
        const agents = ctx.get('agents');
        if (typeof agents?.turnBoundaryOf !== 'function')
            return false;
        const boundary = agents.turnBoundaryOf(s);
        return !!boundary && boundary.openTurnStartSeq == null && !boundary.lastTurn;
    };
    /** A creator that picked a model other than the deployment default keeps its choice; an unknown default counts as one. */
    const hasExplicitRoute = (agent) => {
        const current = selectionOf(agent.model.current?.());
        const fallback = selectionOf(ctx.get('agentDefaultModel')?.currentSelection?.());
        if (!fallback)
            return true;
        return !!current && !same(current, fallback);
    };
    /**
     * The stored selection as the route currently offers it: an effort the model no longer lists is
     * dropped, and a model or provider that is gone returns null for the caller to fall back.
     */
    async function offered(selection) {
        const llm = ctx.get('llm');
        const provider = (llm?.listProviders?.() ?? []).find((p) => p.id === selection.provider);
        if (!provider)
            return null;
        const result = await providerResult(provider);
        const model = result.group?.models.find((m) => m.id === selection.model);
        if (!model)
            return null;
        if (selection.reasoningEffort && !model.efforts.some((e) => e.id === selection.reasoningEffort)) {
            return { provider: selection.provider, model: selection.model };
        }
        return selection;
    }
    ctx.effect(() => ctx.on('agent/created', async ({ agent, source }) => {
        try {
            const session = agent?.session;
            const cwd = session?.header?.cwd;
            if (typeof cwd !== 'string' || typeof agent.model?.select !== 'function')
                return;
            if (!isTopLevel(session) || !isBlank(session))
                return;
            // A resumed blank session records the model it held before; the binding current at resume time wins.
            if (source !== 'resume' && hasExplicitRoute(agent))
                return;
            const selection = await find(cwd);
            if (!selection)
                return;
            // A binding the route no longer offers must not reach the session; the default is the safe fallback.
            const target = (await offered(selection)) ?? selectionOf(ctx.get('agentDefaultModel')?.currentSelection?.());
            if (target)
                agent.model.select(target);
        }
        catch (e) {
            warn(e);
        }
    }), ID + ': agent/created');
    const routes = [
        [
            STATE,
            ['GET', 'HEAD'],
            async (req) => {
                const url = new URL(req.url);
                const path = url.searchParams.get('path') ?? '';
                if (!isAbsolute(path))
                    return fail(400, 'invalid-path');
                const where = await canonical(path);
                const table = await load();
                const own = table[where] ?? null;
                const inherited = own ? null : nearestWithPath(table, where);
                // The menu entry only needs the binding; HEAD and catalog=0 must not start a provider listing.
                const built = req.method === 'HEAD' || url.searchParams.get('catalog') === '0' ? { groups: [], failures: [] } : await catalog();
                return json({
                    ok: true,
                    path: where,
                    binding: own,
                    ...(inherited ? { inherited } : {}),
                    groups: built.groups,
                    failures: built.failures,
                });
            },
        ],
        [
            BINDING,
            ['POST'],
            async (req) => {
                const body = await req.json().catch(() => null);
                if (!body || !isAbsolute(String(body.path ?? '')))
                    return fail(400, 'invalid-path');
                const selection = body.selection == null ? null : selectionOf(body.selection);
                const where = await canonical(body.path);
                const before = await load();
                if (body.selection != null) {
                    if (!selection)
                        return fail(400, 'model-unavailable');
                    const llm = ctx.get('llm');
                    const provider = (llm?.listProviders?.() ?? []).find((p) => p.id === selection.provider);
                    if (!provider)
                        return fail(400, 'model-unavailable');
                    // Only the chosen provider is listed, so an unrelated slow provider cannot delay the save.
                    const result = await providerResult(provider);
                    if (result.failure?.reason === 'timeout')
                        return fail(504, 'provider-timeout');
                    const model = result.group?.models.find((m) => m.id === selection.model);
                    if (!model)
                        return fail(400, 'model-unavailable');
                    if (selection.reasoningEffort) {
                        let efforts = model.efforts;
                        if (!efforts.length) {
                            const abort = new AbortController();
                            try {
                                // The save path needs the same bound and cancellation as the catalog path.
                                const info = await within(resolveInfo(llm, provider.id, model.id, abort.signal), CATALOG_TIMEOUT_MS, `provider ${provider.id} did not answer in time`, abort);
                                efforts = effortsOf(info);
                            }
                            catch {
                                // The list may have been built while the provider was flaky. Accept only the effective
                                // stored selection, so a newly picked effort is never saved without validation.
                                if (!same(nearest(before, where), selection))
                                    return fail(503, 'model-info-unavailable');
                                efforts = [{ id: selection.reasoningEffort, name: selection.reasoningEffort }];
                            }
                        }
                        if (!efforts.some((e) => e.id === selection.reasoningEffort))
                            return fail(400, 'effort-unavailable');
                    }
                }
                await save(where, selection);
                try {
                    await retarget(before, await load());
                }
                catch (e) {
                    warn(e); // the binding is already saved; moving the live blank sessions is best effort
                }
                return json({ ok: true, path: where, binding: selection });
            },
        ],
    ];
    ctx.inject(['connection'], (child) => {
        for (const [path, methods, handler] of routes) {
            child.effect(() => ctx.get('connection').fetch.register({
                path,
                methods,
                requestBody: 'buffered',
                fetch: async (req) => {
                    try {
                        const res = await handler(req);
                        return req.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
                    }
                    catch (e) {
                        warn(e);
                        if (e?.code === 'bindings-unreadable')
                            return fail(500, 'bindings-unreadable', e.message);
                        return fail(500, 'internal-error');
                    }
                },
            }), `${ID}: ${path}`);
        }
    });
}
