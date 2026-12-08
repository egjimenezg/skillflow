# AGENTS.md

Guidance for coding agents working in this repository.

Skillflow is a Tauri 2 desktop app (Rust backend, React 19 + TypeScript + Vite frontend). It has three views: a GitHub pull request dashboard, an inventory of the user's Claude Code skills (`~/.claude/skills` and the skills of their enabled plugins), and review watches, which run a saved workflow on the pull requests waiting on the user's review, on a schedule. Opening an open or draft pull request shows its workspace, where the user assigns skills, arranges them as a workflow graph, and triages the findings of review skills.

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
cargo test scans_the_local_skills_directory -- --ignored --nocapture   # machine-specific scan of your real ~/.claude/skills and plugins
```

There is no frontend linter configured. The frontend checks are `npm run build` (strict `tsc`, with `noUnusedLocals`/`noUnusedParameters`) and `npm test`.

## Testing

Put Rust unit tests in a sibling file, not inline. `foo.rs` declares `#[cfg(test)] mod tests;` and the tests go in `foo/tests.rs`. The crate root's tests go in `src-tauri/src/tests.rs`. The tests stay child modules, so they can test private helpers through `super::`.

`src-tauri/tests/` holds Cargo integration tests, which can see only the public API of `skillflow_lib`. Use it for command-level tests, not for private helpers.

Frontend tests are Vitest files next to the module they test (`graph.ts` → `graph.test.ts`). They cover pure logic (graph operations, reducers); there is no DOM test setup.

## Frontend conventions

### Feature folders
Code is grouped by feature under `src/features/<feature>/`. The folder tree shows the hierarchy: a feature's root holds what it offers, and its subfolders hold what that is built from.
- **At the feature root:** its React components, its provider (`WorkflowsProvider.tsx`, the feature's entry point), adapters that only serve rendering (`flowAdapter.ts`), and its `types.ts`. Components never go in a `components/` folder inside a feature.
- **`hooks/`:** one custom hook per file, named after the hook (`hooks/useWorkflow.ts`).
- **`model/`:** pure TypeScript with no React imports: reducers, domain logic and their tests (`model/graph.ts`, `model/workflowsReducer.ts`). A feature with only one or two such files keeps them at its root (`workflow-runs/runsReducer.ts`); add `model/` once there are several.
- **Types:** one `types.ts` per feature, at its root. Split it into a `types/` folder only if it grows large.

Features import each other directly (workflows uses `skills/hooks/useSharedSkillInventory`). Code that belongs to no feature, such as a generic UI helper, goes in `src/components/` or `src/hooks/`.

Hooks that read a provider's state follow the same rule. The provider file exports its context (`WorkflowsContext`), and the hook files import it. The provider never imports those hooks, so there is no import cycle. Components read a context only through its hooks, never with `useContext` directly.

### Doc comments
Use `/** */` comments (TSDoc) on exported functions, hooks and components when the name and types don't tell the whole story. Editors show them on hover wherever the code is used.
- Explain what the types can't: behaviour, constraints, units, side effects, and why the code is shaped this way. For example: when a promise resolves or rejects, or that a number is in pixels.
- Never repeat the types. Write `@param name - description`, never `@param {string} name`, and only when the name and type don't already say it.
- Use tags only when they add something: `@returns` for a result that isn't obvious, `@throws` (TypeScript doesn't track exceptions), `@deprecated`, `@example`, `{@link …}`.
- If renaming a parameter or a type would make a comment pointless, don't write it.

## Architecture

### Rust owns secrets, network and filesystem access
- **GitHub tokens never reach the webview.** `connect_github_account` validates the token, stores it in the managed `Accounts` state (`src-tauri/src/accounts.rs`), and returns only the account and its repositories. Every later command addresses the account by its numeric GitHub id. Keep it that way: no command should return a token, and `ConnectedAccount` (`src/features/accounts/types.ts`) intentionally has no token field.
- **Accounts are saved without their tokens** (`accounts.json`: id, login, avatar, how it was connected). At launch, `restore_github_accounts` reconnects an account connected with the GitHub CLI if `gh` is still logged in as that same account, and marks the rest "needs reconnecting" with the reason: a pasted-token account always waits for its token to be pasted again. Never save a token, and never switch to whatever account `gh` is logged in as.
- **Two ways to reach GitHub** (`GitHubAccess` in `src-tauri/src/github.rs`). A pasted fine-grained token is sent to the REST API by Rust. An account connected with the GitHub CLI (`connect_github_cli_account`, for organizations that block fine-grained tokens) goes through `gh api --method GET` (`github_cli.rs`), so Skillflow never holds a token for it; don't read one out with `gh auth token`. Both routes take the same API paths and return the same JSON, so commands call `github::get`/`get_all` and don't need to know which one an account uses.
- Tools like `gh`, `git` and `claude` are found through `src-tauri/src/environment.rs`, which reads the login shell's `PATH`, because an app opened from Finder doesn't have it.

### Errors say what is missing
Commands return errors as plain strings, and the webview shows them unchanged (a run's error appears in the workspace banner). Don't swallow an error or replace it with a generic failure. When Skillflow adds its own explanation, keep what git, `gh`, GitHub or the OS reported after it, with `github::with_detail` (for example `… It needs the repo scope and access to this repository … (git: remote: Repository not found.)`). Authentication and permissions are set up outside Skillflow, so it reports them and doesn't work around them: no retries with other credentials, no fallbacks.

### Skill parsing
`skills.rs` parses `SKILL.md` frontmatter with a small hand-written parser on purpose, not a YAML crate. It reads only `key: value` scalars and `- item` sequences, and skips anything else so that one unusual file can't fail the whole scan. A skill without `name` falls back to its directory name. Results are sorted by name, case-insensitively.

Plugin skills (`skills/plugins.rs`) follow the rules Claude Code loads them by for a step, which reads only user settings: a plugin enabled in `~/.claude/settings.json` with a user-scope install in `~/.claude/plugins/installed_plugins.json`, and only the folders directly under its `skills/` plus those its manifest lists (a plugin's unlisted `in-progress/` skills don't load). Each one runs as `/<plugin>:<name>`, which is its `command` and what a workflow node stores as `skillName`. Unreadable plugin files are reported in the inventory's `problems`, and the user's own skills are still listed.

### Pull request workflows
- **The workflow graph is the model; order is derived.** `src/features/workflows/types.ts` stores a pull request's workflow as nodes (skills) and edges (`from → to`: `to` runs after `from`). `executionStages` in `model/graph.ts` derives the order with a topological sort. Stages run one after another today; a stage with several nodes is where parallel execution would go. Don't add a stored order field.
- **All graph edits go through the pure functions in `graph.ts`**, wrapped by `workflowsReducer`. `connect` refuses self-loops, duplicate edges and cycles, so no caller can introduce a cycle. `removeNode` reconnects a node's predecessors to its successors.
- **React Flow only renders the graph.** `flowAdapter.ts` turns a `Workflow` into React Flow nodes and edges. `WorkflowEditor` turns React Flow events back into workflow actions. Selection and measured sizes stay in React Flow's local state. In React Flow 13 a bare number for `padding` is pixels, not a fraction.
- **Runs are separate from definitions.** `src/features/workflow-runs/` keeps each pull request's latest run with a snapshot of its steps, its findings, and the user's review of each finding. An accepted finding has a `plan`: `fix` (Claude Code addresses it in the next update), `comment` (published for the author) or `later`.
- **Runs execute in Rust** (`src-tauri/src/runs.rs`). `start_workflow_run` fetches the pull request into a bare repository under the app data folder and checks it out into a per-PR worktree (`runs/checkout.rs`), then runs the steps in execution order, each as its own `claude -p` process in that worktree (`runs/claude.rs`). Progress streams to the webview as `RunEvent`s over a Tauri channel (`src/lib/tauri/workflowRuns.ts`). One run per pull request at a time; a failed or cancelled step stops the run.
- **Step permissions follow the skill kind.** Review steps run with `--permission-mode dontAsk` and read-only tools; transform steps with `acceptEdits`. Every step uses `--setting-sources user --strict-mcp-config`, so the checked-out repository's hooks and MCP servers never load. Keep that: the worktree may hold someone else's code.
- **Findings come from `--json-schema`** (`runs/findings.rs`, mirrored by `Finding` in `src/lib/tauri/types.ts`). Review skills with their own report format answer in prose; the runner then resumes the session for one more turn that reports the findings through the schema.
- **A finding about behaviour carries a `trace`**: the steps that lead to the problem, each a file, a line and a note, ending where it goes wrong (like a code flow in CodeQL or SARIF). It's structured data that Skillflow draws, not a picture the model makes. The finding view shows the trace, or the finding's own line, with code from `read_code_excerpts` (`runs/excerpts.rs`). Excerpts come from the reviewed commit in the bare repository (`git cat-file blob <commit>:<path>`), never from the checkout, which may hold edits made since. A step whose file or line isn't in that commit (`found: false`) is left out, and the view says how many were. Traces also go into the apply prompt and into published comments, as numbered links to the reviewed commit.
- **Checkouts always use the GitHub CLI's login**, whichever way the account was connected: git gets `gh auth git-credential` as its only credential helper. A pasted token is only for listing repositories and pull requests (Metadata and Pull requests: Read); never send it to git. The helper reaches git only through `GIT_CONFIG_*` environment variables, never arguments or config files.
- **Applying findings is local until the user pushes** (`runs/apply.rs`). `start_finding_application` runs one editing session in the run's worktree for the findings planned as `fix`. It refuses if the worktree's `HEAD` isn't the expected commit (the run's `headSha`, or the last pushed one), reports whether each finding was addressed through `--json-schema`, and returns the worktree's diff. It shares `ActiveRuns` with runs and pushes, so only one of them works on a pull request at a time. A new run replaces the worktree and discards unpushed edits.
- **Pushing is a separate, explicit step** (`push_checkout`, `checkout::commit_and_push`). After the user has seen the diff, it commits with their own git identity and pushes, never forced, to the pull request's head branch (`head.repo`, which may be a fork). If the push is refused, the commit is undone so the edits are uncommitted again. Commits and pushes use `--no-verify`, because the checkout holds someone else's code and its git hooks must not run.
- **Publishing findings is one "Comment" review** (`runs/publish.rs`). `draft_findings_review` pins each finding to its line when that line is in the pull request's diff (read from the bare repository), and writes the rest into the summary, since GitHub refuses inline comments elsewhere. The user previews the draft and can edit the summary, and `publish_findings_review` posts exactly that draft.
- **Every write to GitHub goes through the GitHub CLI's login** (`github_cli::post`, and `gh auth git-credential` for pushes), whichever way the account was connected. A pasted token stays read-only.
- `cargo test runs_real_steps -- --ignored --nocapture` runs a real transform step and a real review step with your installed `claude`, `cargo test applies_real_findings -- --ignored --nocapture` applies two real findings, and `cargo test traces_a_real_cross_file_bug -- --ignored --nocapture` prints the traces a real review reports (all cost money). `SKILLFLOW_WATCH_REPOSITORY=owner/name cargo test finds_real_pull_requests_waiting_on_review -- --ignored --nocapture` runs a watch's GitHub queries with your `gh` login (free).
- **Pull requests' workflows and runs live only in memory** (`WorkflowsProvider`, `WorkflowRunsProvider`): a run's findings are gone after a restart. Persisting them belongs in Rust, not `localStorage`.
- **Saved data is JSON in the app's data folder** (`store.rs`): `accounts.json`, `templates.json`, `watches.json` and `run-history.json`. Each file has its own format version (`Versioned::CURRENT`), raised when its format changes; a file from a newer version is refused, and an older one is read with defaults or a converter (`schedule::read` reads version 1 schedules). Files are written to a temporary file, then renamed. A file that can't be read is never overwritten: every change to it is refused with the reason, so the user can fix or move it.

### Workflow templates and review watches
- **A template is a saved copy of a workflow graph** (`templates.rs`). "Save as template" copies a pull request's workflow into one, and "Use template" copies one into a pull request's workflow; they never stay linked. The workspace remembers, in memory, which template a workflow was copied from, so "Update" can replace that template's steps with the edited workflow; watches read their template at each check, so their next check runs the update. Rust derives a template's step order with `execution_order`, which must give the same order as `executionStages` in `model/graph.ts` (stage by stage, then by canvas position). A template a watch uses can't be deleted.
- **The watch scheduler runs in Rust** (`watches/scheduler.rs`), not the webview, whose timers macOS slows down in hidden windows. Every 30 seconds it compares the clock with each enabled watch's schedule (local time, `watches/schedule.rs`). A schedule is `manual` (only "Check now"), `daily` at a time, or `every` so many minutes (15 to 720), counted from its window's start or from midnight. Slots are wall-clock times: on a daylight saving change an interval skips times that don't exist, a daily time moves an hour later, and a repeated time counts once. Each watch remembers the last scheduled time it handled (`lastHandledSlot`); a later one that has passed gets exactly one check, so slots missed while the app was closed or the computer slept produce a single catch-up check. Creating a watch, changing its schedule or turning it on counts the latest slot as handled. No check starts until the webview calls `watch_screen_ready`, after it listens for watch runs.
- **A check only reads GitHub** (`watches/query.rs`): `search/issues` with `repo:… is:pr is:open review-requested:@me` (which covers the user's teams), then each pull request and its timeline, all with GET. The review request time is the latest direct request to the user, or else the earliest of the waiting teams' latest requests; team membership isn't read, since that needs more permissions.
- **Choosing the batch** (`watches/selection.rs`): oldest review request first, up to the batch size. A pull request that has finished a workflow (every step succeeded, recorded in `run-history.json` by `runs::execute`, whoever started it) is skipped unless the user asked to pick it again. A failed watch run is retried once at the same head commit; after a second failure the pull request "needs attention" and waits until it gets new commits or the user picks it again (`watch_failures` in `run-history.json`; a cancelled run doesn't count). One Claude Code is busy with gives its place to the next.
- **Watch runs go through `runs::execute`**, like the workspace's runs, and their events are broadcast (`watch-run-started`, `watch-run-event`) because no screen started them; `useWatchRunEvents` folds them into the runs state, and the watch's card reads each run's steps from there (`model/watchRunProgress.ts`), never by polling Rust. A run is announced once it has a slot, so a queued run shows only Rust's saved state. `read_pull_request` (one GET) loads a watched pull request so its workspace can open. All watches share one limit on runs at once (`RunSlots`, default 3); runs started from a workspace don't wait for it. Setting up checkouts in one repository takes turns (`checkout::lock_repository`, held around `checkout::prepare` by every run), because they share its bare repository; the Claude steps overlap.
- **A watch never publishes, applies or pushes.** Its runs' findings wait for the user's triage like any other run's.
- **Every outcome lands in the watch's history** (its last 20 checks), and errors are stored exactly as GitHub, `gh`, git or Skillflow reported them: a check that can't reach GitHub, an account that needs reconnecting, a deleted template, or a skipped check because the previous one was still running. At launch, a check that was still going when the app closed is closed, with its unfinished runs marked as such.

