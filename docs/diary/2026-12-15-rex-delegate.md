# Diary: builders and writers in Rex tabs

Until now a lead delegated to builders and writers as sub-agents of its own harness. That ties a builder to the lead's model family, and a sub-agent that stops on a question is awkward to continue. Markus wanted builders and writers to run as full coding agents in tabs of the lead's Rex session instead, so a lead can hand a task to Claude Code, codex, or agy, whichever suits it. This diary covers finding out how to do that, trying it, and the change it led to: the `rex-delegate` skill, new delegation paragraphs in the three lead definitions, and builder and writer definitions that report to a file.

## Step 1: Find out how to drive coding agents through Rex, and try it

**Author:** main

### Prompt Context

**Verbatim prompt:** When the lead uses builder or writer subagents (for both claude code, codex, and agy), those should use rex tabs in the same session instead of delegating through a (proxy) subagent. 1. Figure out the best way to do that in rex, including how to best start the session, use git worktrees so they're able to commit etc., how to best interact with it (rex has various ways, both reading the terminal screen and a stream of events I think), etc. Basically, how we best take the existing flow, but adapt it to using rex underneath. 2. Try that out with you as the driver in the lead role, with a claude code builder, an agy builder, and a codex builder. Use cheap test models where possible. 3. Report back to me what changes we need to make in this repo for that to work well. The aim is to be able to use builders from different coding agent models more reliably, so we can delegate to them for different tasks. That may also include the second-opinion skill running in rex instead, and maybe also the code-review skill. Any questions before you start?

**Interpretation:** Research first, then a real trial with me as lead and one builder from each family, then a list of changes. No changes to fabrik yet.

**Inferred intent:** Make cross-family delegation dependable enough to use daily, with Rex as the common layer under all three CLIs.

### What I did

I read Rex's own guide (`rex skill show`) and tried its ways of watching a program: the screen (`rex capture`), the event stream (`rex events`), and the program status that each CLI reports to Rex through OSC 7501 (`rex block call -b <block> program_status`). Then I ran three rounds in a throwaway Go repository at `~/Developer/fabrik-rex-trial`, with rex 1.0.1, Claude Code 2.1, codex 0.177.4, and agy 1.5.31:

1. Me as lead, with a Claude Code, a codex, and an agy builder in parallel, each in a worktree of its own and each with one small function to write. The codex builder's brief had a planted open question.
2. A codex lead with a Claude builder, and an agy lead with a codex builder, both following a written recipe, to see whether the flow survives a lead that isn't me.
3. The same two leads again, with an agy builder and a codex builder, after fixing what round 2 broke.

I wrote a small polling script for the wait, which became `/skills/rex-delegate/scripts/rex-agent-wait`. On the side I had a sub-agent research how codex and agy update an installed plugin, and corrected `/skills/second-opinion/SKILL.md`, which called `codex exec review` read-only (commit `50da8d1`).

### Why

The three CLIs differ in how they start, what they trust, and how they sandbox, and none of that is visible from documentation alone. The second and third rounds mattered because a flow that only works when I drive it is no use to a lead on another model.

### What worked

- Program status is the right signal for waiting. All three CLIs report `working`, `done` at the end of a turn, and `blocked` with a kind (`permission`, `question`) when a prompt is up. Polling it is simpler and more reliable than following the event stream or reading the screen.
- A report file with `STATUS: done` or `STATUS: question` on its first line tells a finished turn from a waiting one, which Rex can't.
- A builder that asks a question stays alive in its tab. The lead answers with `rex send` and Enter, and the builder carries on with its context. In round 1 the codex builder asked after 22 seconds and finished 49 seconds after the answer.
- Starting each CLI with its role: `claude --agent fabrik:builder`, `codex -p builder` (a profile linked to `/.codex/agents/builder.toml`), and `agy --agent builder`.
- Each CLI's own auto mode: `--permission-mode auto` for Claude Code, `--approve-for-me` for codex, and agy's default.
- All three rounds ended with the builders' branches merged and `go test ./...` passing. Round 3 needed no recovery by the lead.

### What didn't work

- `rex send --submit` is in Rex's guide but not in 1.0.1: `unknown flag: --submit`. `rex send` followed by `rex send-key enter` works.
- An Enter sent straight after `rex send` was swallowed by codex as part of the paste, and the answer sat unsent for about two minutes. A one-second pause before the Enter fixed it.
- agy raised a trust dialog for each new worktree, and the turn after accepting it ran in agy's scratch directory with no workspace and no status. Fix: `--settings '{"trustedWorkspaces":["<worktree>"]}'`.
- agy in a worktree: `fatal: not a git repository: (null)`, because its sandbox hides the main checkout's `.git`. Fix: `--add-dir <main checkout>/.git`.
- codex in a worktree fails its first commit on `.git/worktrees/<name>/index.lock: Operation not permitted`, since a worktree's index lives in the main checkout, outside the sandbox. `--add-dir` on `.git` didn't help. It usually retried with approval, but once it reported the failure and stopped, and the agy lead committed for it. Telling it up front to run `git add` and `git commit` with escalated permissions worked three times out of three.
- `claude --add-dir <dir> "<prompt>"` took the prompt as a second directory, and raised a trust dialog that reports no status at all. Claude Code in auto mode reads and writes the handoff directory without the flag, so the flag is simply left out.
- Rex's session-start hook tells every agent to name the session after its task, so builders renamed the lead's session. An instruction in the brief came too late; one in the launch prompt worked.
- The wait script printed `gone` and exited 0 inside agy's sandbox, where Rex's socket is blocked. It now checks `rex whoami` first and exits 2.
- A sandboxed `git worktree add` by the agy lead created the branch and then failed on the directory, so the retry failed on `a branch named ... already exists`.
- `fabrik:builder` refused to ask a question through its question tool, because its definition said it was a background sub-agent that can't ask.

### What I learned

- A top-level `claude --agent` session takes the model from the agent definition but not the effort: `fabrik:builder` came up on Opus at `medium`, not the definition's `high`. `--effort` has to be passed.
- From an isolated Claude Code worktree, the Write tool and `git -C` into a sibling worktree are refused, but `git worktree add` to a sibling path, shell redirection, and Read work. So a lead can create and remove builder worktrees but should integrate through branches.
- Claude Code and codex don't ask for trust in a worktree under a trusted project. agy trusts exact paths.
- codex updates a Git marketplace only when its background server starts, and agy never updates a plugin installed from a Git URL. Step 3 deals with that.
- `codex exec review` runs in the workspace-write sandbox. Forcing it read-only with `-c sandbox_mode="read-only"` makes git fail, and the review comes back without having read the diff.

### What was tricky

Telling "finished" from "idle before the first turn". agy reports `idle` at startup, so the wait script counts `idle` as finished only once it has seen `working`, and gives up after 90 seconds of idle. A dialog that reports nothing is a third case, `silent`, after 30 seconds without any status.

The screen misleads. Claude Code and codex draw on an alternate screen without scrollback, and a capture can show a greyed-out prompt suggestion that reads like typed input. The screen is for unblocking a stuck tab, not for results.

### What warrants review

Nothing in the repository from this step except the `second-opinion` sentence, which is already pushed. The trial repository and its tabs are gone. The machine setup the trial needed stays: fabrik installed in codex and agy, `~/.codex/agents`, `~/.codex/builder.config.toml`, `~/.codex/writer.config.toml`, and `~/.gemini/config/agents` linked to the main checkout, and Rex's hook installed for codex.

### Future work

Not tried: a writer in a tab, a builder's cross-model self-review from inside a tab, long tasks, and an agy lead with a Claude or agy builder. Markus decided against more trials; the first real feature will exercise them.

## Step 2: Write the skill and move the definitions to Rex tabs

**Author:** main

### Prompt Context

**Verbatim prompt:** Yes, but take care not to overspecify stuff. Both the harnesses and rex itself can change behavior any time, it's better to rely on the models figuring stuff out.

**Interpretation:** Build what the walk-through of the trial report settled, and keep the new texts to the goal and the traps actually hit, with their reasons. The other decisions came one at a time in that walk-through: worktrees under `.claude/worktrees/`, model and effort from the agent definitions, the skill-creator skill for the new skill, Rex as a requirement with no sub-agent fallback, builders that still spawn writer sub-agents, tabs never focused, and `second-opinion` and `code-review` left alone.

**Inferred intent:** A flow that keeps working when a CLI or Rex changes a flag, because the lead understands why each step is there and can look up the rest.

### What I did

I wrote `/skills/rex-delegate/SKILL.md` with the skill-creator skill and bundled the wait script as `/skills/rex-delegate/scripts/rex-agent-wait`. The skill gives the flow in six steps (worktree, brief, tab, wait, report, finish), one launch line per CLI with the reason for each flag, and a short section for a lead that is itself sandboxed.

In `/agents/lead.md`, `/.codex/agents/lead.toml`, and `/.antigravity/agents/lead.md`, the paragraphs about spawning, parallel worktrees, models, questions, fresh builders, and cleanup now describe tabs. A lead outside Rex says so and stops. Research, exploration, and chores still go to ordinary sub-agents.

In the builder and writer definitions on all three platforms, the "background sub-agent" wording is gone, along with `background: true` on the Claude Code builder and the `git reset --hard <lead-branch>` paragraph, since the lead now makes the worktree from its own branch. They write a report to the file the brief names, with `STATUS: done` or `STATUS: question` alone on the first line, and leave the Rex session's name alone. The writer definitions cover three callers: a lead in a tab, a builder that spawns it as a sub-agent, and the user.

`/README.md` got the skill entry, the two codex profile links, and a line that a lead needs a Rex terminal. `/AGENTS.md` got a memory entry for the preference against overspecifying.

To check the final texts, I ran a Sonnet lead (`claude --plugin-dir <this worktree> --agent fabrik:lead --model sonnet --effort medium`) in a fresh throwaway repository, and asked it for two functions from two parallel builders, a Claude Code one on Haiku and a codex one on `gpt-6-luna`, with an open question planted for the codex builder.

### Why

The skill holds what is specific to Rex and the three CLIs, so the lead definitions only say that delegation goes through tabs and what that changes for the lead. That keeps the volatile details in one file.

### What worked

The Sonnet lead got through the whole flow in about two and a half minutes without help: two worktrees, two briefs, both tabs, a codex trust dialog that the wait reported as `blocked permission` and the lead answered after reading the screen, the builder's `STATUS: question`, the answer in the tab, both merges, `go test ./...` passing, and tabs, worktrees, and branches removed. Both builders committed their own work. The session's name stayed as it was.

`claude --plugin-dir <worktree>` loads the worktree's copy of fabrik over the installed one, skills and agent definitions included, which made it possible to test before merging.

### What didn't work

codex wrote the trust it was granted into the profile file. The trial used a temporary profile link, `~/.codex/builder-trial.config.toml`, pointing at this worktree's `/.codex/agents/builder.toml`, and after the run that file ended with:

```
[projects."/Users/maragubot/Developer/fabrik-rex-trial"]
trust_level = "trusted"
```

I removed it. With the real links, the same would land in the main checkout's `builder.toml`. It needs a trust dialog to happen, which a worktree under an already trusted project doesn't raise. The README's install steps now mention it.

### What I learned

The lead's notes asked for more detail in the skill: the codex trust dialog, `GOCACHE` under codex's sandbox, the lead's branch name. I added only one of its points, that the wait returns for the first agent and has to be run again for the others. The rest the lead had worked out by itself from the general advice to read a blocked tab's screen, which is the behaviour the skill is meant to rely on.

### What was tricky

Where the sentence about codex and git belongs. I had put it in the codex builder definition as well as in the skill's launch line, but the trial lead copied the launch line, so only that placement has been tested. I took it out of the definition again.

The writer has to read correctly for three callers at once. Naming a report file in the brief is what marks the tab case; without one, the final message is the report, as before.

### What warrants review

- `/skills/rex-delegate/SKILL.md`: whether it is short enough, and whether any launch flag is stated as a rule rather than an example.
- The delegation paragraph in each lead definition, including the default family ("Use Claude Code unless the user asks for another family or the task calls for one", and the equivalents for codex and agy).
- `/agents/writer.md` and its two ports, for the three-caller wording.
- The check above covered a Claude lead with Claude and codex builders. The codex and agy lead definitions and the agy builder and writer definitions are untested in their new form; `agy --agent` and `codex -p` read the main checkout's copies, so they can only be tried after the merge.

### Future work

The skill has no stored eval cases. A run needs a Rex terminal and live CLIs, which `claude plugin eval` doesn't provide, so the check stays a manual trial for now.

## Step 3: Run the session-start hook in Codex again, and update fabrik in Codex and Antigravity

**Author:** main, from the report of the builder `self-update`, which ran in a Rex tab and a worktree of its own and skipped the diary

### Prompt Context

**Verbatim prompt:** Make sure the fabrik plugin auto-updates for agy and codex, not sure how that works

**Interpretation:** Find out how each of the two updates an installed plugin, and close the gap. Research showed neither does it reliably, and Markus said yes to doing it from fabrik's own session-start hook. On the way I had found that Codex 0.177.4 doesn't run that hook at all, so that had to be fixed first.

**Inferred intent:** A builder started in Codex or agy should run the same fabrik as the lead that started it, without anyone remembering to update.

### What I did

I gave the work to a Claude Code builder through the new flow: a worktree on its own branch, a brief in a handoff directory, a tab started with `claude --agent fabrik:builder --effort high --permission-mode auto`, and the wait script. It finished without questions, and I cherry-picked its three commits onto this branch, resolving one conflict in `/README.md` where we had both edited the Codex install steps.

The builder added `/.codex-plugin/plugin.json`, a Codex manifest that declares the SessionStart hook inline as `${PLUGIN_ROOT}/hooks/scripts/session-start.sh --codex`. In `/hooks/scripts/session-start.sh` it added the `--codex` flag and an `update` function that the script starts in the background, in Codex and Antigravity modes only, just before printing its output. In Codex it runs `codex plugin marketplace upgrade maragu`. In Antigravity it runs `git pull --ff-only --quiet` in the plugin directory, but only if that directory has a `.git` directory of its own and is a shallow clone. `/hooks/test/test-git-hooks.sh` got a self-update section with `codex` and `git` stubs on `PATH`, and `/AGENTS.md` and `/README.md` now describe three hook files instead of two.

### Why

Codex reads `.codex-plugin/plugin.json` before `.claude-plugin/plugin.json`, and a `hooks` entry in the manifest switches off its fallback to `/hooks/hooks.json`, the file it choked on. The two alternatives both hurt Claude Code: a `hooks` entry in `.claude-plugin/plugin.json` would run the hook twice there, and Claude Code needs the `modules` key in `/hooks/hooks.json`.

The guards on the Antigravity pull exist because `agy plugin install <local dir>` copies the directory with its `.git`. For a worktree, that is a file pointing at the development checkout, so a pull in the "installed copy" would move a branch in the development repository. `agy plugin install <url>` makes a shallow clone with a real `.git` directory, and only that is pulled.

### What worked

- A real Codex session in a throwaway `CODEX_HOME` ran the hook: stderr showed `hook: SessionStart Completed`, and the model quoted the "Current machine" sentence that only the hook injects. The same setup at the old commit gave the parse warning and no hook.
- The Codex update, end to end: with Codex's own startup upgrade cut off from the test upstream, the hook's call upgraded the marketplace snapshot and the installed copy, and the next session saw the new version.
- The Antigravity update: `agy plugin install` from a URL made a shallow clone, and the exact hook command fast-forwarded it after a new upstream commit, silently.
- `bash hooks/test/test-git-hooks.sh` gives 394 passed, 0 failed, and `claude plugin test .` 40 pass, on the combined branch too. The builder checked that removing the shallow guard, the `.git` guard, or the mode gate each fails tests.
- The builder's cross-model review ran from inside its tab, with all three reviewers, and found real faults that it fixed: the `PLUGIN_ROOT` heuristic beat `--codex`, the background pull raced the script's own reads, and the shallow check alone passed for agy's copy of a worktree of a shallow checkout.

### What didn't work

- `codex exec` without `< /dev/null` hung for five minutes on `Reading additional input from stdin...`.
- A real agy session couldn't run in a throwaway `HOME`: `Error: authentication timed out.` So the Antigravity side is verified by running the hook command in a clone that agy made, not inside an agy session.
- `agy plugin install https://git.invalid/fabrik.git` failed with `Error: failed to parse GitHub URL: currently only supports github.com: git.invalid`, so the test upstream had to stand in for a github.com URL through `url.insteadOf`.

### What I learned

- Codex sets `CLAUDE_PLUGIN_ROOT` as well as `PLUGIN_ROOT`, so only the flag tells it from Claude Code.
- `codex exec` runs Codex's own marketplace upgrade at startup. The hook's upgrade matters for interactive sessions that attach to a long-running background server.
- Codex ties its trust in a plugin's hooks to a hash of the whole plugin. After every fabrik update, an interactive Codex session starts with a blocking "Hooks need review" prompt (`blocked permission` in Rex), and the hook doesn't run until it is trusted. I confirmed that in a tab: choosing "Continue without trusting" lets the session go on. Before this change Codex never asked, because it couldn't parse the hook file at all.
- agy's install turns the `CLAUDE.md` symlink into a regular file, so its clone always shows ` T CLAUDE.md`. That blocks a fast-forward only if a commit changes that symlink.

### What was tricky

Proving that the hook's upgrade did anything when `codex exec` upgrades by itself. The builder gave the session a git config that couldn't reach the test upstream, and only the hook's `codex` call, through a wrapper on `PATH`, one that could.

The hook review prompt meets the tab flow head on: a codex builder started after a fabrik update stops at that prompt. The skill now tells the lead to continue without trusting and to tell the user, since trusting hooks is the user's decision.

### What warrants review

- `update` and the mode `case` in `/hooks/scripts/session-start.sh`, and `/.codex-plugin/plugin.json`.
- The self-update section at the end of `/hooks/test/test-git-hooks.sh`.
- Whether the "Hooks need review" prompt after each update is acceptable in daily Codex use. Starting codex builders with `--dangerously-bypass-hook-trust` would avoid it in tabs, at the price the flag's name states. I left that out.
- `agy plugin validate .` reports two errors that predate this change: `agents/builder.md` and `agents/writer.md` use the model tiers `opus` and `fable`, which Antigravity doesn't know.

### Future work

The update can't be watched working in a real agy session until this is pushed and the installed clone on a machine falls behind.

## Step 4: Let the lead trust fabrik's hooks in codex

**Author:** main

### Prompt Context

**Verbatim prompt:** The lead should always trust fabrik hooks

**Interpretation:** When a codex tab stops at "Hooks need review", the lead trusts the hooks that come from fabrik instead of continuing without them, as step 3 had it.

**Inferred intent:** Codex builders should run with fabrik's session context without Markus having to approve the hook after every fabrik update.

### What I did

I looked at codex's review screen in a tab, with the throwaway `CODEX_HOME` from step 3, and then changed the codex bullet in `/skills/rex-delegate/SKILL.md`: the lead opens the review, trusts the hooks whose source is the fabrik plugin, leaves any other hook untrusted, and tells the user about those.

### Why

The startup prompt offers "Trust all and continue", but it only says how many hooks are new or changed, not whose they are. The review screen names each hook's source (`Plugin - fabrik@maragu`), so the lead can keep the standing permission to fabrik's hooks.

### What worked

In the tab, "Review hooks", Enter on the SessionStart row, and `t` on the hook turned its trust from `New hook - review required` to `Trusted`.

### What didn't work

Nothing failed.

### What I learned

The prompt given on the command line ran as soon as the review opened, before the hook was trusted. So the session in which the lead grants the trust probably still runs without the hook, and the next one has it. I didn't check whether "Trust all and continue" runs the hook in the same session.

### What was tricky

How much of the screen to describe. The skill says what to trust and why, and leaves the keys to the screen, which shows them.

### What warrants review

The reworded bullet under "codex" in `/skills/rex-delegate/SKILL.md`. Step 3 of this diary still describes the earlier advice, to continue without trusting; this step replaces it.

### Future work

If the first session after an update matters, the lead could close that tab and start the builder again once the hook is trusted.

## Step 5: Trust all hooks at codex's prompt instead of reviewing them

**Author:** main

### Prompt Context

**Verbatim prompt:** Trust all and continue

**Interpretation:** At codex's "Hooks need review" prompt the lead picks "Trust all and continue", not the review that step 4 described. This answered my question after I had checked what each choice does to the session that is waiting.

**Inferred intent:** The first codex builder after a fabrik update should already run with fabrik's session context, and the lead shouldn't have to restart it.

### What I did

I made two throwaway `CODEX_HOME` directories with fabrik installed from the main checkout as a local marketplace, so its hook was new in both, and started codex in a tab with each, with a prompt asking for the "Current machine" sentence that only the hook injects. In the first I went through "Review hooks" and trusted the hook; in the second I chose "Trust all and continue". Then I rewrote the codex bullet in `/skills/rex-delegate/SKILL.md`.

### Why

Step 4 left open whether the session in which trust is granted runs the hook. It decides whether a builder started right after an update is a full fabrik builder.

### What worked

"Trust all and continue": the session showed `Hook · Welcome to fabrik.` and answered `In this session, you're running on: Mac mini (hostname mini5).`

### What didn't work

"Review hooks", then trusting the hook: the session answered `NONE`. Codex starts the session as soon as the review opens, before anything in it can be trusted.

### What I learned

At that prompt, the keys `1` and `3` confirm at once, but `2` only moved the selection and needed Enter. The skill doesn't say which keys to press.

### What was tricky

The trade. The prompt says only how many hooks are waiting, not whose, so "Trust all" can trust a hook that isn't fabrik's. I proposed keeping the review and restarting the builder afterwards; Markus chose "Trust all and continue".

### What warrants review

The codex bullet about hooks in `/skills/rex-delegate/SKILL.md`. It replaces the advice in steps 3 and 4.

### Future work

None.

## Step 6: Bring this machine up to date after the push

**Author:** main

This step and the next happened between steps 4 and 5; they are written down afterwards.

### Prompt Context

**Verbatim prompt:** Restart the codex background server, and install the updates for me, and trust codex hook for me

**Interpretation:** Do on mini5 what I had listed as left for Markus after the push: get Codex and agy onto the pushed fabrik, and approve the hooks Codex was going to ask about.

**Inferred intent:** Have the machine where leads run ready to use the new flow, without a round of prompts the first time a Codex builder starts.

### What I did

I restarted Codex's background server with `codex app-server daemon restart`, after checking with `ps` that no Codex session was attached to it. The old server, pid 88852, had been up since 14 December 12:06; the new one is pid 49583. I then ran `codex plugin marketplace upgrade maragu` and, for agy, `agy plugin install https://github.com/maragudk/fabrik`.

To trust the hook I started `codex -m gpt-6-luna` in a Rex tab in the fabrik checkout, went from "Hooks need review" into the review, and trusted the one hook that was waiting, with source `Plugin - fabrik@maragu`. A second tab with a one-line prompt checked the result.

### Why

Codex refreshes a Git marketplace only when its server starts, and the installed agy copy still had the old hook, which can't update itself. Both needed one manual push over the line before the self-update from step 3 takes over.

### What worked

- The restart alone brought Codex's snapshot of the marketplace from `50da8d1` to `7229bf2`; the upgrade command answered ``Marketplace `maragu` is already up to date.`` The installed copy had `.codex-plugin/plugin.json` and the `rex-delegate` skill.
- agy's install replaced the existing one and moved it from `7355430` to `7229bf2`, with 29 skills, 1 agent, and 1 hook.
- The fresh Codex session started without a review prompt, showed `Hook · Welcome to fabrik.`, and answered `In this session, you're running on: Mac mini (hostname mini5).`

### What didn't work

Nothing failed.

### What I learned

- The review listed two SessionStart hooks. Rex's own, "Loading Rex terminal context" from `~/.codex/hooks.json`, was already trusted and active, so only fabrik's needed review. I had expected both to.
- The daemon's helper process from 14 December, `codex app-server daemon pid-update-loop` (pid 88864), was still running after the restart. I left it alone.

### What was tricky

Whether to restart at all. Earlier I had not, because other agent sessions on this machine might have been using the server. This time Markus asked for it, and `ps` showed only the server itself.

### What warrants review

Nothing in the repository. On the machine: `codex plugin list` shows `fabrik@maragu` installed and enabled, and `agy plugin list` shows fabrik with 29 skills.

### Future work

Codex will ask again after the next fabrik update, since its trust is tied to the plugin's contents. Step 5 settles what a lead does then.

## Step 7: Put the Rex setup in the README, and close the open ends

**Author:** main

### Prompt Context

**Verbatim prompt:** This is the main machine where this will be used. But make sure setup instructions are somewhere in the repo.

**Interpretation:** No setup on other machines now. Check that everything a machine needs for the tab flow is written down in the repository, and add what is missing.

**Inferred intent:** Be able to repeat today's setup on another machine later from the README alone.

### What I did

I compared what mini5 has against the install steps in `/README.md`. The Codex and agy installs, the two Codex profile links, and the agy agents link were there. Rex was not, so I added a "Rex" section after the Antigravity one: run the lead in a Rex terminal, and `rex skill setup` to install Rex's skill and session-start hook (commit `613769e`).

This came out of going through the remaining open ends one at a time with Markus. The others were settled without changes: the untried definitions wait for the first real feature, the two `agy plugin validate .` errors stay, and the trust entries for the deleted trial paths in `~/.claude.json` stay.

### Why

The lead definitions and the skill say a lead needs Rex, but nothing told a reader how Rex gets into each harness.

### What worked

`rex skill status` gave the facts for the section: Rex installs a skill and a hook for Claude Code and Codex, a skill only for OpenCode and Pi, and has no entry for Antigravity. So the section says that `rex skill show` prints the same guide in agy.

### What didn't work

Nothing failed.

### What I learned

The `agy plugin validate .` errors come from agy reading the Claude Code definitions in `/agents/`: `Invalid model tier opus. The loader skips this agent`, and the same for `fable`. That is harmless, because agy takes builder, lead, and writer from the linked `/.antigravity/agents/`, and `agy agents` lists all three.

### What was tricky

Nothing.

### What warrants review

The "Rex" section in `/README.md`.

### Future work

None.
