---
name: code-review
description: Guide for making code reviews. Use this when asked to make code reviews, or ask to use it before committing changes.
license: MIT
---

# Code review

Always start by inspecting the changes. If you're on the `main` git branch, typically the (staged) git diff. If you're on a different branch, the committed and uncommitted changes compared to the main branch. A caller may instead name the repository or worktree to review, and add concerns of its own for the reviewers.

## The brief

Every reviewer gets the same brief, so their reviews can be compared: `brief.md` next to this file, followed by a scope section you write. The brief covers the competing framing, architecture and implementation, the two targeted checks (comment context leakage and single-use constants), and the report format. It also tells each reviewer to review the change itself: codex and agy have this skill installed too, and without that line a reviewer may load it and start a panel of its own. Don't reword it per reviewer, and don't add hints about what you expect them to find.

## Method in Claude Code: a cross-model panel

Same-family reviewers share blind spots, so in Claude Code the panel spans three model families, all on the same brief and run in parallel:

- **Claude** -- a subagent on `model: fable`.
- **OpenAI** -- the `codex` CLI.
- **Gemini** -- the `agy` CLI.

You run codex and agy yourself as part of this method. Don't invoke the second-opinion skill -- it is for opinions the user asks for. Instead, read its file, `../second-opinion/SKILL.md` from this skill's directory, and use its codex and agy sections for the commands and their mechanics only. What the reviewers are asked comes from `brief.md`, not from second-opinion's advice on prompts or its `codex exec review` mode. **Expect the review to take minutes, not seconds**: the CLIs take several minutes each.

### 1. Prepare

Make a fresh working directory in the session scratchpad, one per review round, so a re-review doesn't overwrite the previous round's files:

```sh
DIR=<your scratchpad>/code-review-$(date +%Y%m%d-%H%M%S)
mkdir -p "$DIR/input"
```

Shell variables don't survive from one command to the next, so note the resolved path and write it out in full in every later command; `$DIR` below stands for it. As in second-opinion's "Shared setup", `$DIR` is never the repository under review, and scope boundaries that forbid working outside the workspace aren't aimed at these scratch files, nor at reading this skill's own files and second-opinion's.

Capture the change to `$DIR/input/changes.diff`. It gets a directory of its own because agy is given read and write access to it, and the reviews land in `$DIR`:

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

Snapshot the repository's state before any reviewer starts. agy has no read-only sandbox and can edit files headless, so this is how you'll know whether it did. Run these as separate commands -- harnesses that guard git usage may refuse a compound one:

```sh
mkdir -p "$DIR/before"
git -C <repo root> status --porcelain=v2 --branch --untracked-files=all > "$DIR/before/status.txt"
git -C <repo root> diff HEAD --binary > "$DIR/before/tracked.diff"
git -C <repo root> ls-files --others --exclude-standard | git -C <repo root> hash-object --stdin-paths > "$DIR/before/untracked.txt"
```

The status records HEAD, the branch, and which files changed; the diff records the content of tracked changes; the hashes record the content of new untracked files. Ignored files aren't covered.

### 2. Preflight

Check each CLI before launching it:

- **codex:** `command -v codex`, then the auth check in second-opinion's codex "Preflight" section.
- **agy:** `command -v agy`, then the auth check in second-opinion's agy "Preflight" section.

A CLI that is missing or not signed in doesn't stop the review: replace it with an extra Claude reviewer (see step 5) and launch that one with the others. Don't stop to ask the user to authenticate, as second-opinion does; mention it in the report instead.

agy also serves Claude models. If you can read its configured model (second-opinion's agy "Model and effort" section says where) and it is a Claude model, agy can't be the panel's Gemini reviewer: replace it as if it had failed preflight.

### 3. Launch

Start all three reviewers at once, in one message, leaving out any CLI that failed preflight and launching its substitute instead:

- **Claude:** an Agent call with `model: fable`, whose prompt is the contents of `$DIR/prompt.md`, verbatim.
- **codex:** second-opinion's codex "Core command", as a background Bash task, with `-C <repo root>`, `-s read-only`, the prompt from `$DIR/prompt.md`, `-o "$DIR/codex.md"`, and the event stream to `$DIR/codex.log`. Append `; echo $? > "$DIR/codex.exit"` so you can tell when it has finished and how.
- **agy:** second-opinion's agy "Core command", as a background Bash task, with `--output-format json`, the output to `$DIR/agy.json` and stderr to `$DIR/agy.log`. Add `--add-dir "$DIR/input"` so agy can read the diff, plus the `--add-dir` for the git common directory when the repository is a worktree, as that section explains. Keep `-p` last. Append `; echo $? > "$DIR/agy.exit"`.

Omit model and effort flags for both CLIs, so the user's configuration decides (second-opinion's "Model and effort" sections). Never pass a Claude model to agy.

### 4. Wait

Wait on the exit files of the CLIs you launched, not with `pgrep` -- other agents may be running the same CLIs. Use a bounded loop, backgrounded or via Monitor. With both CLIs launched:

```sh
i=0; until [ -s "$DIR/codex.exit" ] && [ -s "$DIR/agy.exit" ] || [ $i -ge 80 ]; do sleep 15; i=$((i+1)); done
```

Leave out the test for a CLI you didn't launch. 80 rounds of 15 seconds is 20 minutes; a CLI that hasn't finished by then has failed: stop its background task.

Don't cat `codex.log`, `agy.log`, or `agy.json` into context. Take only what you need: `head -15 "$DIR/codex.log"` for the model and effort, `jq -r .status "$DIR/agy.json"` for agy's status, and `jq -r '.response // empty' "$DIR/agy.json" > "$DIR/agy.md"` for its review.

### 5. Check each reviewer, and substitute on failure

A CLI reviewer has failed if:

- it was missing or not signed in at preflight,
- your harness refused to run its command,
- its exit file holds a non-zero code, or it was stopped at the time limit,
- its review is empty: `codex.md` or `agy.md` missing or holding only whitespace, or agy's `status` not `SUCCESS` (check `denied_actions` in `agy.json` to see why).

Replace each failed CLI with an extra Claude reviewer: another Agent call with `model: fable` and the same `$DIR/prompt.md`. Record which reviewer was substituted and why, in a few words (e.g. "codex not on PATH", "agy exited 1", "codex returned an empty review"). The review never blocks on a CLI.

### 6. Check that the repository is unchanged

After every reviewer has finished, run the snapshot commands again into `$DIR/after/` and compare: `diff -r "$DIR/before" "$DIR/after"`.

If anything changed, something edited the repository during the review. A reviewer -- agy above all -- is the likely cause, but the snapshot can't tell: the user or another session may have edited it too. **Stop.** Report what changed (the differing lines, and `git status` for detail), and don't go on to synthesize the review. If you are reviewing your own work, don't go on to address findings or commit either: hand back to whoever you report to. **Never revert the change yourself**: the code under review may itself be uncommitted, and a checkout or reset could destroy it. The caller or the user decides what to keep.

If nothing changed, say so in the report.

### 7. Attribute each review

Name each reviewer by family and, where known, model:

- **Claude:** "Claude (fable)". Number them when there is more than one, e.g. "Claude (fable) #2 (substitute for agy)".
- **OpenAI:** the model and effort from the `codex.log` header, e.g. "OpenAI gpt-6.2-astra, high (codex)".
- **Gemini:** agy's JSON output doesn't name the model; second-opinion's agy "Model and effort" section says where the configured model is recorded. If you can't read it, write "Gemini (agy, configured model)".

Then apply the rules in "Surfacing issues".

## Method in Codex and Antigravity

The cross-model panel is Claude Code only. In Codex and Antigravity, dispatch two subagents of the same family instead, both on the same brief: `brief.md` plus the scope section from step 1. Point the scope section at the change itself, e.g. "branch foo against main, including uncommitted changes", rather than at a diff file, and skip the rest of the Claude Code method: the scratch directory, the preflight, the snapshot, and the CLIs. Run them on the most capable model available: in Codex, use `gpt-6.2-astra`; in Antigravity, use `TypeName: "research"` and `Model: "pro"`. Reviewing is where depth pays off, regardless of which model wrote the code.

## Surfacing issues

Signal-to-noise ratio matters more than completeness. When reporting back to the caller:

- **Consensus** means at least two of the three reviewers independently flagged the same problem -- the same defect, even when they word it differently or point at neighbouring lines. In a two-reviewer panel (Codex, Antigravity), it means both. Agreement between independent reviewers is a strong signal that an issue is real, and stronger when they come from different families: when a substitute Claude reviewer is in the panel, say so for any consensus that rests only on Claude reviewers.
- Drop issues that only one reviewer raised, unless the issue is **serious** -- a correctness bug, security flaw, data-loss risk, concurrency hazard, or significant architectural problem. A serious single-reviewer issue is surfaced only after you have checked its load-bearing claim against the code yourself: read the lines it cites, run the command, check the history. Other models state fabricated facts as confidently as true ones; second-opinion's "Verify before relaying" section explains why and how to check. If the claim holds, surface the issue as promoted for seriousness and say what you checked. If it doesn't, drop it.
- Minor issues and nitpicks (style preferences, naming bikesheds, comment suggestions, micro-optimisations) are surfaced only with consensus.
- Findings from the two targeted checks (comment context leakage and single-use constants) are surfaced even when only one reviewer found them, once you've confirmed them in the diff.

Structure the report like this:

- **Panel:** each reviewer with its attribution, any substitution and why, and, in Claude Code, the result of the unchanged-repository check.
- **Issues:** each with its location, what's wrong, the reviewer(s) that found it, and its label: consensus (2 of 3 or 3 of 3; both, in a two-reviewer panel), promoted for seriousness (with what you verified), or targeted check.
- **Dropped:** a one-line count of single-reviewer issues you dropped, and any you dropped because their claim didn't hold.
