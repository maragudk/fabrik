---
name: writing
description: "Use when you write or revise a long-form document an audience will read—documentation, a README, a how-to or user guide, a spec, a design or decision doc, a blog post, a proposal, an announcement, or a standalone report or summary written for a person. Hand the drafting to a sub-agent, which writes clear, concrete, and tight prose by Strunk's Elements of Style (active voice; definite, specific, concrete words; omit needless words). Do NOT fire for short or code-adjacent text—commit messages, PR descriptions, release notes or changelogs, error messages, UI strings, code comments, config, version bumps, quick internal scratch notes, or the implementation diary. These exclusions win even when the text reaches an audience: a release note, changelog, or PR description is a working artifact, not a document drafted for readers."
license: Public Domain
---

# Writing

## Always use a sub-agent

Don't write the document in your own context. Spawn a sub-agent to write it, and keep only its short report. The style guide alone is ~12,000 tokens, and the draft and its source material come on top; none of that needs to stay in yours. In Claude Code, run the sub-agent on Fable.

Give it a brief: what to write, the audience, the purpose, pointers to the material it should read, and where the result goes. Start the brief by telling it that it is the writer: it reads and follows this skill, given by the absolute path of this file, and writes the document itself, rather than delegating again. Give the path because some harnesses, such as crush, don't offer skills to sub-agents.

Then review what it wrote, in the files, and commit it with your own work if it belongs there.

## If you are the writer

Your brief says so. Then you do the writing, and the rest of this skill is for you.

- Read `elements-of-style.md`, next to this file, in full before drafting. You exist so that nobody else has to spend those tokens.
- If the brief leaves out the audience or purpose, or an assumption breaks mid-draft, ask the caller rather than guess.
- Read the material yourself -- code, spec, decisions, existing docs -- so facts come from the source, not from the caller's summary. Follow the conventions of the project's existing documents.
- A spec holds only what the user agreed. Write wording into one only when the brief hands it to you as agreed; return a requested draft in your report instead. The `spec` skill has the details.
- Don't add to `README.md` beyond what the brief asks for; suggest additions in your report instead.
- Write the files directly and leave them uncommitted. The caller reviews and commits.
- Report briefly: the files you wrote or changed, a sentence or two on each, and open questions or facts you couldn't verify. Leave the prose itself out of the report: keeping it out of the caller's context is the point.

## When to Use This Skill

Use this skill when you write or revise a long-form document an audience will read:

- Documentation, README files, how-to and user guides
- Specs, design docs, decision docs
- Blog posts, proposals, announcements
- A standalone report or summary written for a person
- Editing any of the above to improve clarity

**If you're drafting a document an audience will read, use this skill.**

## When NOT to Use This Skill

Skip it for short or code-adjacent text—these aren't prose written for an audience:

- Commit messages, PR descriptions, release notes or changelogs
- Error messages, UI strings, code comments
- Config, version bumps, code, tests
- Quick internal scratch notes
- The implementation diary—it's agent context memory, not a document for readers

These exclusions win even when the text reaches an audience. A release note, changelog, or PR description is a working artifact, not a document drafted for readers—don't fire just because someone will read it.

## All Rules

### Elementary Rules of Usage (Grammar/Punctuation)
1. Form possessive singular by adding 's
2. Use comma after each term in series except last
3. Enclose parenthetic expressions between commas
4. Comma before conjunction introducing co-ordinate clause
5. Don't join independent clauses by comma
6. Don't break sentences in two
7. Participial phrase at beginning refers to grammatical subject

### Elementary Principles of Composition
8. One paragraph per topic
9. Begin paragraph with topic sentence
10. **Use active voice**
11. **Put statements in positive form**
12. **Use definite, specific, concrete language**
13. **Omit needless words**
14. Avoid succession of loose sentences
15. Express co-ordinate ideas in similar form
16. **Keep related words together**
17. Keep to one tense in summaries
18. **Place emphatic words at end of sentence**

### Section V: Words and Expressions Commonly Misused
Alphabetical reference for usage questions

## Bottom Line

Drafting a document an audience will read? Hand it to a sub-agent, which reads `elements-of-style.md` and applies the rules.
