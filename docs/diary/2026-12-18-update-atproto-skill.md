# Diary: Update the atproto skill from the official docs

Rebuild the `atproto` skill from the official docs at https://atproto.com/docs, which changed a great deal during 2026 (Spaces, granular permissions and permission sets, the `lex` and `goat` tooling, Tap, Jetstream replay, Sync 1.1). The previous skill was written in December 2026 from older material and had no coverage of most of this.

## Step 1: Source the docs, plan the files, fan out writers

**Author:** main

### Prompt Context

**Verbatim prompt:** "Use your skill-creator skill and update the atproto skill from the official docs. Maybe it makes sense to delete the existing skill first, not sure. Take info from https://atproto.com/docs"

**Interpretation:** Update the existing `skills/atproto/` skill so it matches the current official docs, using the skill-creator workflow (draft, test against the old version, review). Decide whether to rewrite from scratch or patch.

**Inferred intent:** Markus builds on atproto from Go, and future sessions should get current facts from the skill rather than stale model memory.

### What I did

Fetching `https://atproto.com/docs` with curl returned a client-rendered Next.js shell; `/llms.txt` and `/sitemap.xml` returned the same HTML shell, so there was no machine-readable index. Instead I shallow-cloned the site's source, `github.com/bluesky-social/atproto-website` (commit of 2026-12-17), whose pages are MDX under `src/app/[locale]/{guides,specs}/<name>/en.mdx` with code in `_snippets/`. That gave all 59 guides and 20 specs as plain text. I also cloned indigo, goat, jetstream, jetstream-spaces, the proposals repo, and the cookbook as supplementary sources.

I chose a rewrite over a patch: kept the name, the Go-first stance, and Markus-specific conventions, but replanned the references from 9 files to 15 (`identity`, `accounts`, `lexicon`, `lexicon-style`, `repository`, `xrpc`, `sync` replacing `firehose`, `oauth`, `permissions`, `blobs`, `moderation`, `spaces`, `app-view`, `hosting`, `indigo-go`). I wrote a shared brief (`BRIEF.md` in the scratchpad) with source-of-truth rules (every claim from the docs or a named README; no Go outside `indigo-go.md`; tools described by purpose plus one working example, not flag lists, per the "don't overspecify" memory entry), then launched nine writer sub-agents in parallel, one or two files each. I drafted `/skills/atproto/SKILL.md` myself as a thin router with a "what changed in 2026" section.

### Why

The docs grew from a handful of specs into a large guide set, and the 2026 additions cut across every old file. Patching would have left the old structure fighting the new topics (Spaces and permissions had no home at all).

### What worked

Reading the MDX source instead of the rendered site. The rendered pages hide code in tab widgets; the source has every snippet as a file.

Asking each writer to report docs slips, unfinished spec areas, and SKILL.md gotchas. The gotchas list in `SKILL.md` is assembled from those reports.

### What didn't work

Five of the nine writers died mid-task on the model usage limit: `You've hit your Fable limit · resets 9pm (Europe/Copenhagen) (error type rate_limit, HTTP 429 ...)`. Four had already written complete files but never ran their final self-check or reported; the Go writer had built half a compile-check module and written nothing. Markus switched the session to Opus, and I continued with Opus sub-agents: one to finish `indigo-go.md` from the half-built module (its first build failed with `./client.go:82:65: not enough arguments in call to appbsky.FeedGetTimeline`, a new `since` argument), and two fresh-eyes verifiers for the five unchecked files.

`lexicon-style.md` was never reached by its writer, so I updated it myself against the current style guide.

### What I learned

The official docs contain a fair number of slips. Not copied into the skill, and worth knowing: several Go snippets do not compile as published (`upload-blob-go.mdx` uses a two-value call inside `string(...)`; `update-profile-go.mdx` uses an undefined `ptrString` and would wipe the profile's other fields); `writing-data` installs a nonexistent `app.bsky.actor.post`; the identity guide shows `alsoKnownAs` as a single `https://` string; the account-migration guide names `com.atproto.repo.getRepo` (it is `com.atproto.sync.getRepo`); the creating-a-labeler guide says `reasonType` for the `reasonTypes` field; the permission-set snippet has invalid JSON; the bot tutorial never marks notifications read, so it would re-reply forever.

On macOS `/usr/bin/lex` is the Unix lexer generator, which shadows the atproto `lex` CLI; the package README's `npx @atproto/lex` avoids it.

### What was tricky

The Spaces spec page is a stub that defers to proposal 0016, and the AT URI, label, and permission specs each carry a "not yet updated for Spaces" note. `spaces.md` marks proposal-sourced facts as "per the proposal".

### What warrants review

- `/skills/atproto/references/spaces.md` (379 lines, the longest file and the topic model memory knows least). Spot-checked against the indigo and jetstream-spaces sources.
- `/skills/atproto/references/indigo-go.md`: all 9 Go blocks are matched line for line against a module that passes `go build ./... && go vet ./...` against indigo `v0.0.0-20261218033857-1d18feb38224` and jetstream `v0.4.7`, with read-only live tests against public hosts. The module and checker are in the session scratchpad, not the repo.
- The gotchas in `/skills/atproto/SKILL.md`, which are the most-read part of the skill.

### Future work

None owed. The Spaces material will need a refresh once the Spaces spec lands on atproto.com.

## Step 2: Compare against the old skill

**Author:** main

### Prompt Context

**Verbatim prompt:** (continuation of Step 1)

**Interpretation:** Run the skill-creator comparison: the same prompts against the old and the new skill.

**Inferred intent:** Evidence that the rewrite helps, not just that it is longer.

### What I did

Three realistic prompts (private bookmarks with later sharing; Go OAuth login with long sessions and an avatar upload; indexing every existing record of one's own Lexicon and staying live), each run once with the new skill and once with a snapshot of the old skill, by Opus sub-agents restricted to the skill files. Six or seven assertions per prompt, graded by a separate agent.

### Why

The skill-creator workflow; and the main risk of a docs distillation is that it adds tokens without changing answers.

### What worked

Graded results: the new skill passed 20 of 20 assertions, the old skill 14 of 20 (private-bookmarks 6/6 vs 2/6, go-oauth-scopes 7/7 vs 7/7, ingest-own-lexicon 7/7 vs 5/7). The grader also found stale claims in the old-skill answers that no assertion tested: Jetstream "only replays a short window" (current Jetstream has a full-network archive), concurrent token refresh being "fine" in one process, and serving `client-metadata.json` instead of `oauth-client-metadata.json`.

The private-bookmarks prompt discriminates sharply: the old-skill run had no notion of Spaces and put private data in the app's SQLite, flagging "whether protocol-level private data has shipped" as unknown; the new-skill run designed on Spaces with the right scopes and called out what is unfinished.

### What didn't work

The Go OAuth prompt barely discriminates on outcome: the base model already knows confidential clients, granular scopes, and the indigo OAuth API well enough. The difference is provenance: the old-skill run said these came from its own memory and hedged them.

### What I learned

The ingest run with the new skill surfaced two Tap facts the skill lacked (which variable selects Postgres, and that resync is automatic); both are in the Tap README and now in `/skills/atproto/references/sync.md`.

### What was tricky

Nothing beyond waiting on parallel runs.

### What warrants review

The eval prompts, answers, and `grading.json` files are in the session scratchpad (`atproto-workspace/iteration-1`), not in the repo, and the scratchpad may be cleared. The results are summarized above.

### Future work

None owed.

## Step 3: Report in chat, commit, push

**Author:** main

### Prompt Context

**Verbatim prompt:** "No need for the viewer, keep it here." Then, to "Shall I push `16c61d3` (the atproto skill rebuild) to origin?": "yes"

**Interpretation:** Skip skill-creator's browser review viewer and report the comparison in the conversation; then push the finished commit.

**Inferred intent:** Markus wanted the results without leaving the terminal, and was satisfied enough with them to ship.

### What I did

Reported the graded results in chat instead of generating the eval viewer. Committed the rewrite on the worktree branch `update-atproto-skill` as `16c61d3`, fast-forwarded `main`, removed the worktree and branch, and on approval pushed `main` to `origin` (`3acae71..16c61d3`). This diary step was added afterwards, on Markus's `/fabrik:diary` invocation, together with fixing the diary's file paths to be absolute from the project root.

### Why

The CLAUDE.md flow for this repo: commit in a worktree, fast-forward into `main`, push only after Markus approves the specific commit.

### What worked

The fast-forward was clean; `main` had not moved during the session.

### What didn't work

Nothing went wrong in this step.

### What I learned

For a docs-distillation skill, a chat summary of the comparison (pass rates plus the one or two qualitative differences per prompt) was all the review Markus wanted; the viewer would have been overhead.

### What was tricky

Nothing.

### What warrants review

Nothing beyond Step 1's list.

### Future work

None owed.
