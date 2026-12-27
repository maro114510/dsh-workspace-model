import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const plugin = fileURLToPath(new URL('..', import.meta.url))
// Not named DSH_*, because a shell inside a DSH session can carry such variables.
const release = process.env.E2E_DSH_RELEASE ?? 'latest'
const dsh = (await run('npx', ['--yes', '-p', `@deepseek-ai/dsh@${release}`, '-c', 'command -v dsh'])).stdout.trim()
const version = (await run(dsh, ['--version'])).stdout.trim()

/** An OpenAI-compatible provider that records which model each request asks for. */
async function startProvider(t: TestContext) {
  const requests: { model: string; body: string }[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (!req.url?.endsWith('/chat/completions')) return void res.writeHead(404).end()
    const { model } = JSON.parse(body)
    requests.push({ model, body })
    const chunk = (delta: object, finish_reason: string | null) =>
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(chunk({ role: 'assistant', content: 'ok' }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n')
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  return { requests, baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }
}

/** The DSH release under test in an empty home, with this checkout installed the way a user installs it. */
async function startHost(t: TestContext, baseURL: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wsm-e2e-')))
  let stop = async () => {}
  // One hook, because the host writes to its home until it exits.
  t.after(async () => {
    await stop()
    await rm(root, { recursive: true, force: true })
  })
  const home = join(root, 'home')
  await mkdir(home)
  // A parent DSH session exports its own DSH_* variables, which must not reach this host.
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('DSH_') && name !== 'NODE_OPTIONS')
  const env = { ...Object.fromEntries(inherited), DSH_HOME: home, FAKE_API_KEY: 'unused' }
  await writeFile(
    join(home, 'cordis.patch.yml'),
    JSON.stringify([
      {
        id: 'llm-pi-ai',
        config: {
          providers: {
            fake: { api: 'openai-completions', baseURL, apiKeyEnv: 'FAKE_API_KEY', models: [{ id: 'default-model' }, { id: 'bound-model' }] },
          },
        },
      },
      { id: 'agent-default-model', config: { provider: 'fake', model: 'default-model' } },
    ]),
  )
  await run(dsh, ['plugin', '--profile', 'web', 'add', `file:${plugin}`], { env, cwd: root })

  const child = spawn(dsh, ['web', '--no-open', '--host', '127.0.0.1', '--port', '0'], { env, cwd: root })
  const exited = new Promise<void>((ok) => child.once('exit', () => ok()))
  stop = async () => {
    child.kill('SIGTERM')
    await exited
  }
  let log = ''
  const login = await new Promise<string>((ok, ng) => {
    const read = (chunk: Buffer) => {
      log += chunk
      const url = log.match(/https?:\/\/\S*token=[\w.-]+/)
      if (url) ok(url[0])
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    exited.then(() => ng(new Error(`DSH exited before it was ready:\n${log}`)))
  })
  const signedIn = await fetch(login, { redirect: 'manual' })
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const call = (path: string, body?: unknown) =>
    fetch(new URL(path, login), {
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    })
  const rpc = async (method: string, request: object) => {
    const res = await call(`/api/${method}`, { type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request } } })
    const text = await res.text()
    assert.equal(res.status, 200, `${method}: ${text}`)
    const { result } = JSON.parse(text)
    assert.equal(result.ok, true, `${method}: ${text}`)
    return result.value
  }
  const directory = async (name: string) => {
    await mkdir(join(root, name))
    return join(root, name)
  }
  return { call, rpc, directory, log: () => log }
}

test(`on DSH ${version}, a saved binding decides the model a new session asks for`, async (t) => {
  const provider = await startProvider(t)
  const host = await startHost(t, provider.baseURL)
  const bound = await host.directory('bound')
  const unbound = await host.directory('unbound')

  const page = await (await host.call('/')).text()
  assert.match(page, /dsh-workspace-model\/client\.js/, `the page does not load the plugin:\n${host.log()}`)

  const saved = await host.call('/api/dsh-workspace-model/binding', { path: bound, selection: { provider: 'fake', model: 'bound-model' } })
  assert.equal(saved.status, 200, await saved.text())

  /** The model of the request that carries the prompt, sent from a new session in the directory. */
  const modelAskedFrom = async (cwd: string) => {
    const prompt = `prompt-${randomUUID()}`
    const { sessionId } = await host.rpc('session/create', { cwd })
    await host.rpc('session/prompt', { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }] })
    for (const deadline = Date.now() + 30_000; Date.now() < deadline; ) {
      const request = provider.requests.find((r) => r.body.includes(prompt))
      if (request) return request.model
      await new Promise((ok) => setTimeout(ok, 100))
    }
    assert.fail(`the prompt never reached the provider:\n${host.log()}`)
  }
  assert.equal(await modelAskedFrom(bound), 'bound-model')
  assert.equal(await modelAskedFrom(unbound), 'default-model')
})
