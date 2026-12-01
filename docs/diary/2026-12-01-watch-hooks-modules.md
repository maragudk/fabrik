# Diary: resource and session watch hooks modules

Markus asked whether harness plugins can raise an interrupt, for example to warn about disk space or CPU load. That turned into two Claude Code hooks modules in fabrik: `resource-watch`, which tells a session about machine-wide resource trouble, and `session-watch`, which nudges a `fabrik:lead` session to export and compact as its context fills. Along the way, the injected `AGENTS.md` learned that many sessions share a machine, and the s4ql lead's ad-hoc watch loop was folded into `resource-watch` with thresholds Markus chose one by one.

## Step 1: Find out what a plugin can do

**Author:** main

### Prompt Context

**Verbatim prompt:** Can harness plugins create an interrupt? For example, to warn about disk space usage or CPU load.
**Interpretation:** Can a Claude Code plugin act on its own, outside of an event it reacts to, and get the model's or Markus's attention?
**Inferred intent:** Replace the hand-rolled background shell loops that agents run to watch the machine with something built into the harness.

### What I did

Loaded the `plugin-authoring` skill and read its API declarations (`types/claude-code.d.ts`, about 14,000 lines, in the skill's bundled folder) and `reference.md`. The relevant pieces: a mod (a plugin whose hooks are a TypeScript module) can run timers with `$.clock.every`, run commands with `$.process.run`, and reach the session in escalating ways: `$.ui.status` and `$.ui.toast` (quiet), `$.ui.notify` (native notification), `$.session.append` (a reminder the model reads at its next call), `$.prompt.submit` (a prompt; with `wait: false` it enters the running turn), and `$.turn.abort` (cancel the turn).

Follow-up questions settled the shape: everything is per session (each session runs its own copy, nothing broadcasts), Markus doesn't want notifications at all, and the warnings should be informational with no "all's well" reporting. That pointed at `$.session.append` alone. For "already warned" state, `$.state` survives reloads within a session, where module variables don't, and `$.store` is cross-session, which is wrong here.

### Why

Fabrik's existing hooks are shell commands that run on an event and exit, so they can't watch anything over time. The question was whether the newer hooks-module plugins could.

### What worked

Grepping the declarations file for a method name and reading its doc comment answered every question faster than the prose reference did. The doc comments are precise about edge cases, such as `session.append`'s user row waiting for the next request of its loop and never starting a turn on an idle session.

### What didn't work

Nothing failed in this step; it was reading.

### What I learned

- "Plugin" and "mod" are the same packaging (`.claude-plugin/plugin.json`); a mod is one whose `hooks/hooks.json` names a module under `modules` instead of, or beside, shell hooks.
- `$.session.append` with `type: 'user'` is the gentlest way to tell the model something: it rides the next model call as a reminder framed as coming from the plugin.

### What was tricky

The word "interrupt" covers several very different behaviors, from a status line to aborting the turn. Laying them out as a ladder made it easy for Markus to pick the rung he wanted.

### What warrants review

Nothing to review in code yet.

### Future work

None from this step.

## Step 2: Build `resource-watch` as a session-only dev mod

**Author:** main

### Prompt Context

**Verbatim prompt:** Cool, .state sounds good. Can you build it so it only runs in this session/project? Note that other sessions load their plugin directly from this dir though.
**Interpretation:** Build the watcher somewhere that only this session loads, not in the fabrik checkout that other sessions load from.
**Inferred intent:** Try it out safely before it affects anything else.

### What I did

Wrote the mod in the session's dev-mods folder, `/Users/maragubot/.claude/dev-mods/10b7a154-3cf1-4bdc-975a-1698090bdfb8/resource-watch/`, outside the repo: a manifest, `hooks/hooks.json`, `hooks/register.ts`, a `$.state` contract in `types/index.d.ts`, and tests. A `session.start` hook starts a `$.clock.every` timer that runs `df -kP <cwd>` and `sysctl -n hw.ncpu vm.loadavg` (falling back to `/proc/loadavg` and `nproc` on Linux), and appends one reminder when a threshold is crossed. Hysteresis (warn at 90%, clear under 85%) keeps a hovering value from repeating.

Auto mode turned mod hot-reloading on by itself, so the mod loaded at the end of the turn. To check it live, I temporarily lowered the disk threshold to 80% (the disk was at 81%), and at Markus's next message the reminder arrived in my context, once. Then I restored 90/85.

Later in the step Markus asked for two wording changes (a note that other sessions may be the cause, then that many sessions usually run on the machine) and for `/Volumes/990` to be watched when mounted. Watching several volumes changed the state from two booleans to per-mount flags, so the atom got a shape tag (`{ shape: 'per-volume' }`) so that a reload doesn't misread the old value.

### Why

Markus wanted to see it work before deciding where it should live, and the dev-mods folder is loaded only by the session that wrote it.

### What worked

- The mod test kit (`claude plugin test <folder>`) with `mock.clock`, `mock.session`, and a fake `process.run` hook made the hysteresis and reload behavior easy to test without a real machine.
- The live test with a temporarily lowered threshold proved the full path: timer, `df`, the flag, and the reminder reaching the model.

### What didn't work

`claude plugin validate` reported the plugin directory's submission checks as problems (`README_MISSING`, `LICENSE_MISSING`). They don't apply to a private dev mod and don't affect loading.

Counting the stored warning in the session transcript was ambiguous: `grep -c "Disk is 80% full"` on the transcript returned 3, but the transcript also contains my own grep commands. I didn't chase the exact number of stored rows.

### What I learned

- On macOS, `/` is a read-only system snapshot (25% used); the real usage is on `/System/Volumes/Data` (81%). Running `df` on the project's directory gets the right volume.
- The mod computes used ÷ (used + available) itself, so it says 80% where `df` rounds up to 81%.
- An unmounted mount point's leftover folder makes `df` report the volume underneath, so a volume only counts as mounted when `df` names it as the mount point.

### What was tricky

Changing the shape of a `$.state` value: old code's stored value survives reloads, so new code must either accept it or opt out with a `shape` tag.

### What warrants review

The dev mod is gone now; its code lives on in `/hooks/modules/resource-watch.ts` (see Step 4).

### Future work

None from this step.

## Step 3: Tell every session that many sessions share a machine

**Author:** main

### Prompt Context

**Verbatim prompt:** Maybe we should add to the injected AGENTS.md that I generally run many sessions on the same machine?
**Interpretation:** Add a line about concurrent sessions to `/hooks/scripts/AGENTS.md`, which the session-start hook injects into every session.
**Inferred intent:** Sessions should know from the start that the machine is shared, not only when a resource warning arrives.

### What I did

Proposed a line, dropped the port-checking clause at Markus's request, added it under "Machines" in `/hooks/scripts/AGENTS.md` in a worktree, and committed it as `d4e0d18` ("Note in the injected `AGENTS.md` that many sessions share a machine"). Pushed after approval.

### Why

The resource warning's footer already said this, but only at the moment of a warning. A standing fact belongs in the injected context.

### What worked

A short, concrete line: expect other sessions' processes and file changes, don't kill processes you didn't start, and don't assume high resource use is your doing.

### What didn't work

Nothing failed.

### What I learned

Nothing new.

### What was tricky

Nothing.

### What warrants review

The new line in `/hooks/scripts/AGENTS.md` under "Machines".

### Future work

None.

## Step 4: Move `resource-watch` into fabrik

**Author:** main

### Prompt Context

**Verbatim prompt:** Yeah, it seems to work, let's add it to fabrik
**Interpretation:** Ship the dev mod as part of the fabrik plugin so every session gets it, each watching for itself.
**Inferred intent:** Make the watcher permanent.

### What I did

In a worktree, copied the module to `/hooks/modules/resource-watch.ts` with its tests next to it, added `"modules"` beside the existing `"hooks"` key in `/hooks/hooks.json`, moved the state contract to `/types/index.d.ts` (named in `/.claude-plugin/plugin.json` as `"types"`), and renamed the state key to `fabrik.resourceWarned`, since state lives under the plugin's name. Added a README entry under "Available Hooks" and CLAUDE.md notes. Committed as `6626606`, pushed after approval, and then deleted the dev mod at Markus's request.

### Why

Fabrik is how Markus's sessions get their shared behavior, and a per-session watcher fits fabrik's per-session loading.

### What worked

`claude plugin validate .` accepted a `hooks.json` holding both shell hooks and a module, and listed what the module hooks and calls.

### What didn't work

Codex also reads `/hooks/hooks.json`, and I couldn't verify that it ignores the new `modules` key. I installed the changed plugin into a throwaway `CODEX_HOME` (`codex plugin marketplace add <copy>`, `codex plugin add fabrik@maragu`) and ran `codex debug prompt-input "hi"` with and without the key, but that command doesn't run plugin hooks, so the comparison showed nothing. Markus then checked in a real Codex session: Codex ignores it.

A BSD `sed` replacement with `\b` (`s/\bas Warned\b/as ResourceWarned/`) silently didn't match, because macOS `sed` has no `\b`. The tests still passed, because types are erased at run time; a grep found the leftover.

### What I learned

- `$.state` keys are declared under the plugin's name in `interface PluginState`, so moving a mod into another plugin means renaming its state.
- The tests passing says nothing about types; run `tsc` separately.

### What was tricky

The repo serves three harnesses from shared files. Claude Code-only hooks modules sit in the file Codex also reads, and the Antigravity sync rule in CLAUDE.md needed an explicit exception.

### What warrants review

`/hooks/hooks.json` (both kinds of hook in one file) and the CLAUDE.md exception for hooks modules.

### Future work

None.

## Step 5: Build `session-watch` for the lead

**Author:** main

### Prompt Context

**Verbatim prompt:** For only fabrik:lead, I'd like a nudge to (optionally export, if the project uses that convention, and) compact at 35%.

Wait, can these mods export and/or compact themselves as well?

Followed by: "Yes, build the nudge version as described." and "And then let's test it too".
**Interpretation:** A module that, only in sessions running as `fabrik:lead`, reminds the lead at 35% context to suggest exporting (where `docs/conversations/` exists) and compacting.
**Inferred intent:** Keep long lead sessions from losing their history to an unplanned compaction.

### What I did

Confirmed that mods can compact (`$.session.compact`, between turns only) and run `/export` (`$.command.run`), but recommended a nudge, since the export filename and commit are judgment calls and an automatic compaction could land mid-thought. Wrote `/hooks/modules/session-watch.ts`: a `turn.complete` hook that skips subagent turns, checks `$.session.info().agentType === 'fabrik:lead'`, reads `context.percent` from `$.session.usage()`, and appends one nudge per crossing (35% warn, clear under 20%), mentioning export only when `docs/conversations/` exists. Seven tests.

Tested it live: started `claude --agent fabrik:lead --plugin-dir <scratch copy>` in a background Rex tab with the threshold lowered to 1%. After one turn, the lead quoted the nudge verbatim; a turn later it reported none, so the nudge wasn't repeated. Committed as `f5af095`, then amended to `a78d26e` after Markus asked to drop "mention it only once" from the wording.

### Why

The lead is the long-running coordinator, so its context fills fastest, and the export-before-compact convention matters most there.

### What worked

The live test in a separate Rex tab, driven with `rex send`, `rex send-key`, and `rex capture`, exercised the real agent name and the real export folder check.

### What didn't work

Listing two modules in `/hooks/hooks.json` broke loading:

```
claude plugin test: /Users/maragubot/Developer/fabrik/.claude/worktrees/session-watch: no hooks module to load; hooks/hooks.json names none in "modules" (hook-load-failed)
```

A plugin takes exactly one module path. The fix was `/hooks/modules/index.ts`, which imports both watchers' `register` functions and calls them.

The first Rex launch failed with `zsh:1: command not found: claude`, because the tab's shell didn't have `~/.local/bin` on its PATH; using `/Users/maragubot/.local/bin/claude` fixed it. Each test launch also stopped at the workspace trust dialog for the new scratch folder, which needed `Down` and `Enter`.

### What I learned

- The model can't run `/export` or `/compact` itself, so the nudge asks the lead to suggest them to the user.
- `agentType` for a plugin agent is the namespaced name, `fabrik:lead`.

### What was tricky

The one-module rule isn't stated where the skill shows `hooks.json`; it only says "one path", which reads like an example rather than a limit.

### What warrants review

`/hooks/modules/index.ts`, and the agent check and exports check in `/hooks/modules/session-watch.ts`.

### Future work

None agreed.

## Step 6: Fold in the s4ql lead's checks and pick each threshold

**Author:** main

### Prompt Context

**Verbatim prompt:** See /Users/maragubot/Developer/fabrik/TEMP-watch-brief.md

Followed by: "I'd like to decide on each threshold, one row at a time"
**Interpretation:** The s4ql lead wrote down the four checks its background loop ran (free space on `/`, swap, `fseventsd` memory, load) and why; bring `resource-watch` up to that, then let Markus set every limit.
**Inferred intent:** Retire the ad-hoc loop for good.

### What I did

Compared the brief with `resource-watch` and found real gaps: the load limit (1× cores) was far too sensitive for a shared machine, and a session whose project lives on `/Volumes/990` never checked the main disk, the one that filled to zero on 2026-11-20. Markus chose facts-only messages (no remedies), waking an idle session for urgent findings, and no orphaned-process check.

Rewrote `/hooks/modules/resource-watch.ts` around a generic list of findings, with flags keyed by finding id (`disk:main`, `disk:<mount>`, `unmounted:<mount>`, `swap`, `fseventsd`, `load`) under a new shape tag. Added a main-disk free-space check that is always on, swap (`sysctl -n vm.swapusage`), `fseventsd` resident memory (`ps -axo rss=,comm=`), and a warning when `/Volumes/990` goes missing on a machine where `$.store` has seen it mounted, so the Pi never misses it. Urgent findings use `$.prompt.submit` when `$.session.info().state.status` isn't `busy`, and `$.session.append` otherwise.

A live test with the `fseventsd` limit set to 0 showed an idle session starting a turn by itself, labeled "Prompt from the fabrik plugin", and confirmed the real `ps` output parses. Then Markus went through the six rows: main disk 10/15 GB (wakes), other volumes 95/90% (doesn't), unmounted `/Volumes/990` kept as is, swap 10,000/9,000 MB (wakes, added mid-way), `fseventsd` 10/9 GB (wakes), load 4×/3× cores (doesn't, with wording that says high load is often expected during tests, fuzzing, or builds). Committed as `bfc2a9a`, pushed with `a78d26e`, and deleted the brief.

### Why

The loop worked but lived in one lead's shell and woke only that lead. A module gives every session the same checks with no setup.

### What worked

- Going one row at a time surfaced decisions a table would have hidden, such as waking for swap and the load wording.
- Keying flags by finding id made adding checks a matter of returning another `Finding`.

### What didn't work

While the old version was still loaded, it sent a live load warning at a 5-minute average of 11.45 on 10 cores, a normal afternoon on this machine. That was the 1× limit's noise, and the new 4× limit removes it.

The type check after the threshold edits passed vacuously at first: the reused `tsconfig.json` still pointed at the removed `resource-watch-brief` worktree. Running `tsc -p <config> --listFilesOnly | grep -c hooks/modules` showed the files were missing; a fresh config pointing at the current worktree passed for real.

### What I learned

- This Mac Mini has 10 cores (4 performance, 6 efficiency), 16 GB of RAM, and 2,048 MB of swap allocated, 771 MB used at the time.
- `session.info().state.status` is `busy` while a turn or a background agent runs, `waiting` while a prompt waits on the person, and otherwise `idle`.

### What was tricky

Load is a different kind of signal from the other checks: high disk, swap, or `fseventsd` use means something is going wrong, while high load usually means work is happening. That's why load got different wording and no waking.

### What warrants review

The urgent-versus-busy branch in `check` in `/hooks/modules/resource-watch.ts`, the `$.store` "seen mounted" logic, and the thresholds block at the top of the file.

### Future work

The brief's other idea, listing a finished sub-agent's surviving processes, was explicitly declined.

## Step 7: Check what sessions actually load

**Author:** main

### Prompt Context

**Verbatim prompt:** Can you see the new hook?
**Interpretation:** After a restart, is this session running the current `resource-watch` and `session-watch`?
**Inferred intent:** Make sure the pushed version is what runs.

### What I did

Read `~/.claude/plugins/installed_plugins.json`, which records fabrik's install path from the `maragu` directory marketplace as a per-commit folder in `~/.claude/plugins/cache/maragu/fabrik/`. At first it named `f5af095`, the never-pushed `session-watch` commit from before the amend. After Markus ran `/reload-plugins`, it named `bfc2a9a`, matching `main`, and that folder held the thresholds he picked.

I then claimed that sessions run fabrik from that snapshot rather than from the checkout, and suggested correcting CLAUDE.md. When Markus asked whether I was sure, I checked again and had to walk the claim back (see below).

### Why

The question was which version of the modules a session runs, given that the checkout, the cache, and the session's memory can each hold a different one.

### What worked

Looking for evidence that could tell the explanations apart, instead of accepting the first one that fit.

### What didn't work

Two wrong claims, both corrected:

- I said auto-update hadn't refreshed the snapshot at session start. It had, a minute after I checked (`lastUpdated` 14:17:25Z, my check at 15:16 CET).
- I said sessions run fabrik from the cache snapshot. The evidence doesn't support that as a general claim. Every fabrik skill this session loaded reports its base directory in the checkout (for example `/Users/maragubot/Developer/fabrik/skills/diary`), not the cache. For the hooks module it's unresolved: the live load warning that ran 1×-limit code while the checkout was at `d907d10` fits a cache snapshot, but it fits just as well a module loaded from the checkout around 14:56 and kept in memory without reloading.

Grepping this session's transcript for cache paths was no help either: the only hits were my own commands.

### What I learned

- `installed_plugins.json` names a cache folder per commit for a directory marketplace with `autoUpdate`, but skills still load from the checkout.
- `/reload-plugins` reports only the shell hook count ("1 hook"), not modules, so whether a module reloaded isn't directly visible.

### What was tricky

Telling "runs from a snapshot" apart from "loaded from the checkout earlier and kept in memory" needs the checkout and the cache to differ, for example an uncommitted edit in the main checkout, which CLAUDE.md rules out for good reason.

### What warrants review

Nothing in code. The CLAUDE.md wording about sessions loading from the main checkout stays as it is: it holds for skills and isn't disproven for modules.

### Future work

None agreed.
