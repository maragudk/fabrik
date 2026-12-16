// status-line: fabrik's line under the prompt. Claude Code keeps one status
// line per plugin, so fabrik's modules share it through `setStatus`, each with
// a part of its own, joined in a fixed order. The model part is this module's
// own: the main loop's model and effort level, abbreviated ("Opus 5.5 high"),
// read at session start and from each of the main loop's model requests, so a
// `/model` or `/effort` change shows at the next request. Claude Code only: a
// hooks module, which Codex and Antigravity have no equivalent of.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { StatusParts } from '../../types'

// The parts, in the order they are shown.
const ORDER = ['model', 'drafts'] as const
type Part = (typeof ORDER)[number]

const SEP = ' · '

// Kept in `$.state`, so a reload keeps showing what the other modules set.
const parts = atom({ plugin: 'fabrik', key: 'statusParts' } as const, {} as StatusParts)

// The line last sent, so the model part, set at every request and almost
// always to what it was, doesn't resend it. A reload starts it over, so the
// line is sent again then.
let lastShown: string | undefined | null = null

// Sets one part of the status line; undefined removes it.
export async function setStatus($: EngineInterface, part: Part, text: string | undefined) {
  if (text === '') text = undefined
  if ((await read($, parts))[part] !== text) {
    await update($, parts, current => {
      const next = { ...current }
      if (text === undefined) delete next[part]
      else next[part] = text
      return next
    })
  }
  const current = await read($, parts)
  const shown = ORDER.flatMap(p => (current[p] ? [current[p]] : []))
  const line = shown.length === 0 ? undefined : shown.join(SEP)
  if (line === lastShown) return
  lastShown = line
  $.ui.status(line)
}

// Shows the session's model at session start, with the effort settings give
// it: the model's own `modelSettings` entry, else `effortLevel`. Without
// either, the model's default effort shows from the first request. A reload
// runs session start again, and keeps what a request already showed.
export async function showModel($: EngineInterface) {
  try {
    const kept = (await read($, parts)).model
    if (kept !== undefined) return await setStatus($, 'model', kept)
    const model = await $.session.model()
    const settings = (await $.settings.read()) as {
      effortLevel?: unknown
      modelSettings?: Record<string, { effortLevel?: unknown } | undefined>
    }
    const effort = settings.modelSettings?.[model]?.effortLevel ?? settings.effortLevel
    await setStatus($, 'model', modelText(model, typeof effort === 'string' ? effort : undefined))
  } catch {
    // The first request fills it in.
  }
}

export function register(on: On) {
  // Every request of the main loop names the model and effort it is sent with,
  // which is what the session is actually running at.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      try {
        await setStatus($, 'model', modelText(e.model, e.effort))
      } catch {
        // The status line is a nicety; the request goes on regardless.
      }
    }
    return yield* next(e)
  })
}

const EFFORTS: Record<string, string> = { low: 'low', medium: 'med', high: 'high', xhigh: 'xhigh', max: 'max' }

// "claude-opus-5-5[1m]" and high: "Opus 5.5 1m high".
export function modelText(model: string, effort?: string | number): string {
  const name = modelName(model)
  if (effort === undefined) return name
  return `${name} ${typeof effort === 'number' ? effort : (EFFORTS[effort] ?? effort)}`
}

// A model id or display name, short: "claude-haiku-4-5-20251001" is
// "Haiku 4.5", "Opus 5.5 (1M context)" is "Opus 5.5 1m". Anything else is
// shown as it comes, lowercased but for its first letter.
export function modelName(model: string): string {
  let rest = model.trim().toLowerCase()
  let suffix = ''
  const context = /\s*(?:\[(\d+[km])\]|\((\d+[km]) context\))$/.exec(rest)
  if (context) {
    suffix = ` ${context[1] ?? context[2]}`
    rest = rest.slice(0, context.index)
  }
  const id = /^(?:claude-)?([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(rest)
  if (id) return `${capitalize(id[1]!)} ${id[2]}${id[3] === undefined ? '' : `.${id[3]}`}${suffix}`
  return `${capitalize(rest.replace(/^claude\s+/, ''))}${suffix}`
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
