---
name: code-review
description: Review a change with a panel of competing reviewers, and surface only the issues they agree on or that are serious. Use this when asked to review code or a change, for a sub-agent's self-review of its own work, or when asked to use it before committing. The panel spans three model families (Claude, OpenAI, Gemini): one reviewer is a sub-agent of your own harness, and the other two run through the claude, codex, or agy CLIs, so a review takes minutes. In Claude Code the skill's full name is `fabrik:code-review`, not the built-in `code-review`.
license: MIT
---

# Code review

Always start by inspecting the changes. If you're on the `main` git branch, typically the (staged) git diff. If you're on a different branch, the committed and uncommitted changes compared to the main branch. A caller may instead name the repository or worktree to review, and add concerns of its own for the reviewers.

## The brief

Every reviewer gets the same brief, so their reviews can be compared: `brief.md` next to this file, followed by a scope section you write. The brief covers the competing framing, architecture and implementation, the two targeted checks (comment context leakage and single-use constants), and the report format. It also tells each reviewer to review the change itself: every harness on the panel has this skill installed, and without that line a reviewer may load it and start a panel of its own. Don't reword it per reviewer, and don't add hints about what you expect them to find.

The brief also tells reviewers that their sandbox may not let them run tests or read git history, and not to depend on either: the diff is their source of truth. The reviewers don't vouch for the tests, so run the tests and linters yourself.

## Method: a cross-model panel

Same-family reviewers share blind spots, so the panel spans three model families, all on the same brief and run in parallel. One reviewer is a sub-agent of the harness you're running in; the other two families run through their CLIs:

| Your harness | Native reviewer (sub-agent) | CLI reviewers |
|---|---|---|
| Claude Code | Claude: an Agent call with `model: fable` | `codex` (OpenAI), `agy` (Gemini) |
| Codex | OpenAI: a sub-agent on `gpt-6.3-astra` | `claude` (Claude), `agy` (Gemini) |
| Antigravity | Gemini: a sub-agent with `TypeName: "research"` and `Model: "pro"` | `claude` (Claude), `codex` (OpenAI) |

The native reviewer runs on the most capable model available: reviewing is where depth pays off, regardless of which model wrote the code.

You run the CLIs yourself as part of this method. Don't invoke the second-opinion skill -- it is for opinions the user asks for. Instead, read its file, `../second-opinion/SKILL.md` from this skill's directory, and use its sections for your two CLIs for the commands and their mechanics only. What the reviewers are asked comes from `brief.md`, not from second-opinion's advice on prompts or its `codex exec review` mode. **Expect the review to take minutes, not seconds**: the CLIs take several minutes each.

### 1. Prepare

Make a fresh working directory in the session scratchpad (or a temporary directory, if your harness has no scratchpad), one per review round, so a re-review doesn't overwrite the previous round's files:

```sh
DIR=<your scratchpad>/code-review-$(date +%Y%m%d-%H%M%S)
mkdir -p "$DIR/input"
```

Shell variables don't survive from one command to the next, so note the resolved path and write it out in full in every later command; `$DIR` below stands for it. As in second-opinion's "Shared setup", `$DIR` is never the repository under review, and scope boundaries that forbid working outside the workspace aren't aimed at these scratch files, nor at reading this skill's own files and second-opinion's.

Capture the change to `$DIR/input/changes.diff`. It gets a directory of its own because the claude and agy CLIs are given access to it, and the reviews land in `$DIR`:

- On the main branch: `git -C <repo root> diff --cached`, or `git -C <repo root> diff HEAD` when nothing is staged.
- On another branch: `git -C <repo root> diff <merge base>`, where `<merge base>` is the output of `git -C <repo root> merge-base <main branch> HEAD`. This holds committed and uncommitted changes to tracked files.
- New untracked files don't appear in a diff. List them with `git -C <repo root> ls-files --others --exclude-standard`, and keep only those that belong to the change.

Write `$DIR/prompt.md`: the contents of `brief.md`, followed by this scope section:

```markdown
## Scope

- Repository: <absolute path to the repository or worktree root>
- Change: <absolute path to $DIR/input/changes.diff>, the diff of <what it is, e.g. "branch foo against main, including uncommitted changes">
- New untracked files, part of the change: <list, or "none">
- Additional concerns from the caller: <the caller's concerns and any context it gave, or "none">
```

### 2. Preflight

Check each of your two CLIs before launching it: `command -v <cli>`, then the auth check in that CLI's "Preflight" section in second-opinion.

A CLI that is missing or not signed in doesn't stop the review: replace it with an extra native reviewer (see step 5) and launch that one with the others. Don't stop to ask the user to authenticate, as second-opinion does; mention it in the report instead.

agy also serves Claude models. If you can read its configured model (second-opinion's agy "Model and effort" section says where) and it is a Claude model, agy can't be the panel's Gemini reviewer: replace it as if it had failed preflight.

### 3. Launch

Start all three reviewers at once, in one message, leaving out any CLI that failed preflight and launching its substitute instead:

- **Native reviewer:** a sub-agent as in the table, whose prompt is the contents of `$DIR/prompt.md`, verbatim.
- **codex:** second-opinion's codex "Core command", as a background task, with `-C <repo root>`, `-s read-only`, the prompt from `$DIR/prompt.md`, `-o "$DIR/codex.md"`, and the event stream to `$DIR/codex.log`. Append `; echo $? > "$DIR/codex.exit"` so you can tell when it has finished and how.
- **agy:** second-opinion's agy "Core command", as a background task, with its read-only `--sandbox` and `--settings` flags unchanged, the output to `$DIR/agy.json`, and stderr to `$DIR/agy.log`. Add `--add-dir "$DIR/input"` so agy can read the diff. Add nothing for a worktree's git directory: in a worktree agy may have no git history, and reviews from the diff and the worktree's files, as that section explains. Keep `-p` last. Append `; echo $? > "$DIR/agy.exit"`.
- **claude:** second-opinion's claude "Core command", as a background task, with its read-only tool flags unchanged, `--model fable`, `--add-dir "$DIR/input"`, the output to `$DIR/claude.json`, and stderr to `$DIR/claude.log`. Append `; echo $? > "$DIR/claude.exit"`.

Omit model and effort flags for codex and agy, so the user's configuration decides (second-opinion's "Model and effort" sections). Never pass a Claude model to agy.

The CLIs need network access to reach their models. If your harness runs commands in a sandbox without network, ask for the CLI commands to run outside it; if that is refused, the CLI has failed (step 5).

### 4. Wait

Wait on the exit files of the CLIs you launched, not with `pgrep` -- other agents may be running the same CLIs. Use a bounded loop, backgrounded or via a monitor. With codex and agy launched:

```sh
i=0; until [ -s "$DIR/codex.exit" ] && [ -s "$DIR/agy.exit" ] || [ $i -ge 80 ]; do sleep 15; i=$((i+1)); done
```

Test the exit files of the CLIs you actually launched. 80 rounds of 15 seconds is 20 minutes; a CLI that hasn't finished by then has failed: stop its background task.

Don't cat the logs or JSON outputs into context. Take only what you need:

- codex: `head -15 "$DIR/codex.log"` for the model and effort; the review is in `codex.md`.
- agy: `jq -r .status "$DIR/agy.json"` for its status, and `jq -r '.response // empty' "$DIR/agy.json" > "$DIR/agy.md"` for its review.
- claude: `jq -r '.is_error, (.modelUsage | keys | join(", "))' "$DIR/claude.json"` for its status and model, and `jq -r '.result // empty' "$DIR/claude.json" > "$DIR/claude.md"` for its review.

### 5. Check each reviewer, and substitute on failure

A CLI reviewer has failed if:

- it was missing or not signed in at preflight,
- your harness refused to run its command,
- its exit file holds a non-zero code, or it was stopped at the time limit,
- its review is empty: its `.md` file missing or holding only whitespace, agy's `status` not `SUCCESS` (second-opinion's agy section says where to look for why), or claude's `is_error` true.

Replace each failed CLI with an extra native reviewer: another sub-agent as in the table, with the same `$DIR/prompt.md`. Record which reviewer was substituted and why, in a few words (e.g. "codex not on PATH", "agy exited 1", "claude returned an empty review"). The review never blocks on a CLI.

### 6. Attribute each review

Name each reviewer by family and, where known, model:

- **Claude:** as a native reviewer, "Claude (fable)"; through the CLI, the model from `modelUsage`, e.g. "Claude claude-fable-5-2 (claude)".
- **OpenAI:** as a native reviewer, "OpenAI gpt-6.3-astra (sub-agent)"; through the CLI, the model and effort from the `codex.log` header, e.g. "OpenAI gpt-6.3-astra, high (codex)".
- **Gemini:** as a native reviewer, "Gemini pro (research sub-agent)"; through the CLI, agy's JSON output doesn't name the model, and second-opinion's agy "Model and effort" section says where the configured model is recorded. If you can't read it, write "Gemini (agy, configured model)".

Number reviewers of the same family when there is more than one, e.g. "Claude (fable) #2 (substitute for agy)". Then apply the rules in "Surfacing issues".

## Surfacing issues

Signal-to-noise ratio matters more than completeness. When reporting back to the caller:

- **Consensus** means at least two of the three reviewers independently flagged the same problem -- the same defect, even when they word it differently or point at neighbouring lines. Agreement between independent reviewers is a strong signal that an issue is real, and stronger when they come from different families: when a substitute reviewer is in the panel, say so for any consensus that rests only on reviewers of one family.
- Drop issues that only one reviewer raised, unless the issue is **serious** -- a correctness bug, security flaw, data-loss risk, concurrency hazard, or significant architectural problem. A serious single-reviewer issue is surfaced only after you have checked its load-bearing claim against the code yourself: read the lines it cites, run the command, check the history. Models state fabricated facts as confidently as true ones; second-opinion's "Verify before relaying" section explains why and how to check. If the claim holds, surface the issue as promoted for seriousness and say what you checked. If it doesn't, drop it.
- Minor issues and nitpicks (style preferences, naming bikesheds, comment suggestions, micro-optimisations) are surfaced only with consensus.
- Findings from the two targeted checks (comment context leakage and single-use constants) are surfaced even when only one reviewer found them, once you've confirmed them in the diff.

Structure the report like this:

- **Panel:** each reviewer with its attribution, and any substitution and why.
- **Issues:** each with its location, what's wrong, the reviewer(s) that found it, and its label: consensus (2 of 3 or 3 of 3), promoted for seriousness (with what you verified), or targeted check.
- **Dropped:** a one-line count of single-reviewer issues you dropped, and any you dropped because their claim didn't hold.
