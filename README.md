# Skillflow

Skillflow is a desktop app for reviewing GitHub pull requests with your Claude Code skills. You connect a GitHub account, choose repositories, and open one of their open or draft pull requests. Then you arrange your skills into a workflow and run it. Each skill runs with Claude Code in a local checkout of the pull request.

Workflows can also be built on their own in the Workflows view, then used as a template in any pull request. Skills come from `~/.claude/skills`, your enabled plugins, and any skill folders you add on the Skills page.

Review skills report findings, which you can triage like this:
- accept or reject each finding
- have Claude Code fix the ones you accept, review the diff, and push it
- publish them to the pull request's author as one GitHub review

A review watch runs a saved workflow on a schedule, on the pull requests waiting on your review.

It's built with [Tauri 2](https://tauri.app): a Rust backend and a React + TypeScript frontend.

## Requirements

- **[Node.js](https://nodejs.org)** 22.12 or later, with npm.
- **[Rust](https://www.rust-lang.org/tools/install)**, stable, installed with `rustup`.
- **The Tauri prerequisites for your platform** ([guide](https://tauri.app/start/prerequisites/)). On macOS that's the Xcode Command Line Tools: `xcode-select --install`.
- **Git.**
- **[Claude Code](https://docs.claude.com/en/docs/claude-code)**: the `claude` command, logged in. It runs each skill.
- **The [GitHub CLI](https://cli.github.com)**: the `gh` command, logged in with access to your repositories (`gh auth login`). Skillflow fetches pull requests with it, and publishes reviews and pushes fixes through it.

Skillflow finds `claude`, `git` and `gh` on your login shell's `PATH`, so it also finds them when opened from Finder. If `claude` is installed somewhere else, set `SKILLFLOW_CLAUDE_PATH` to its full path.

### Install them with mise

[mise](https://mise.jdx.dev) can install everything except Git and the Xcode Command Line Tools.
- **Build tools:** the repository's `mise.toml` lists Node.js and Rust, used inside this folder.
- **Tools the app runs:** `gh` and `claude` are installed globally. Skillflow looks them up on your `PATH` wherever it's opened from, not only inside this folder.

```sh
# 1. Install mise, if you don't have it, and activate it in your shell
#    (see https://mise.jdx.dev/getting-started.html for other shells).
curl https://mise.run | sh
echo 'eval "$(~/.local/bin/mise activate zsh)"' >> ~/.zshrc
exec zsh

# 2. System tools (macOS): git and the compilers Tauri needs.
xcode-select --install

# 3. The tools Skillflow runs, available everywhere.
mise use -g gh@latest claude@latest

# 4. From the repository folder: trust its mise.toml and install Node.js and Rust.
cd skillflow
mise trust
mise install

# 5. Log in to the two tools Skillflow drives.
gh auth login
claude
```

When you run `claude` for the first time, it asks you to log in; once it has, you can quit it. Keep `mise activate` in your shell profile (step 1): Skillflow reads `PATH` from your login shell. Run `mise upgrade` to update the tools.

## Run it

```sh
npm install
npm run tauri dev
```

The first run compiles the Rust side, which takes a few minutes. After that, changes to the frontend reload in place.

In the app, connect an account in one of two ways:
- **Use GitHub CLI login.** Skillflow never holds a token, and the account reconnects on its own the next time you open the app.
- **Paste a fine-grained token** with read access to Metadata and Pull requests. Skillflow never saves it, so you paste it again after each restart.

Then choose repositories, load their pull requests, and open one to build its workflow.

## Build an app bundle

```sh
npm run tauri build
```

The bundle is written to `src-tauri/target/release/bundle/`.

## Tests

```sh
npm test                   # frontend unit tests
npm run build              # type-check and build the frontend
cd src-tauri && cargo test # Rust tests
```

Some Rust tests are skipped by default because they use your real `claude` or `gh` login, and several cost money. `AGENTS.md` lists them and how to run them. It's also the guide to how the code is organized.

## Your data

Saved settings live in the app's data folder; on macOS that's `~/Library/Application Support/com.egjimenezg.skillflow`. They are:
- your accounts, without tokens
- the skill folders you added
- saved workflows (templates)
- review watches
- a record of which pull requests have already been through a workflow

Pull request checkouts are in the same folder. A pull request's workflow, and the findings of its runs, are kept only while the app is open.
