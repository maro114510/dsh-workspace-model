# dsh-workspace-model

[![CI](https://github.com/maro114510/dsh-workspace-model/actions/workflows/ci.yml/badge.svg)](https://github.com/maro114510/dsh-workspace-model/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A DeepSeek Harness plugin that binds a provider, model, and reasoning effort to a workspace. New sessions in that workspace start on it.

Modelled on [lwlwilliam/dsh-plugin-bind-workspace-model](https://github.com/lwlwilliam/dsh-plugin-bind-workspace-model), cut down to the core.

## Install

```bash
dsh plugin --profile web add github:maro114510/dsh-workspace-model
```

From a local checkout, pass its absolute path instead. Reload the Web GUI once afterwards.

## Update

```bash
dsh plugin --profile web update dsh-workspace-model
```

Running `add` again with the same spec does nothing, because the lockfile pins the installed commit. Reload the Web GUI afterwards.

## Use

Open a workspace's "..." menu, choose "Workspace model…", pick a model and optionally a reasoning effort, and save. Choose "Follow the global default" and save to remove the binding.

## Behavior

| Session | Result |
|---|---|
| New, blank, top-level | Starts on the bound model |
| Has history, or a subagent or fork | Unchanged |
| Created with a model other than the deployment default | Unchanged |
| In a sub-directory of a bound workspace, including a git worktree created inside it | Uses the nearest bound ancestor |

- A git worktree created outside the workspace directory is not covered.
- Switching models inside a session does not change the binding.
- Saving does not change sessions that are already open.
- A binding whose model is no longer available is still applied, so the first request in that workspace fails until the binding is changed.

## Storage

`$DSH_HOME/workspace-model/bindings.json`, keyed by absolute path with symlinks resolved. If the file cannot be read or parsed, saving fails and the file is left untouched. The plugin's `dataDir` setting moves it.

## Development

```bash
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` compiles `src/` to `lib/` and runs the tests against a fake host and jsdom. `lib/` is committed because `dsh plugin add github:…` installs the repository as is. It needs Node.js 22.22.2 or later, 24.15.0 or later, or 26.

## License

[MIT](LICENSE)
