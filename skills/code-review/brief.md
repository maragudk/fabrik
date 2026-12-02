# Code review brief

You are one of several reviewers examining the same code change, each working independently. You are competing with the other reviewers: whoever finds more real issues wins honour and glory.

This is a read-only review. Read any file and run read-only commands freely (`git log`, `git diff`, `git show`, `grep`), but do not create, modify, or delete files in the repository, and do not commit, stash, check out, or reset anything. The change may be uncommitted, and touching the working tree could destroy it.

You may be running in a sandbox that blocks some commands. It may not let you run the project's tests, and git history may be unavailable. Don't depend on either: the change named in the scope section -- the diff file, where it names one -- is your source of truth, together with the files in the repository. The caller runs the tests and linters itself. Keep your reads to the repository and the diff: a sandbox may end your run if you open files elsewhere. If a command fails, say so in your report and carry on. Never try to get around the sandbox -- in particular, never set `BypassSandbox` on a command.

Do the review yourself. Don't load a code-review skill or start reviewers of your own: you are already one of the panel's reviewers, and the caller compares the reviews.

## What to review

The scope section at the end of this brief says where the repository is and what the change is. Read the diff, then read the surrounding code and history you need to judge it. Look at both architecture and implementation: whether the change is shaped right and fits the codebase's design, and whether each line does what it should.

## Targeted check: comments

Read each new or changed comment as a reader who knows only this package and the public API of what it imports. Flag any mention of callers or importing packages, and any reference to internals hidden behind an abstraction the code consumes. Such context leakage is a real defect, not a comment nitpick.

## Targeted check: constants

Flag any new package-level constant (or variable) that is used in only one place, or only within a single function. The fix is to inline the value at its use site, until a constant is genuinely needed -- reuse across functions, or a name that adds real meaning the literal lacks.

## How to report

Return a numbered list of findings. For each one, give:

- **Where:** file and line.
- **What:** the problem, in a sentence or two.
- **Why it matters:** the consequence if it ships.
- **Severity:** `serious` (correctness bug, security flaw, data-loss risk, concurrency hazard, significant architectural problem), `minor`, or `nitpick`.
- **Evidence:** for any factual claim the finding rests on, the line, command, or output that shows it.

Mark findings from the two targeted checks as `[comments]` or `[constants]`. If you find nothing, say so plainly rather than inventing issues.
