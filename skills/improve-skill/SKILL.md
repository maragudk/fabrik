---
name: improve-skill
description: Review the current conversation for fabrik skills, sub-agents, hooks, or injected guidance that could be improved (corrections, friction the user had to manually flag, missed triggers, anything else worth flagging), discuss the findings with the user, and fix the accepted ones on a branch in a worktree of the local fabrik checkout. Use when the user invokes /improve-skill or asks to make a skill (or another part of fabrik) better, smarter, or less friction-prone. May also be suggested at end of session if there's concrete signal that a skill or another part of fabrik underperformed; otherwise stay silent.
license: MIT
---

# Improve skill

A skill for incrementally improving fabrik based on what just happened in the current conversation. The premise: every real session is a free user study. If a skill underperformed -- gave incomplete advice, missed something the user had to ask for manually, didn't trigger when it should have -- that's signal worth turning into a concrete improvement. The same goes for fabrik's sub-agents, its hooks, and the guide its session-start hook injects (`hooks/scripts/AGENTS.md`).

This skill harvests that signal, discusses it with the user, and lands the accepted fixes on a branch, in a worktree of the local fabrik checkout. Nothing is merged or pushed without the user.

## When to use

**Primarily user-invoked.** The user runs `/improve-skill` or says things like "make the X skill better", "the define-task skill should ask fewer questions", "this skill missed something". They may also bring their own idea about what to fix; that idea joins the findings list rather than replacing it.

**Proactively suggest at end-of-session moments only when there's concrete signal.** Examples of concrete signal:

- The user corrected output that came from a skill's guidance
- The user asked manually for something the invoked skill should have done unprompted
- The assistant supplemented with knowledge that's literally another skill's job (a missed trigger)
- An invoked skill produced something out of date, contradicted another skill, or confused the assistant

No signal, no suggestion. Be quiet by default: only speak up when there's something specific to point at.

## Step 1: Gather signals from the conversation

Read back over the current conversation. The candidate set is *any part of fabrik the conversation gives signal about* -- a skill, a sub-agent, a hook, or the injected guide -- whether it was used or not. A candidate ends up on the list one of two ways:

- **It was used** (invoked, spawned, or run), and something was off.
- **It should have been invoked but wasn't**, inferred from the assistant supplementing with knowledge that's literally another skill's job.

For each candidate, look for these signal types:

1. **Corrections.** Places where the user pushed back on output that came from its guidance ("no", "stop", "not like that"), or where the assistant changed approach mid-task because of feedback.
2. **Manual asks it should have covered.** Moments where the user explicitly requested something within its stated scope but it didn't do it unprompted. These are friction-reduction wins -- if it had simply done the thing, the user wouldn't have had to interrupt.
3. **Missed triggers.** A skill that obviously should have fired didn't, inferred from the assistant supplementing with knowledge already documented in another skill.
4. **Anything else worth flagging.** The above aren't exhaustive. Outdated examples, confusing phrasing, contradictions with another skill, missing cross-references, stale tool names -- if it would clearly improve fabrik, flag it. Don't omit a real observation because it doesn't fit a category.

Why all of these matter: fabrik gets better over time only if friction translates into edits. The model is the witness to its own confusion and the user's corrections; this skill is the mechanism for turning that into a diff.

## Step 2: Present findings to the user

Summarise each finding as a one-line entry:

```
[name]: [what was observed in the conversation] -> [proposed change type: trigger / content / structure / redesign]
```

Show the full list to the user, ask which to act on, and accept any extras the user wants to add. If the user invoked with a specific idea, fold it into the same list as another finding -- don't drop the conversation-derived ones in favour of the user's idea.

If after the pass there are no findings, say so plainly and stop. Don't manufacture work.

## Step 3: Classify each accepted finding

Each finding the user wants to act on is either fixed or dropped. Classify each as one of:

- **Concrete fix** -- the right change is clear (description tweak, added example, rule clarification, missing cross-reference, fixing a stale fact). Fix it (Step 5).
- **Fuzzy / redesign** -- the signal is real but the right fix isn't obvious, or the change is structural enough to deserve discussion before code ("split this skill in two", "the trigger model is wrong"). Discuss it in chat first. If the discussion converges on a concrete change, fix it; if it doesn't, drop it. That's fine: don't park it anywhere.

The user has the last word: a concrete fix they would rather not make is dropped too.

By default, batch: one branch covers every fix from an invocation, even when it touches several parts of fabrik -- keeps review batched. But if the user wants to act on findings one at a time (e.g. "let's take those one at a time"), a branch per finding is fine; follow the user's preference.

## Step 4: Find the fabrik checkout

Fixes land in the local fabrik checkout that this session loaded the plugin from. This skill's base directory, which the harness gives you when it loads the skill, is `<checkout>/skills/improve-skill`, so the checkout is two levels up. Use that path rather than a hardcoded one; the skill assumes such a checkout exists.

Other sessions work in that checkout, and every running session loads fabrik from it, so all changes happen in a worktree, never in the checkout itself.

## Step 5: Fix findings on a branch

Spawn a sub-agent to make the fixes; don't edit the checkout yourself. The sub-agent works in its own worktree of the checkout, on a new branch named `improve-skill/<slug>`, and commits there. `<slug>` is a short kebab-case description of the change (e.g. `define-task-one-question`). How it gets the worktree depends on where this session runs:

- **Anywhere but a fabrik worktree** -- another project (worktree or not), or the fabrik checkout itself. The sub-agent creates the worktree and branch:
  ```bash
  git -C <checkout> worktree add .claude/worktrees/improve-skill-<slug> -b improve-skill/<slug> main
  ```
- **Inside a fabrik worktree** -- the working directory is under `<checkout>/.claude/worktrees/`. The harness refuses git commands aimed at the checkout from here, so spawn the sub-agent with worktree isolation (in Claude Code, the Agent tool's `isolation: "worktree"`). That worktree starts from `origin/main`, so the sub-agent first renames its branch and resets onto local `main`, which may hold unpushed commits:
  ```bash
  git branch -m improve-skill/<slug>
  git reset --hard main
  ```
  Don't leave this session's worktree to take the first path instead: that disrupts any sub-agents already running in it.

The sub-agent starts with none of this conversation, so the brief has to carry:

- **Where to work.** The checkout path, and the commands above for this session's case. All edits happen inside the worktree.
- **What to change, and why.** For each finding: the skill, sub-agent, hook, or guide it concerns, what was observed in the conversation, the change agreed with the user, and the reasoning behind it. Pass on the notes on tone below.
- **Fabrik's conventions.** Have it Read `AGENTS.md` at the worktree root (`CLAUDE.md` is a symlink to it) before editing, and follow it: README entries, the three sub-agent formats kept in sync, hooks kept in sync across both `hooks.json` files, and so on. The harness loaded the *user's current project's* AGENTS.md/CLAUDE.md at session start, not fabrik's, so nothing else gives the sub-agent fabrik's rules.
- **Where to stop.** After committing on the branch. The user reviews before anything lands, so the sub-agent doesn't merge, doesn't push, and leaves the worktree in place, whatever `AGENTS.md` says about merging finished work. It reports the branch name, the worktree path, and what it changed.

## Step 6: Report

Tell the user the branch name, the worktree path, and a line per finding on what changed. Merge nothing yourself. Merging, pushing, and cleaning up afterwards are the user's call.

## Notes on tone

- Be specific. "The define-task skill could ask one question at a time" is useless without pointing at where in the conversation that mattered. Cite the moment.
- Generalise from the example. The fix is one diff that will affect every future session -- write it for that universe, not just this conversation.
- Keep edits surgical. If a finding is "the example is stale", change the example; don't rewrite the section. Big rewrites get discussed first.
- Don't pad. If there's one finding, the fix is one small change. That's fine.
