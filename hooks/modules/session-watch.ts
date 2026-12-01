// session-watch: nudges a `fabrik:lead` session, once per crossing, to suggest
// exporting (where the project keeps exports) and compacting when its context
// window fills up. Claude Code only: a hooks module, which Codex and
// Antigravity have no equivalent of. The lead can't run /export or /compact
// itself, so the nudge asks it to suggest them to the user at a natural
// stopping point, and never interrupts a turn.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const AGENT = 'fabrik:lead'
// Nudge at or above this; stay quiet until a compaction brings it below the
// clear level.
const NUDGE_PCT = 35
const CLEAR_PCT = 20
// Where the project keeps exported conversations, if it does.
const EXPORTS_DIR = 'docs/conversations'

const nudged = atom({ plugin: 'fabrik', key: 'leadContextNudged' } as const, false)

export const register: Register = on => {
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // Subagents have context windows of their own; only the main loop counts.
    if (e.agentId === undefined) {
      try {
        await check($)
      } catch {
        // A failed check is skipped; the next turn tries again.
      }
    }
    return result
  })
}

async function check($: EngineInterface) {
  const { agentType } = await $.session.info()
  if (agentType !== AGENT) return

  const { context } = await $.session.usage()
  const pct = context.percent
  if (pct === undefined) return

  const wasNudged = await read($, nudged)

  if (wasNudged) {
    if (pct < CLEAR_PCT) await update($, nudged, () => false)
    return
  }
  if (pct < NUDGE_PCT) return

  await update($, nudged, () => true)

  const cwd = await $.session.cwd()
  const hasExports = await $.fs.exists(`${cwd}/${EXPORTS_DIR}`)
  const steps = hasExports
    ? `export the conversation with /export first (this project keeps exports in ${EXPORTS_DIR}/, and compaction drops the earlier conversation), then compact it with /compact`
    : `compact the conversation with /compact`

  const text =
    `Context nudge (informational): this session's context window is ${pct}% full. ` +
    `At the next natural stopping point, suggest to the user that they ${steps}. ` +
    `Don't interrupt work in progress for this.`

  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
}
