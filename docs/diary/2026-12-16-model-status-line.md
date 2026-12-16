# Diary: the model and effort level in fabrik's status line

A new hooks module, `status-line`, shows the main loop's model and effort level, abbreviated, in the status line under the prompt: `Opus 5.5 high`.

## Step 1: The status line module

**Author:** main

### Prompt Context

**Verbatim prompt:** Could you create a status line or similar (what else is possible?) so that Claude Code always shows the current model and effort level, abbreviated if possible.
**Interpretation:** Put the model and effort on screen at all times, short, and say what the alternatives are.
**Inferred intent:** See at a glance what a session runs at, on every machine fabrik is installed on, without typing `/model` or `/effort`.

### What I did

Added `/hooks/modules/status-line.ts`. It reads `$.session.model()` and the `effortLevel` setting at session start, then takes the model and effort from every main-loop `turn.step` (subagents' steps are skipped). `modelName` shortens ids and display names: `claude-opus-5-5[1m]` is `Opus 5.5 1m`, `claude-haiku-4-5-20251001` is `Haiku 4.5`; `medium` becomes `med`.

`$.ui.status` holds one line per plugin, and `session-watch` already used it for the lead's drafts line, so the second module would have overwritten the first. `setStatus($, part, text)` now owns the line: each module sets its own part, kept in `$.state` as `fabrik.statusParts`, and the parts are joined in a fixed order (model, then drafts). `session-watch`'s `showDrafts` goes through it.

### Why

A hooks module ships with fabrik, so every machine gets it with no settings edit. The classic `statusLine` command in `~/.claude/settings.json` would also work, but it is per machine and fabrik doesn't own that file.

### What worked

`turn.step` carries `model` and `effort` as the request is sent, after `/model`, `/effort`, and `CLAUDE_CODE_EFFORT_LEVEL` have had their say, so it is the most truthful source. `claude plugin test .`: 46 pass, 0 fail.

### What didn't work

The first test run failed with `HooksError: no implementation for session.start` (the test must answer `session.start` and `turn.complete` itself), then with `returned neither { value } holding a settings object nor { deny }`: a `settings.read` test hook answers with a settings object even for a key read, and the engine picks the key out.

### What I learned

The hook on `turn.step` has to be an async generator, `return yield* next(e)`; a plain function doesn't load there.

### What was tricky

A reload resets module variables but keeps `$.state`. The line skips resending an unchanged text using a module variable, so after a reload it is sent once again rather than never.

### What warrants review

- Before the first request, the effort shows only if `effortLevel` is in settings; otherwise the model shows alone until the first request.
- A change with `/model` or `/effort` shows at the next request, not immediately.
- No `tsc` on this machine (no Node), so the modules were not type-checked here; the engine's test run compiled them.

### Future work

None.

## Step 2: "Opus 5.5 high"

**Author:** main

### Prompt Context

**Verbatim prompt:** Change it so it's "Opus 5.5 high", no separator
**Interpretation:** Capitalize the model family and put a plain space between the model and the effort.
**Inferred intent:** A line that reads like a name rather than a field list.

### What I did

`modelText` joins the model and effort with a space, and `modelName` capitalizes the family. The ` · ` separator between fabrik's parts (model, drafts) stays, since those are separate notices.

### What warrants review

`medium` is still shown as `med`.

## Step 3: The effort before the first request

**Author:** main

### Prompt Context

**Verbatim prompt:** It doesn't give me the effort (with a screenshot of `fabrik: Opus 5.5`), then: Hm, now it does.
**Interpretation:** The effort was missing until the first request, and after `/reload-plugins`.
**Inferred intent:** The effort should be on the line as soon as the line is.

### What I did

A probe mod under `claude -p` showed `$.session.model()` as `claude-opus-5-5`, `effortLevel` as unset, and the first `turn.step` with `effort: "medium"`. Markus's settings keep effort per model, in `modelSettings["claude-fable-5-2"].effortLevel`, which the session-start read missed. And a reload runs `session.start` again, which replaced the line a request had filled in with the model alone.

`showModel` now reads `modelSettings[<model>].effortLevel`, then `effortLevel`, and on a reload keeps the model part that is already in `$.state`.

### What warrants review

With no effort in settings, the model's default effort still shows only from the first request: hooks modules can't read `CLAUDE_EFFORT`, and hardcoding each model's default would go stale.
