# AGENTS.md

Guidance for coding agents working in this repository.

Skillflow is a Tauri 2 desktop app (Rust backend, React 19 + TypeScript + Vite frontend). It has two views: a GitHub pull request dashboard and an inventory of the user's Claude Code skills (`~/.claude/skills`). Opening an open or draft pull request shows its workspace, where the user assigns skills, arranges them as a workflow graph, and triages the findings of review skills.

## Commands

```sh
npm install                 # frontend deps (Rust deps are fetched by cargo)
npm run tauri dev           # run the desktop app; starts Vite on :1420 (strictPort) automatically
npm run tauri build         # production bundle
npm run build               # type-check (tsc) + Vite build of the frontend only
npm test                    # frontend unit tests (Vitest)
npx vitest run src/features/workflows        # one folder's tests

cd src-tauri
cargo test                                   # all Rust tests
cargo test rejects_path_traversal            # one test, by name substring
cargo test scans_the_local_skills_directory -- --ignored --nocapture   # machine-specific scan of your real ~/.claude/skills
```

There is no frontend linter configured. The frontend checks are `npm run build` (strict `tsc`, with `noUnusedLocals`/`noUnusedParameters`) and `npm test`.

## Testing

Put Rust unit tests in a sibling file, not inline. `foo.rs` declares `#[cfg(test)] mod tests;` and the tests go in `foo/tests.rs`. The crate root's tests go in `src-tauri/src/tests.rs`. The tests stay child modules, so they can test private helpers through `super::`.

`src-tauri/tests/` holds Cargo integration tests, which can see only the public API of `skillflow_lib`. Use it for command-level tests, not for private helpers.

Frontend tests are Vitest files next to the module they test (`graph.ts` → `graph.test.ts`). They cover pure logic (graph operations, reducers); there is no DOM test setup.

## Architecture

### Rust owns secrets, network and filesystem access
- **GitHub tokens never reach the webview.** `connect_github_account` validates the token, stores it in the managed `Accounts` state (`src-tauri/src/lib.rs`), and returns only the account and its repositories. Every later command addresses the account by its numeric GitHub id. Keep it that way: no command should return a token, and `ConnectedAccount` (`src/features/accounts/types.ts`) intentionally has no token field. Accounts live only in memory, so they are gone after a restart.
- **Two ways to reach GitHub** (`GitHubAccess` in `src-tauri/src/github.rs`). A pasted fine-grained token is sent to the REST API by Rust. An account connected with the GitHub CLI (`connect_github_cli_account`, for organizations that block fine-grained tokens) goes through `gh api --method GET` (`github_cli.rs`), and its checkouts use `gh auth git-credential` as git's credential helper. That way Skillflow never holds a token for it; don't read one out with `gh auth token`. Both routes take the same API paths and return the same JSON, so commands call `github::get`/`get_all` and don't need to know which one an account uses.
- Tools like `gh`, `git` and `claude` are found through `src-tauri/src/environment.rs`, which reads the login shell's `PATH`, because an app opened from Finder doesn't have it.

### Errors say what is missing
Commands return errors as plain strings, and the webview shows them unchanged (a run's error appears in the workspace banner). Don't swallow an error or replace it with a generic failure. When Skillflow adds its own explanation, keep what git, `gh`, GitHub or the OS reported after it, with `github::with_detail` (for example `… a GitHub CLI login needs the repo scope. (git: remote: Repository not found.)`). Authentication and permissions are set up outside Skillflow, so it reports them and doesn't work around them: no retries with other credentials, no fallbacks.

### Skill parsing
`skills.rs` parses `SKILL.md` frontmatter with a small hand-written parser on purpose, not a YAML crate. It reads only `key: value` scalars and `- item` sequences, and skips anything else so that one unusual file can't fail the whole scan. A skill without `name` falls back to its directory name. Results are sorted by name, case-insensitively.

### Pull request workflows
- **The workflow graph is the model; order is derived.** `src/features/workflows/types.ts` stores a pull request's workflow as nodes (skills) and edges (`from → to`: `to` runs after `from`). `executionStages` in `graph.ts` derives the order with a topological sort. Stages run one after another today; a stage with several nodes is where parallel execution would go. Don't add a stored order field.
- **All graph edits go through the pure functions in `graph.ts`**, wrapped by `workflowsReducer`. `connect` refuses self-loops, duplicate edges and cycles, so no caller can introduce a cycle. `removeNode` reconnects a node's predecessors to its successors.
- **React Flow only renders the graph.** `flowAdapter.ts` turns a `Workflow` into React Flow nodes and edges. `WorkflowEditor` turns React Flow events back into workflow actions. Selection and measured sizes stay in React Flow's local state. In React Flow 13 a bare number for `padding` is pixels, not a fraction.
- **Runs are separate from definitions.** `src/features/workflow-runs/` keeps each pull request's latest run with a snapshot of its steps, its findings, and the user's review of each finding (`accepted` findings can be deferred by clearing `addressInNextUpdate`).
- **Runs execute in Rust** (`src-tauri/src/runs.rs`). `start_workflow_run` fetches the pull request into a bare repository under the app data folder and checks it out into a per-PR worktree (`runs/checkout.rs`), then runs the steps in execution order, each as its own `claude -p` process in that worktree (`runs/claude.rs`). Progress streams to the webview as `RunEvent`s over a Tauri channel (`src/lib/tauri/workflowRuns.ts`). One run per pull request at a time; a failed or cancelled step stops the run.
- **Step permissions follow the skill kind.** Review steps run with `--permission-mode dontAsk` and read-only tools; transform steps with `acceptEdits`. Every step uses `--setting-sources user --strict-mcp-config`, so the checked-out repository's hooks and MCP servers never load. Keep that: the worktree may hold someone else's code.
- **Findings come from `--json-schema`** (`runs/findings.rs`, mirrored by `Finding` in `src/lib/tauri/types.ts`). Review skills with their own report format answer in prose; the runner then resumes the session for one more turn that reports the findings through the schema.
- **Fetching needs Contents: Read** on a token (a GitHub CLI login has it through its `repo` scope). Git receives credentials only through `GIT_CONFIG_*` environment variables, never arguments or config files.
- `cargo test runs_real_steps -- --ignored --nocapture` runs a real transform step and a real review step with your installed `claude` (it costs money).
- **Workflows and runs live only in memory** (`WorkflowsProvider`, `WorkflowRunsProvider`), like accounts. Persisting them belongs in Rust, not `localStorage`.

