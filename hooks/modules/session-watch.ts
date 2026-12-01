// session-watch: tells a `fabrik:lead` session about its own session. It
// nudges the lead, once per crossing, to suggest exporting (where the project
// keeps exports) and compacting when its context window fills up, keeps a
// status line with the context figure under the prompt until that clears, and reports
// the account's weekly usage at every 5 percentage points. Claude Code only: a
// hooks module, which Codex and Antigravity have no equivalent of. The lead
// can't run /export or /compact itself, so the nudge asks it to suggest them
// to the user at a natural stopping point. Nothing here interrupts a turn.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage } from 'claude-code'

const AGENT = 'fabrik:lead'
// Nudge at or above this; stay quiet until a compaction brings it below the
// clear level.
const NUDGE_PCT = 35
const CLEAR_PCT = 20
// Where the project keeps exported conversations, if it does.
const EXPORTS_DIR = 'docs/conversations'
// Weekly usage is reported each time it reaches a new multiple of this.
const WEEKLY_STEP_PCT = 5

const nudged = atom({ plugin: 'fabrik', key: 'leadContextNudged' } as const, false)
// The multiple of WEEKLY_STEP_PCT last reported; -1 before the first report.
const weeklyStep = atom({ plugin: 'fabrik', key: 'leadWeeklyStep' } as const, -1)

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

  const usage = await $.session.usage()
  await checkContext($, usage)
  await checkWeekly($, usage)
}

async function checkContext($: EngineInterface, { context }: SessionUsage) {
  const pct = context.percent
  if (pct === undefined) return

  const wasNudged = await read($, nudged)

  // Below the clear level after a nudge (a compaction): the nudge and the
  // status line both clear.
  if (wasNudged && pct < CLEAR_PCT) {
    await update($, nudged, () => false)
    $.ui.status(undefined)
    return
  }
  if (!wasNudged && pct < NUDGE_PCT) return

  const cwd = await $.session.cwd()
  const hasExports = await $.fs.exists(`${cwd}/${EXPORTS_DIR}`)

  // From the nudge until it clears, a status line under the prompt keeps the
  // current figure in front of the user.
  $.ui.status(`Context ${pct}% full`)

  if (wasNudged) return
  await update($, nudged, () => true)

  const steps = hasExports
    ? `export the conversation with /export first (this project keeps exports in ${EXPORTS_DIR}/, and compaction drops the earlier conversation), then compact it with /compact`
    : `compact the conversation with /compact`

  const text =
    `Context nudge (informational): this session's context window is ${pct}% full. ` +
    `At the next natural stopping point, suggest to the user that they ${steps}. ` +
    `Don't interrupt work in progress for this.`

  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
}

// The account's 7-day usage window, shared by every session on the account.
// The figure comes from the last API response, so checking after each turn
// sees every change.
async function checkWeekly($: EngineInterface, { rateLimits }: SessionUsage) {
  const weekly = rateLimits.find(r => r.kind === 'seven_day')
  if (!weekly) return

  const step = Math.floor(weekly.percentUsed / WEEKLY_STEP_PCT) * WEEKLY_STEP_PCT
  const last = await read($, weeklyStep)
  if (step === last) return
  await update($, weeklyStep, () => step)
  // A lower step means the window reset: start counting again, quietly.
  if (step < last) return

  const fable = await readFableWeekly($).catch(() => undefined)
  const fableText = fable
    ? ` Fable has a weekly window of its own, at ${fable.percent}%.${resetsText(fable.resetsAt)}`
    : ''
  const text =
    `Weekly usage (informational, no reply needed): the account's 7-day usage window is at ${weekly.percentUsed}%.${resetsText(weekly.resetsAt)}${fableText} ` +
    `Every session on the account draws from these.`

  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
}

function resetsText(resetsAt: string | undefined): string {
  return resetsAt ? ` It resets ${resetsAt.slice(0, 16).replace('T', ' ')} UTC.` : ''
}

// The session's own usage figures carry no per-model windows, so Fable's weekly
// window comes from the endpoint Claude's usage page uses. It is undocumented
// and can change, so anything unexpected means no Fable figure, not an error.
// The session's credential is spent through a handle; the module never sees it.
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

type UsageResponse = {
  limits?: {
    kind?: string
    percent?: number
    resets_at?: string
    scope?: { model?: { display_name?: string } } | null
  }[]
}

async function readFableWeekly($: EngineInterface): Promise<{ percent: number; resetsAt?: string } | undefined> {
  const auth = await $.session.authorize()
  if (!auth || auth.kind !== 'bearer') return undefined
  const res = await $.http.fetch(USAGE_URL, {
    headers: { 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json' },
    auth: auth.handle,
  })
  if (!res.ok) return undefined
  const body = JSON.parse(res.text) as UsageResponse
  const fable = body.limits?.find(
    l => l.kind === 'weekly_scoped' && l.scope?.model?.display_name?.toLowerCase() === 'fable',
  )
  if (typeof fable?.percent !== 'number') return undefined
  return { percent: fable.percent, resetsAt: fable.resets_at }
}
