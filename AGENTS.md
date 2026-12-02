# AGENTS.md

Guidance for coding agents working in this repository.

Skillflow is a Tauri 2 desktop app (Rust backend, React 19 + TypeScript + Vite frontend). It has two views: a GitHub pull request dashboard and an inventory of the user's Claude Code skills (`~/.claude/skills`).

## Commands

```sh
npm install                 # frontend deps (Rust deps are fetched by cargo)
npm run tauri dev           # run the desktop app; starts Vite on :1420 (strictPort) automatically
npm run tauri build         # production bundle
npm run build               # type-check (tsc) + Vite build of the frontend only

cd src-tauri
cargo test                                   # all Rust tests
cargo test rejects_path_traversal            # one test, by name substring
cargo test scans_the_local_skills_directory -- --ignored --nocapture   # machine-specific scan of your real ~/.claude/skills
```

There is no frontend test runner or linter configured. `npm run build` (strict `tsc`, with `noUnusedLocals`/`noUnusedParameters`) is the frontend check.

## Testing

Put Rust unit tests in a sibling file, not inline. `foo.rs` declares `#[cfg(test)] mod tests;` and the tests go in `foo/tests.rs`. The crate root's tests go in `src-tauri/src/tests.rs`. The tests stay child modules, so they can test private helpers through `super::`.

`src-tauri/tests/` holds Cargo integration tests, which can see only the public API of `skillflow_lib`. Use it for command-level tests, not for private helpers.

## Architecture

### Rust owns secrets, network and filesystem access
- **GitHub tokens never reach the webview.** `connect_github_account` validates the token, stores it in the managed `Accounts` state (`src-tauri/src/lib.rs`), and returns only the account and its repositories. Every later command addresses the account by its numeric GitHub id. Keep it that way: no command should return a token, and `ConnectedAccount` (`src/features/accounts/types.ts`) intentionally has no token field. Accounts live only in memory, so they are gone after a restart.

### Skill parsing
`skills.rs` parses `SKILL.md` frontmatter with a small hand-written parser on purpose, not a YAML crate. It reads only `key: value` scalars and `- item` sequences, and skips anything else so that one unusual file can't fail the whole scan. A skill without `name` falls back to its directory name. Results are sorted by name, case-insensitively.
