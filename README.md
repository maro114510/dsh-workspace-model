# dsh-workspace-model

[![CI](https://github.com/maro114510/dsh-workspace-model/actions/workflows/ci.yml/badge.svg)](https://github.com/maro114510/dsh-workspace-model/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A DeepSeek Harness plugin that binds a provider, model, and reasoning effort to a workspace. New sessions in that workspace start on it.

Modelled on [lwlwilliam/dsh-plugin-bind-workspace-model](https://github.com/lwlwilliam/dsh-plugin-bind-workspace-model), cut down to the core.

## Install

From npm:

```bash
dsh plugin --profile web add dsh-workspace-model
```

From the git repository:

```bash
dsh plugin --profile web add github:maro114510/dsh-workspace-model
```

From a local checkout, pass its absolute path instead. Reload the Web GUI once afterwards.

## Supported DSH versions

Every release from 0.2.2-rc.1 on, including ones published after this plugin. A daily workflow checks on the release npm tags `latest` that a saved binding still decides the model of a new session, so a newer or prerelease DSH can run the plugin before it was checked there. The workflow does not open the "Workspace model…" dialog in a browser.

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
| New, blank, top-level | Starts on the bound model, adjusted to what the route currently offers |
| Blank session already open when a binding is saved or cleared | Moves to the newly effective binding. Clearing moves a session that held the cleared binding to the nearest remaining binding, or to the deployment default when none remains |
| Resumed blank session | Starts on the binding current at resume time, even when it recorded an older model. In an unbound workspace it keeps the model it recorded |
| Has history, or a subagent or fork | Unchanged |
| New session created with a model other than the deployment default | Unchanged |
| In a sub-directory of a bound workspace, including a git worktree created inside it | Uses the nearest bound ancestor |

- A git worktree created outside the workspace directory is not covered.
- Switching models inside a session does not change the binding.
- Saving moves the open blank sessions of the workspace and its sub-directories that follow the deployment default or held the old binding. A model picked by hand in a blank session is kept. Clearing moves the sessions that held the cleared binding to the nearest remaining binding, or to the deployment default when none remains.
- A saved binding the route no longer offers is not forced on a new session. A model missing from its provider falls back to the deployment default, and so does a binding whose provider cannot be listed. An effort the model no longer lists is dropped, and so is one whose list cannot be read. The saved file keeps the binding as the owner left it.

## Storage

`$DSH_HOME/workspace-model/bindings.json`, keyed by absolute path with symlinks resolved. The plugin reads the file on first use and caches it until the plugin reloads, so an edit or deletion made while it runs is not noticed. If the file cannot be read or parsed, saving fails, the file is left untouched, and the dialog reports that the bindings file could not be read. The plugin's `dataDir` setting moves it.

## Development

```bash
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` compiles `src/` to `lib/` and runs the tests against a fake host and jsdom. `pnpm test:dsh` starts the `latest` DSH release in a temporary home, with a fake model provider, and checks the plugin on it. Set `E2E_DSH_RELEASE` to check another release. It needs network access and a Node.js version that release supports. `lib/` is committed because `dsh plugin add github:…` installs the repository as is. `pnpm test` needs Node.js 22.22.2 or later, 24.15.0 or later, or 26.

## License

[MIT](LICENSE)
