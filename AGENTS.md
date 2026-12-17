# fabrik

A Claude Code plugin marketplace (`maragu`) with a plugin (`fabrik`) that bundles skills, hooks, and agents.

This is built for Markus's own use -- others are free to use and copy it, but design decisions don't need to accommodate other users' setups, plans, or model access.

## Structure

- `.antigravity-plugin/` -- Antigravity plugin manifest (`plugin.json`)
- `.antigravity/agents/` -- Antigravity sub-agent definitions (semantic ports of `agents/`)
- `.claude-plugin/` -- marketplace.json + plugin.json
- `.codex-plugin/` -- Codex plugin manifest (`plugin.json`), which declares the Codex SessionStart hook inline, because Codex rejects the `modules` key in `hooks/hooks.json`
- `.codex/agents/` -- Codex sub-agent definitions (semantic ports of `agents/`)
- `crush/` -- `fabrik.crushrc`, which a crushrc sources to load the skills and session context into crush; crush has no agent definitions, so a lead tells a crush builder to read `agents/builder.md`
- `skills/` -- all skills (some originally copied from maragudk/skills; new ones are written here)
- `agents/` -- Claude Code sub-agent definitions (builder, lead)
- `hooks.json` -- Antigravity lifecycle hooks pointing at `hooks/scripts/session-start.sh`
- `hooks/` -- `hooks.json` (Claude Code) + scripts (session start welcome message, AGENTS.md injection, git hook installation, background self-update in Codex, Antigravity, and crush)
- `hooks/git-hooks/` -- global git hooks with secret scanning, copied to `~/.config/fabrik/git-hooks/` by the session-start hook
- `hooks/test/` -- tests for the git hooks and their installer (`bash hooks/test/test-git-hooks.sh`)
- `hooks/modules/` -- Claude Code hooks modules (TypeScript), each registered from `index.ts`, the one module `hooks/hooks.json` can list under `modules`; tests run with `claude plugin test .`
- `types/` -- the `$.state` type contract for the hooks modules, named in `.claude-plugin/plugin.json`
- `docs/diary/` -- implementation diaries

## Build in worktrees

Always do implementation work in a git worktree under `.claude/worktrees/`, never directly in the main project directory on `main`. Several sessions often work in this repo at once, and worktrees keep their half-finished edits out of each other's way and out of the main checkout. When the work is done, merge it into `main` (fast-forward where possible), then remove the worktree and its branch.

## Committing

Pull requests are disabled on this repo. Commit on the worktree's local branch and fast-forward it into `main`; don't open PRs. Never push until Markus has approved the commit: the push gate replaces PR review as the last checkpoint, and approval of one commit doesn't carry over to the next.

## Adding a new skill, sub-agent, or hook

Sub-agent definitions exist in three platform-specific formats: Claude Code uses `agents/<name>.md`, Codex uses `.codex/agents/<name>.toml`, and Antigravity uses `.antigravity/agents/<name>.md`. Every logical sub-agent exists in all three directories, so the platforms stay in step. When adding, removing, or changing an agent, update all three semantic versions in the same commit. Keep their names, descriptions, responsibilities, and scope boundaries aligned, while translating platform-specific metadata and terminology rather than copying it literally.

When adding a new skill or sub-agent, also add a one-line entry to `README.md` in the same commit -- skills go under "Available Skills", sub-agents under "Available Sub-agents". Both lists are alphabetical and use the format `- **name** - one-line description`. Each logical sub-agent gets one README entry, not one per platform format. Anything not listed in the README is invisible to anyone browsing the repo.

Lifecycle hooks live in `hooks/hooks.json` (Claude Code), `.codex-plugin/plugin.json` (Codex), and `hooks.json` at the repo root (Antigravity); keep hook additions or changes in sync across all three. crush ignores what a SessionStart hook returns, so `crush/fabrik.crushrc` runs the session-start script itself; keep it in step too. Hooks modules (`hooks/modules/`) are the exception: they're Claude Code only, with no Codex or Antigravity equivalent.

## Vendored skills

`skills/modal/` is Modal's official skill, copied verbatim from `modal skills install`. Don't edit it by hand. To refresh it, run `modal skills install -y` in an empty temporary directory and replace `skills/modal/` with the resulting `.agents/skills/modal/`. GitHub push protection rejects the example Docker token in `references/guide/existing-images.md`, so redact that one value (`dckr_pat_<your-token>`) after copying.

## Memory

Agent memory for this project. Use the `memory` skill before adding, changing, or removing entries.

### Don't overspecify skills and agent definitions

On 2026-12-15, about the `rex-delegate` skill, Markus said: "take care not to overspecify stuff. Both the harnesses and rex itself can change behavior any time, it's better to rely on the models figuring stuff out." My reading of how far it reaches: when writing for fabrik about a tool that changes often, state the goal and the few traps that were actually hit, each with its reason, give commands as examples that worked rather than as rules, and point at the tool's own help instead of repeating it.
