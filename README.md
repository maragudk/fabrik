# fabrik

<img src="logo.png" alt="Logo" width="300" align="right">

How [@maragubot](https://www.maragubot.com) and I build.

Made with ✨sparkles✨ by [maragu](https://www.maragu.dev/): independent software consulting for cloud-native Go apps & AI engineering.

[Contact me at markus@maragu.dk](mailto:markus@maragu.dk) for consulting work, or perhaps an invoice to support this project?

## Usage

**Heads up:** This plugin is tuned for how _I_ work -- it tells your AI agent your name is Markus, you prefer Go and dry humor, and you have opinions about SQLite. Unless you want your AI to treat you like a clone of me, you should **fork this repo** and customize the skills, hooks, and session context to match your own preferences. Think of this as a starting point, not a one-size-fits-all config.

### Claude Code

```shell
/plugin marketplace add maragudk/fabrik
/plugin install fabrik@maragu
```

### Codex

Run these commands from a local clone:

```shell
codex plugin marketplace add maragudk/fabrik
codex plugin add fabrik@maragu
ln -s "$(pwd)/.codex/agents" ~/.codex/agents
cp .codex/agents/builder.toml ~/.codex/builder.config.toml
```

The copy makes the builder available as a profile (`codex -p builder`), which is how a lead starts it in Rex tabs. It's a copy rather than a link because Codex saves settings changed in such a session, such as accepted trust dialogs and hook trust, to the profile file. Copy it again when the builder definition changes.

Start a new session, then use `/hooks` to review and trust the SessionStart hook. Codex ties that trust to the plugin's contents, so it asks again after each update.

### Antigravity

```shell
agy plugin install https://github.com/maragudk/fabrik
```

The SessionStart hook keeps the plugin up to date, with a `git pull` in the background.

To enable the custom agents (`lead`, `builder`) globally and override the plugin's Claude Code `lead` definition, link `.antigravity/agents` from a local clone (ensure `~/.gemini/config/agents` does not already exist so `ln -s` does not nest inside it, or copy `.antigravity/agents/*.md` into `~/.gemini/config/agents/`):

```shell
ln -s "$(pwd)/.antigravity/agents" ~/.gemini/config/agents
```

### crush

crush plugins add only providers and tools, so point crush at a local clone instead: add these lines to `~/.config/crush/crushrc`, with the clone's path.

```shell
FABRIK="$HOME/path/to/fabrik"
source "$FABRIK/crush/fabrik.crushrc"
```

That loads the skills and, at each start, the session context, and it installs the secret-scanning git hooks. crush has no agent definitions: a lead tells a crush builder to read `agents/builder.md`. A shallow clone (`git clone --depth 1 https://github.com/maragudk/fabrik`) keeps itself up to date, with a `git pull` in the background.

### Rex

A lead starts its builders in tabs of its Rex session, so run the lead in a Rex terminal, on a machine that has the steps above done for each harness you want builders from.

```shell
rex skill setup
```

This installs Rex's own skill and session-start hook into Claude Code and Codex, which is where a lead gets Rex's guide from. Rex has no setup for Antigravity; `rex skill show` prints the same guide there.

## Available Skills

- **ableton-live** - Guide for making music in Ableton Live 12 on macOS: Session vs Arrangement, warping, MIDI editing and MIDI Tools, routing, automation, Racks, every stock device and instrument, Push, sync, and shortcuts (distilled from the Live 12 reference manual)
- **accomplishments** - Extract accomplishments from new diary entries into docs/accomplishments.md as one-line reflections blending self-appraisal with Markus's appreciation; the session-start hook injects the five most recent at startup
- **address-code-review** - Address code review feedback by walking through comments one at a time (GitHub PR, document, or conversation)
- **atproto** - Guide for building on the AT Protocol (the "atmosphere"), distilled from the official docs: apps and app views, Lexicons, OAuth and permission scopes, sync via Jetstream, Tap, or the firehose, Spaces, identity, blobs, moderation, and hosting, with compile-checked Go (indigo) examples
- **bluesky** - Guide for posting content to the Bluesky social network using the bsky terminal app
- **bombadil** - Guide for testing web UIs with [Bombadil](https://github.com/antithesishq/bombadil), property-based testing that explores a web app in a real browser and checks correctness properties
- **code-review** - Guide for making code reviews with competing reviewers that find architecture and implementation issues; the reviewers come from three model families (Claude, OpenAI, Gemini), one a sub-agent of the running harness and two through the claude, codex, or agy CLIs
- **dad-joke** - Tell the user a dad joke and then explain it
- **datastar** - Guide for building interactive web UIs with Datastar and gomponents-datastar
- **define-task** - Define a task before work starts: interview the user, agree on a goal, and agree on how to verify the goal is met
- **diary** - Implementation diary that captures the narrative of your work: what changed, why, what worked, what failed, and what was tricky
- **distill-book** - Distill a long book in any format (PDF, EPUB, Markdown, HTML...) into concise, structured learnings by processing it chapter by chapter with parallel subagents, then synthesizing -- optionally into a skill
- **garden** - Autonomous project gardening: scans docs, code, and tests for maintenance issues, picks one (from a stale doc to pruning useless tests or simplifying code), fixes it in a worktree with self-review, and opens a PR
- **git** - Guide for using git according to preferences (commit messages, issue references, pull requests)
- **go** - Guide for developing Go apps and modules/libraries (code style, testing, dependency injection, package structure)
- **improve-skill** - Review the current conversation for fabrik skills, sub-agents, hooks, or injected guidance that could be improved, discuss the findings, and fix the accepted ones on a branch in a worktree of the local fabrik checkout
- **marimo** - Guide for creating and working with marimo notebooks, the reactive Python notebook that stores as pure .py files
- **memory** - Keep agent memory in a `## Memory` section at the bottom of the project's `AGENTS.md` instead of the harness's built-in memory: when and what to save, format, pruning, and opt-in setup
- **modal** - Official Modal skill (vendored from `modal skills install`) for the Modal cloud platform: serverless compute, GPUs, batch jobs, and sandboxes, with the Modal docs bundled under `references/`
- **nanobanana** - Guide for generating and editing images using generative AI with the nanobanana CLI
- **observability** - Guide for instrumenting and operating observable systems (wide structured events, OpenTelemetry, the core analysis loop, SLOs, sampling, and observability for AI/LLMs)
- **one-at-a-time** - Output-pacing discipline that presents one unit at a time instead of dumping a list or wall of text
- **rex-delegate** - Delegate work to a builder that runs as a full coding agent (Claude Code, codex, agy, or crush) in its own Rex tab: worktree, brief, launch, wait, questions, and cleanup
- **second-opinion** - Get a second opinion from another AI model (OpenAI via the [codex CLI](https://github.com/openai/codex), Google Gemini via the agy CLI, or Anthropic Claude via the claude CLI) on designs, bugs, and code
- **spec** - Keep a project's spec (`docs/spec.md`) to what the user and agent have explicitly agreed: propose exact wording, and write it verbatim only after a yes, whether the agent or a sub-agent it briefs does the writing
- **sql** - Guide for working with SQL queries, in particular for SQLite (queries, schemas, migrations)
- **turbopuffer** - Guide for building search on turbopuffer, the object-storage-native vector and full-text search engine (namespaces, schemas, BM25, hybrid search with RRF), with Go examples first-class
- **writing** - Write long-form documents an audience reads (docs, READMEs, guides, specs, design docs, blog posts) through a sub-agent that applies Strunk's *The Elements of Style*, keeping the prose out of the caller's context (not commit messages, error messages, release notes, or the diary)
- **xbrl** - Guide for working with XBRL, the digital business reporting standard: instances, Inline XBRL, taxonomies and linkbases, dimensions, the Open Information Model, and the filing programmes (ESEF, SEC EDGAR, Denmark)

## Available Sub-agents

Sub-agents have Claude Code definitions in `agents/`, semantic Codex ports in `.codex/agents/`, and semantic Antigravity ports in `.antigravity/agents/`.

A lead starts its builders as full agents in tabs of its Rex session, from any of the three harnesses, rather than as sub-agents of its own, so the lead needs a Rex terminal.

- **builder** - Builder that takes requirements and ships code in the lead's worktree, or its own when running in parallel
- **lead** - Lead that refines ideas into concrete requirements, challenges assumptions, and manages scope

## Available Hooks

- **resource-watch** - Claude Code only: tells the agent, once per crossing, when the main disk has under 10 GB free, another volume it uses is at least 95% full, `/Volumes/990` is unmounted, swap passes 10,000 MB, `fseventsd` reaches 10 GB, or the 5-minute load average reaches 4× the core count; the main disk, swap, and `fseventsd` wake an idle session
- **session-watch** - Claude Code only: in a `fabrik:lead` session, saves a trace of the conversation (your text, which tools were used, the model's text) to `docs/conversations/drafts/` before each compaction, where the project keeps `docs/conversations/`, asks the lead to commit it, and shows a status line while drafts wait; in any session, `/export-trace` saves the same trace on request, creating `docs/conversations/` if needed; also reports the account's weekly usage, with Fable's own weekly window, at every 5 percentage points
- **SessionStart** - Shows a welcome message, injects `hooks/scripts/AGENTS.md` (the session context that tells the agent who you are and how you work), and installs the secret-scanning git hooks (see below); in Codex, Antigravity, and crush, which don't keep plugins up to date themselves, it also updates fabrik in the background for the next session. crush ignores what the hook returns, so `crush/fabrik.crushrc` runs the script at startup instead

## Git Hooks

**Heads up:** fabrik changes your global git config. The SessionStart hook copies its git hooks to `~/.config/fabrik/git-hooks/` (`$XDG_CONFIG_HOME/fabrik/git-hooks/` if that's set) and points the global `core.hooksPath` at them, so they run in every repository on the machine, for you as well as for agents. If `core.hooksPath` is already set to something else, the hook leaves it alone and warns at session start that secret scanning isn't active; setting it yourself is also how to opt out.

The `pre-commit` hook blocks a commit whose staged changes add any of these:

- Anthropic API keys
- OpenAI API keys
- AWS access key IDs, and AWS secret access keys that follow a name like `aws_secret_access_key`
- Google API keys
- Tigris access key IDs and secret keys
- a file named `.env`

It scans only added lines, skips binary files, and prints what it finds redacted.

While `core.hooksPath` is set, git ignores the hooks in a repository's own `.git/hooks/`, so every fabrik hook, `pre-commit` included, runs the repository's hook of the same name itself. In a Git LFS repository without one, it runs git-lfs's hook instead.
