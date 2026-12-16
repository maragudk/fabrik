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

In `/hooks/modules/status-line.ts`, `modelText` now joins the model and effort with a space, and `modelName` capitalizes the family through a small `capitalize` helper, including in the fallback for names it doesn't recognize. The tests' expected strings changed to match. The ` · ` separator between fabrik's parts (model, then drafts) stays.

I tried to fold this into the unpushed Step 1 commit (`git reset --soft HEAD~1` and a recommit) so Markus would have one commit to approve, but the auto mode classifier denied it as a destructive action. It went in as a second commit, `cece233`, on top of `6edea3e`, and both were pushed together after Markus approved.

### Why

Markus asked for that exact format. The parts separator stays because the drafts notice is a different piece of information, and without it the line would run together.

### What worked

The change was confined to two string functions; `claude plugin test .` passed 46 of 46.

### What didn't work

The history rewrite was blocked: "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions]." A plain follow-up commit did the job.

### What I learned

For a request to tidy unpushed history, a follow-up commit is the path that doesn't need extra permission; rewriting needs the user's explicit go-ahead.

### What was tricky

Nothing.

### What warrants review

`medium` is still shown as `med`, the one effort level that is abbreviated.

### Future work

None.

## Step 3: The effort before the first request

**Author:** main

### Prompt Context

**Verbatim prompt:** It doesn't give me the effort

(with a screenshot of the line reading `fabrik: Opus 5.5`), followed while I worked by:

**Verbatim prompt:** Hm, now it does.

(with a screenshot reading `fabrik: Opus 5.5 med`)
**Interpretation:** The effort was missing at first and appeared later, so it is missing until the first model request, and after `/reload-plugins`.
**Inferred intent:** The effort should be on the line as soon as the line is.

### What I did

I checked the environment and settings: `CLAUDE_EFFORT=medium` in Bash, no top-level `effortLevel` in `~/.claude/settings.json`, and effort kept per model under `modelSettings["claude-fable-5-2"].effortLevel`. A throwaway probe mod in the scratchpad, run with `claude -p --plugin-dir <probe> --model claude-opus-5-5 "Reply with just: ok"`, wrote down what the module sees:

```
start model=claude-opus-5-5 setting=undefined
step {"model":"claude-opus-5-5","effort":"medium"}
```

So `turn.step` does carry the effort, and the line was missing it at two points: at session start, where the read of `effortLevel` found nothing, and after a reload, where `session.start` runs again and `showModel` replaced the line a request had filled in with the model alone. Markus's second screenshot, taken after a request, matched.

`showModel` now keeps the model part already in `$.state` on a reload, and otherwise reads the whole settings object and takes `modelSettings[<model>].effortLevel`, then `effortLevel`. Two tests cover these: the model's own setting winning over the general one, and a reload keeping a request's effort. `claude plugin test .` passed 48 of 48; commit `9e07da1`, pushed after Markus approved.

### Why

The line should show the effort from the start wherever settings say what it is, and a reload shouldn't make it worse than it was.

### What worked

The probe mod settled in one run which of the guesses was right (the step carries the effort), instead of reasoning about whether the interactive session's hook failed.

### What didn't work

There were no debug logs to look in: `ls -t ~/.claude/debug/*.txt` failed with `no matches found: /Users/maragubot/.claude/debug/*.txt`, as the session wasn't started with `--debug`.

### What I learned

`$.session.model()` returns the full id (`claude-opus-5-5`), which is the key `modelSettings` uses. A reload keeps `$.state` and reruns `session.start`, so any session-start code that writes state has to allow for already-filled values. With no effort setting, Opus 5.5 ran at `medium`.

### What was tricky

Telling "no request yet" apart from "the hook fails" from a screenshot alone; the probe and Markus's follow-up screenshot answered it.

### What warrants review

With no effort in settings, the model's default effort still shows only from the first request: hooks modules can't read `CLAUDE_EFFORT`, and hardcoding each model's default would go stale. A `/model` switch after a reload but before the next request shows the old part until that request.

### Future work

None.
