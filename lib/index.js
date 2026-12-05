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
const fail = (status, error) => json({ ok: false, error, message: error }, status);
const CATALOG_TIMEOUT_MS = 10_000;
const CATALOG_TTL_MS = 10 * 60_000;
const within = (work, ms, message) => new Promise((ok, ng) => {
    const timer = setTimeout(() => ng(new Error(message)), ms);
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
        .catch((e) => ((loaded = null), Promise.reject(e))));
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
    const nearest = (table, dir) => {
        for (let d = dir;; d = dirname(d)) {
            if (table[d])
                return table[d];
            if (dirname(d) === d)
                return null;
        }
    };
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
    /** Each provider's group is shared by every request, including ones that arrive while it is still being listed. */
    const listed = new Map();
    ctx.effect(() => ctx.on('llm/adapters-updated', () => listed.clear()), ID + ': llm/adapters-updated');
    /** Providers are listed in parallel, each bounded, so one slow or hung provider cannot stall the whole dialog. */
    async function catalog() {
        const llm = ctx.get('llm');
        const groups = await Promise.all((llm?.listProviders?.() ?? []).map((p) => {
            const hit = listed.get(p.id);
            if (hit && (hit.until === undefined || Date.now() < hit.until))
                return hit.group;
            const group = within((async () => {
                const models = await Promise.all((await llm.listModels(p.id)).map(async (m) => {
                    const info = await llm.resolveModelInfo(p.id, m.id).catch(() => undefined);
                    const efforts = (info?.reasoning?.efforts ?? []).map((e) => ({ id: String(e.id), name: String(e.name ?? e.id) }));
                    return { id: m.id, name: m.name ?? m.id, efforts };
                }));
                return models.length ? { id: p.id, name: p.name ?? p.id, models } : null;
            })(), CATALOG_TIMEOUT_MS, `provider ${p.id} did not list its models in time`).catch((e) => {
                warn(e); // one provider failing must not hide the others
                return null;
            });
            const entry = { group };
            listed.set(p.id, entry);
            group.then((g) => {
                if (g)
                    entry.until = Date.now() + CATALOG_TTL_MS;
                else if (listed.get(p.id) === entry)
                    listed.delete(p.id);
            });
            return group;
        }));
        return groups.filter((g) => g !== null);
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
            if (selection)
                agent.model.select(selection);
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
                const path = new URL(req.url).searchParams.get('path') ?? '';
                if (!isAbsolute(path))
                    return fail(400, 'invalid-path');
                const where = await canonical(path);
                return json({ ok: true, path: where, binding: (await load())[where] ?? null, groups: await catalog() });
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
                if (body.selection != null) {
                    const model = (await catalog()).find((g) => g.id === selection?.provider)?.models.find((m) => m.id === selection?.model);
                    if (!selection || !model)
                        return fail(400, 'model-unavailable');
                    if (selection.reasoningEffort && !model.efforts.some((e) => e.id === selection.reasoningEffort))
                        return fail(400, 'effort-unavailable');
                }
                const where = await canonical(body.path);
                const before = await load();
                await save(where, selection);
                await retarget(before, await load());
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
                        return fail(500, 'internal-error');
                    }
                },
            }), `${ID}: ${path}`);
        }
    });
}
