# Diary: Guidance on which model suits which builder, and the codex builder profile

Markus wanted a note on which AI models are good for what across harnesses, to help a lead choose builders. Along the way, a stray uncommitted change to the codex builder definition turned out to come from Codex writing its hook trust into a symlinked profile, and the session ended with the README's install steps switched from linking that profile to copying it, applied on mini5 and mini3.

## Step 1: Decide where the note goes and write it

**Author:** main

### Prompt Context

**Verbatim prompt:** We should add a note about which AI models are good for what across harnesses, to aid in choosing e.g. builders. In the injected AGENTS.md?

**Interpretation:** Markus proposed the injected `/hooks/scripts/AGENTS.md` as the home for a cross-harness model guide and asked whether that's the right place.

**Inferred intent:** Leads in any harness should be able to pick a builder's agent and model with Markus's actual experience behind the choice, not just the defaults of their own model family.

### What I did

I surveyed every model mention in the agent definitions and skills. Each lead definition covers only its own family: `/agents/lead.md` names Opus, Fable, and Sonnet, `/.codex/agents/lead.toml` names astra, sol, and terra, and `/.antigravity/agents/lead.md` defers to agy's configured model. Nothing helped a lead choose between families. I recommended the `rex-delegate` skill over the injected AGENTS.md, and asked Markus for the content, since my own impressions of models newer than my training data would be made up.

Markus answered with one line per model and the reminder that quota often decides. I looked up "Neon" (it's the second Gemini 4 model in `/skills/second-opinion/SKILL.md`) and `aiusage --help`, then added a "Choosing a builder" section before "The flow" in `/skills/rex-delegate/SKILL.md`, dated "as of December 2026". Commit `45ae154`, fast-forwarded into `main`.

### Why

AGENTS.md is injected into every session in every project, and model choice matters only when a lead delegates. `rex-delegate` is read by leads in all four harnesses right before they start a builder, so it has AGENTS.md's cross-harness reach without its context cost. The model names and per-family effort defaults stayed in the lead definitions so that only one place goes stale when a model changes.

### What worked

Asking for the content instead of drafting it. Markus's four lines were more useful than anything I could have inferred, and the "Don't overspecify" memory in `/AGENTS.md` (short, dated, based on experience) shaped the section's size.

### What didn't work

Nothing failed in this step.

### What I learned

"Neon" isn't an obvious model name. Grepping the repo for it found the Gemini 4 line in `second-opinion` faster than guessing.

### What was tricky

Keeping the wording faithful to Markus's: "supposedly economical in token usage" became "said to be economical with tokens", keeping the hedge.

### What warrants review

Read the section in `/skills/rex-delegate/SKILL.md` and check that it doesn't duplicate the `aiusage` paragraph in `/agents/lead.md` in a way that will drift.

### Future work

The codex and Antigravity leads could point at this section for cross-family choices, the way the Claude lead already has its `aiusage` paragraph. crush isn't rated because Markus didn't rate it.

## Step 2: Note when Fable builds

**Author:** main

### Prompt Context

**Verbatim prompt:** Actually, add that Fable is also sometimes used as a builder for very complex work, but generally not, because it's slower and eats a lot of tokens.

**Interpretation:** Extend the Fable entry: usually the lead, sometimes a builder for very complex work, held back by speed and token use.

**Inferred intent:** Keep leads from either never or routinely picking Fable as a builder.

### What I did

Extended the Fable line in a new worktree and fast-forwarded it into `main` as `a9d2d29`. Rereading it, "uses many more tokens than the others" claimed a comparison Markus hadn't made, so I softened it to "uses a lot of tokens", amended the unpushed commit, and moved `main` to the amended commit `82b274a`. Then pushed `45ae154` and `82b274a` on Markus's go-ahead.

### Why

The diary and skill should state what Markus observed, not an embellished version of it.

### What worked

Catching the overclaim before the push, while amending was still harmless.

### What didn't work

My first command ran from the removed worktree of step 1 and was refused:

```
Working directory "/Users/maragubot/Developer/fabrik/.claude/worktrees/builder-models" no longer exists, so this command was not run.
```

After amending in a fresh worktree, the fast-forward into `main` failed, since `main` already held the pre-amend commit:

```
git merge -q --ff-only fable-builder
fatal: Not possible to fast-forward, aborting.
```

`git reset -q --keep fable-builder` in the main checkout fixed it: it moved `main` to the amended commit while keeping the unrelated uncommitted change to `/.codex/agents/builder.toml`. Since the branch was then not merged in the sense `git branch -d` checks, cleanup needed `git branch -D`.

### What I learned

Amending a commit that's already been fast-forwarded into `main` means moving `main`, not merging. A follow-up commit is simpler when the old one is already merged locally.

### What was tricky

Removing a worktree out from under the shell's working directory breaks the next command. Start each command with an explicit `cd` to the main checkout.

### What warrants review

`git log --oneline` on `main` should show `82b274a` directly on `45ae154`, with no trace of `a9d2d29`.

### Future work

None.

## Step 3: Commit the stray codex builder change

**Author:** main

### Prompt Context

**Verbatim prompt:** Commit that too I guess

**Interpretation:** Commit the uncommitted `[hooks.state]` block in `/.codex/agents/builder.toml` that was there at session start.

**Inferred intent:** Clear the dirty working tree.

### What I did

Found that `~/.codex/builder.config.toml` was a symlink to `/.codex/agents/builder.toml`, which explained the change: Codex saves hook trust into the profile it runs with, so "Trust all and continue" in a builder writes hashes into the repo file. I committed the block through a worktree (copied the file in, committed, discarded the identical change in the main checkout, fast-forwarded) as `b9476fe`, and pushed it on Markus's go-ahead. I warned that the hashes change on every fabrik update and are specific to one machine, so the diff would keep coming back.

### Why

Markus asked for it. The warning was there so he could weigh the churn, which he did in the next step.

### What worked

Moving the change through a worktree without a stash: copy, commit, `cmp` to confirm the checkout's copy was identical, `git checkout --` it, then fast-forward.

### What didn't work

Nothing failed, but committing turned out to be the wrong fix, and step 4 reverted it.

### What I learned

The README already warned about this for `[projects]` entries from trust dialogs ("remove it rather than commit it"). The symlink was the root cause of both.

### What was tricky

Nothing beyond the worktree juggling.

### What warrants review

Nothing: step 4 removes the block again.

### Future work

Handled in step 4.

## Step 4: Copy the codex builder profile instead of linking it

**Author:** main

### Prompt Context

**Verbatim prompt:** Okay, I guess remove them and adjust instructions to copy instead of symlink? And then do it.

Followed by: "Push and fix on mini3"

**Interpretation:** Remove the trust hashes from the repo, change the README's Codex install steps from `ln -s` to `cp` for the builder profile, replace the symlink on this machine with a copy, then push and do the same on mini3.

**Inferred intent:** Stop Codex's machine-local state from landing in the repo.

### What I did

In a worktree: removed the `[hooks.state]` block from `/.codex/agents/builder.toml`, changed `/README.md` to `cp .codex/agents/builder.toml ~/.codex/builder.config.toml` and explained why it's a copy and when to copy again, and changed "the README's install steps link it" to "copy it into place" in `/skills/rex-delegate/SKILL.md`. On mini5 I replaced the symlink with a copy taken through it before the commit, so the copy kept the current trust hashes and builders won't ask until the next update. Commit `4520b63`, pushed.

On mini3 (over `ssh mini3`), `~/.codex/builder.config.toml` didn't exist at all, so `codex -p builder` couldn't have worked there. I fast-forwarded mini3's clean fabrik clone to `4520b63` and copied the profile in. The `~/.codex/agents` directory symlink stayed on both machines, since Codex doesn't write to agent definitions there.

### Why

A copy keeps Codex's writes (hook trust, trusted projects) local to the machine. The trade-off is that the profile no longer follows changes to the builder definition, so the README now says to copy it again when the definition changes.

### What worked

Copying through the symlink with `cp -L` into the scratchpad, then removing the link and copying back, preserved the existing trust on mini5.

### What didn't work

The first attempt to push and inspect mini3 got a one-off refusal from the auto mode classifier:

```
This is not a judgement against Bash. Repeat the identical Bash call once now; it will be reviewed with the repository it runs in.
```

The retry then hit the removed-worktree error again (`Working directory ".../codex-profile-copy" no longer exists`). The third run, with an explicit `cd` to the main checkout, went through.

### What I learned

mini3 had never had the builder profile installed, only the `~/.codex/agents` symlink. Checking another machine before "fixing" it showed that there was nothing to replace, only something to add.

### What was tricky

The profile is now stale by design. If the builder's model or role changes, codex builders keep running the old copy until someone copies it again, and nothing reminds them.

### What warrants review

Check the Codex section of `/README.md` for accuracy, and on a machine with Codex, check that `ls -l ~/.codex/builder.config.toml` shows an ordinary file and that `codex -p builder` starts a builder on `gpt-6.3-astra`.

### Future work

The MacBook Pro hasn't been checked and may still have the symlink. The session-start hook could refresh the copied profile when the builder definition changes, keeping its `[hooks.state]` block, if stale copies turn out to bite.
