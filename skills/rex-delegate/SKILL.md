---
name: rex-delegate
description: Delegate work to a builder that runs as a full coding agent -- Claude Code, codex, agy, or crush -- in its own Rex tab, instead of as a sub-agent. Use whenever you, as a lead, hand implementation to a builder, and whenever the user asks to start, run, or spawn an agent "in a rex tab", or to give a task to a codex, OpenAI, agy, Gemini, crush, or Claude builder. Consult it before starting the first tab, and again when a tab's agent gets stuck, asks a question, or finishes. Needs a Rex terminal.
license: MIT
---

# Delegating in Rex tabs

A builder in a Rex tab is a whole coding agent, started in a tab of your Rex session. Compared with a sub-agent, it can come from any model family, it stays alive when it has a question, and the user can step into its tab at any time.

This skill gives the shape of the flow and the traps found when it was tried, in December 2026 with rex 1.0, Claude Code 2.1, codex 0.177, agy 1.5, and crush 1.0. It doesn't repeat what the tools document themselves, and all of them change often. So take the commands here as examples that worked then. When one fails, read `rex skill show` or the CLI's `--help`, and trust those over this file.

It needs Rex: `REX_BLOCK` is set in a Rex terminal. Without it, say so and stop rather than delegating some other way.

## Choosing a builder

Which agent and model get a task is your call. Markus's experience as of December 2026:

- **Opus 5.5** (Claude Code): a great builder, also for complex tasks.
- **Fable 5.2** (Claude Code): the best model for complex work, usually kept for the lead. It builds now and then, when the work is very complex, but it's slower and uses a lot of tokens.
- **gpt-6.3-astra** (codex): a good to great builder, said to be economical with tokens.
- **Neon** (agy, Gemini 4): a great builder all round.

The choice often comes down to how much quota each subscription has left. `aiusage` shows that for Claude, Codex, and Antigravity, with when each resets. Lean toward the ones with room, and don't pick one that's nearly spent.

## The flow

1. **Give the agent a place to work.** A lone builder works in your worktree. Builders that run in parallel each need their own, under `.claude/worktrees/` of the main checkout, on a new branch made from yours:

   ```sh
   root=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
   git worktree add "$root/.claude/worktrees/<name>" -b <name> <your-branch>
   ```

2. **Write the brief to a file**, in a handoff directory of its own in your scratch space, outside every repository. The agent knows nothing you don't tell it. Beyond the task, the brief says where the agent works and on which branch, states every undecided point as a question it must ask before touching that case, and names the report file, whose first line is to be `STATUS: done` or `STATUS: question`. A hint that something is open isn't enough: the agent will guess.

3. **Start the tab** with a short prompt that points at the brief, and keep the block and window IDs it returns:

   ```sh
   rex window new <name> -c <worktree> --focus=false --json -- <agent command> "<prompt>"
   ```

   `--focus=false` leaves the user's view alone. The prompt also carries what must hold before the brief is read, which so far is one thing: "Do not rename the Rex session." Rex's session-start hook tells every new agent to name the session after its task, and your tab shares your session.

4. **Wait** for the agent to need you. All four CLIs report their state to Rex (`rex block call -b <block> program_status`): working, done at the end of a turn, or blocked on a prompt. `scripts/rex-agent-wait <block>...`, next to this file, polls that and prints one line as soon as one of the agents finishes, blocks, goes silent, or disappears; run it again for the others. Its header lists the lines it prints. It can run for many minutes, so give it a long timeout or run it in the background, whichever your harness offers.

5. **Read the report.** Its status line tells a finished turn from a waiting one, which Rex can't. A question you answer in the agent's tab, and it carries on with its context intact:

   ```sh
   rex send -b <block> 'Lead here. <answer>'; sleep 1; rex send-key -b <block> enter
   ```

   The pause matters: codex takes an Enter that arrives with the text as part of a paste, and the message then sits unsent. Give the agent a few seconds to start working before you wait again, or the wait returns on the turn that just ended.

   Work that came back incomplete or uncommitted goes back to the agent the same way. Don't finish it yourself.

6. **Finish.** Review and merge a builder's branch from your own worktree. Then close the tab (`rex window close <window>`) and remove a parallel builder's worktree and branch.

When a tab is blocked or silent, look at its screen (`rex capture -b <block> --trim | tail -40`) and answer with `rex send-key`. The screen is for that, not for results: Claude Code and codex draw on a screen without scrollback, and a capture can show a greyed-out prompt suggestion that looks like typed input.

## Starting each kind of agent

The role comes from fabrik's agent definitions, which each CLI loads its own way, except crush, which is told to read one. The definitions also name the default model and effort; pass the CLI's model or effort flag only to override them, as your own instructions describe.

**Claude Code**

```sh
claude --agent fabrik:builder --effort high --permission-mode auto -n <name> "<prompt>"
```

- `--effort` repeats the definition's effort, because a session started with `--agent` takes the model from the definition but not the effort.
- Auto mode needs nothing extra to read the brief or write the report outside the worktree. Leave `--add-dir` out: it takes several values and swallows the prompt, and it raises a trust dialog that reports no status.

**codex**

```sh
codex -p builder --approve-for-me --add-dir <handoff dir> "<prompt> You are in a linked git worktree: git add and git commit write to the main checkout's .git directory, which your sandbox blocks, so run them with escalated permissions."
```

- `-p builder` loads the role as a profile; the README's install steps copy it into place. codex has no flag for starting a session as an agent.
- `--approve-for-me` is codex's auto mode: a sandbox, with an automatic reviewer for requests to leave it.
- The sentence about git is there because a commit in a worktree writes outside the sandbox. Without it, a builder sometimes reported the blocked commit and stopped instead of asking to retry.
- codex ties its trust in a plugin's hooks to the plugin's contents, so after each fabrik update it starts with a "Hooks need review" prompt. Choose "Trust all and continue", which the user has decided once and for all. The hooks then run in that same session. Trusting them through the review instead comes too late for it: codex starts the session as soon as the review opens, so that builder works without fabrik's session context.

**agy**

```sh
agy --agent builder --add-dir <main checkout>/.git --add-dir <handoff dir> --settings '{"trustedWorkspaces":["<worktree>"]}' -i "<prompt>"
```

- agy trusts exact paths, so each new worktree raises a trust dialog, and the turn after that dialog ran without a workspace. Trusting the worktree for the session through `--settings` avoids both.
- Without the main checkout's `.git` added, git doesn't work in a worktree at all: its sandbox hides the repository.
- Auto mode is the default. It re-runs a command outside its sandbox on its own when the sandbox blocks it.
- agy runs its configured model unless you pass `--model`.

**crush**

```sh
rex window new <name> -c <worktree> --focus=false --json -- sandbox-exec -f <this skill's folder>/scripts/crush.sb -D HOME="$HOME" -D FABRIK=<fabrik copy> -D WORKTREE=<worktree> -D GITDIR=<main checkout>/.git -D HANDOFF=<handoff dir> -D GOMODCACHE="$(go env GOMODCACHE)" crush -y
```

- crush has no sandbox of its own, and `-y` skips permission prompts, blocking only the commands crush counts as dangerous. So the builder runs in a macOS sandbox, `scripts/crush.sb` next to this file: in the home folder and `/private/tmp`, it reads and writes only its worktree, the main checkout's `.git`, and the handoff directory, and reads the fabrik copy, besides what crush, git, and Go need. The network stays open. The profile's header says what each parameter is.
- codex can't start inside the sandbox (agy is untried), so a crush builder's `fabrik:code-review` replaces the reviewers that fail with sub-agents of its own. The user accepts that crush can do less than the others for now.
- crush takes no prompt on its command line, so send it once the tab is up, the way you answer a question.
- crush has no agent definitions. Start the prompt with "You are the fabrik builder: read <fabrik copy>/agents/builder.md and follow it as your role definition." The fabrik copy is the one `~/.config/crush/crushrc` sources, so crush's skills and the role come from the same place, and it's the one the sandbox lets crush read.
- crush runs the model set in its config. Its `--model` flag exists only for `crush run`, which is one prompt and done.
- Its sub-agents get no skills, so a brief for one names the `SKILL.md` to read.
- A sub-agent that runs long moves to the background, and crush can end its turn to wait for it. Rex then reports done while the work goes on; if the report file isn't there yet, wait again.
- In a folder with no context file such as `AGENTS.md`, crush first asks whether to initialize the project. Answer "Nope".

## When you are the one in a sandbox

A codex or agy lead runs sandboxed itself, and the sandbox blocks Rex's socket and paths outside the workspace. Run `rex`, the wait script, and `git worktree add` or `remove` outside the sandbox from the start. A sandboxed attempt can half-succeed: one `git worktree add` created the branch and then failed on the directory, so the retry failed too.
