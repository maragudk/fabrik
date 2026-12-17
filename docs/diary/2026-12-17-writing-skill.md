# Diary: the writer agent becomes the writing skill

The `writer` sub-agent is gone from all three harnesses. In its place, `writing-clearly-and-concisely` is renamed `writing`, and its first instruction is to hand the document to a sub-agent, so the long text never enters the caller's context.

## Step 1: Remove the writer, merge its job into the skill

**Author:** main

### Prompt Context

**Verbatim prompt:** I'd like to remove the "writer" named agent for all harnesses. Instead, we should have a "writing" skill, which as the first thing tells the agent using the skill to always use a subagent for the writing, so the whole long text isn't loaded into context.
**Interpretation:** Delete `agents/writer.md`, `.codex/agents/writer.toml`, and `.antigravity/agents/writer.md`; add a skill that opens with "delegate to a sub-agent".
**Inferred intent:** One mechanism for prose that works the same from any agent in any harness, without a dedicated agent definition per platform and a Rex tab per document.

### What I did

Asked Markus two questions first. Merge the new skill with `writing-clearly-and-concisely` rather than keep two skills with the same trigger: yes. How a lead gets prose written now: "Whoever needs it can use the skill."

`git mv skills/writing-clearly-and-concisely skills/writing`. The new `SKILL.md` opens with "Always use a sub-agent": what the brief holds, that the brief tells the sub-agent it is the writer (so it doesn't delegate again), and that the caller reviews and commits. A second section, "If you are the writer", carries the writer agent's rules: read `elements-of-style.md` in full, ask instead of guessing, read the sources, the spec rules, no README additions beyond the brief, leave files uncommitted, report a pointer rather than the prose. The old "Limited Context Strategy" went, since delegation is now the default. In Claude Code, the skill asks for Fable, which the writer ran on.

Updated the leads and builders on all three platforms to use the skill, made `rex-delegate` builder-only, and reworded `spec`'s "writer" as "writing sub-agent". README and AGENTS.md lose the writer and the codex `writer.config.toml` profile link.

### What was tricky

The writer agent's Rex-tab mode (report file, `STATUS:` line) has no counterpart: prose is now always a sub-agent of whoever needs it, never a tab. The accomplishments skill still mentions "Added the writer agent" in an example line; that is history, so it stays.

### How to review

`grep -rn writer` outside `docs/` should only hit the skill's "you are the writer" wording and the accomplishments example. Anyone who followed the old README has a dangling `~/.codex/writer.config.toml` symlink to remove.
