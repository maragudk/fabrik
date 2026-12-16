// session-watch: saves traces of the conversation for the project to commit,
// and tells a `fabrik:lead` session about its own session. Before each
// compaction of a lead's main conversation, in a project that keeps exported
// conversations, it saves a trace of the conversation (the user's text, which
// tools were used, and the model's text) to a draft, asks the lead to commit it
// in the usual fashion, and keeps a part of fabrik's status line under the
// prompt while drafts wait. In any session, `/export-trace` saves the same
// draft on request, making `docs/conversations/` where the project has none. It
// also reports the account's weekly usage to the lead at every 5 percentage
// points. Claude Code only: a hooks module, which Codex and Antigravity have no
// equivalent of. Nothing here interrupts a turn.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage, SessionUsage } from 'claude-code'

import { setStatus } from './status-line'

const AGENT = 'fabrik:lead'
// Where the project keeps exported conversations, if it does, and where drafts
// wait to be committed. Both are under the project root.
const EXPORTS_DIR = 'docs/conversations'
const DRAFTS_DIR = `${EXPORTS_DIR}/drafts`
// Weekly usage is reported each time it reaches a new multiple of this.
const WEEKLY_STEP_PCT = 5

// The multiple of WEEKLY_STEP_PCT last reported; -1 before the first report.
const weeklyStep = atom({ plugin: 'fabrik', key: 'leadWeeklyStep' } as const, -1)
// How many drafts this session has saved, before compactions and on request
// alike, so numbering goes on after earlier drafts are moved out of drafts/.
const draftCount = atom({ plugin: 'fabrik', key: 'leadDraftCount' } as const, 0)


// Registers `/export-trace`, for a session that is starting. The built-in
// /export is taken.
export async function registerCommands($: EngineInterface) {
  try {
    // Not `immediate`: it waits for the turn to end, so the transcript is settled.
    await $.command.register({
      name: 'export-trace',
      description: `Save a trace of this conversation to ${DRAFTS_DIR}/ for committing`,
    })
  } catch {
    // No command is no reason to stop the session starting.
  }
}

export const register: Register = on => {
  // The command's name is a literal in the matcher, so `claude plugin validate`
  // sees this hook answer its own command rather than gate it.
  on('command.run', { command: 'export-trace' }, async $ => {
    try {
      const draft = await saveDraft($, 'on request', await conversation($))
      try {
        // The status line stays the lead's, as it is for compaction drafts.
        if (await isLead($)) await showDrafts($)
      } catch {
        // The draft is saved; the status line catches up after the next turn.
      }
      return {
        text: `Saved a trace of this conversation to ${DRAFTS_DIR}/${draft.name}.`,
        context: [`At the user's request, the conversation was saved to ${DRAFTS_DIR}/${draft.name}. ${commitText(draft)}`],
        // The model reads the context, which names the file too.
        isTextDisplayOnly: true,
      }
    } catch (err) {
      return {
        text: `Could not save a trace of this conversation: ${err instanceof Error ? err.message : String(err)}`,
        exitCode: 1,
      }
    }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // Subagents have sessions of their own to worry about; only the main loop counts.
    if (e.agentId === undefined) {
      try {
        await check($)
      } catch {
        // A failed check is skipped; the next turn tries again.
      }
    }
    return result
  })

  on('session.compact', async ($, e, next) => {
    // A precompute installs nothing; the compaction that uses it comes as its
    // own dispatch, and that is the one exported.
    let draft: Draft | undefined
    if (e.agentId === undefined && e.trigger !== 'precompute') {
      try {
        draft = await saveCompactionDraft($, e.trigger, e.messages)
      } catch {
        // No draft is no reason to stop the compaction.
      }
    }

    const result = await next(e)

    if (draft !== undefined && !('skip' in result && result.skip !== undefined)) {
      const text =
        `Before this compaction, the conversation was saved to ${DRAFTS_DIR}/${draft.name}. ` +
        `${commitText(draft)} Don't interrupt work in progress for this.`
      await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
    }
    return result
  })
}

// The main conversation since its last compaction, as a compaction would get
// it. A read without the session's id stops at the newest 4096 rows, so that
// is only the fallback.
async function conversation($: EngineInterface): Promise<readonly SessionMessage[]> {
  const rows = await $.session.messages({ id: await $.session.id() })
  return 'deny' in rows ? $.session.messages() : rows
}

async function isLead($: EngineInterface): Promise<boolean> {
  const { agentType } = await $.session.info()
  return agentType === AGENT
}

async function check($: EngineInterface) {
  if (!(await isLead($))) return

  await showDrafts($)
  await checkWeekly($, await $.session.usage())
}

// The drafts waiting in this project, of any session.
async function listDrafts($: EngineInterface): Promise<string[]> {
  const root = await $.session.root()
  try {
    const entries = await $.fs.list(`${root}/${DRAFTS_DIR}`)
    return entries.filter(f => f.kind === 'file' && f.name.endsWith('.txt')).map(f => f.name)
  } catch {
    return []
  }
}

async function showDrafts($: EngineInterface) {
  const count = (await listDrafts($)).length
  await setStatus(
    $,
    'drafts',
    count === 0
      ? undefined
      : `${count} conversation draft${count === 1 ? '' : 's'} to commit in ${DRAFTS_DIR}/`,
  )
}

type Draft = { name: string; sessionId: string }

// What the model is asked to do with a saved draft.
function commitText(draft: Draft): string {
  return (
    `Commit it in the usual fashion for exported conversations: move it out of drafts/ into ${EXPORTS_DIR}/ and commit it, ` +
    `deciding whether it becomes a new file, replaces an earlier export of this conversation, or is appended to an earlier trace of this session ` +
    `(each trace's first line names its session, here ${draft.sessionId}).`
  )
}

// The draft before a compaction, or undefined where none is saved: not the
// lead, or a project that keeps no exports.
async function saveCompactionDraft(
  $: EngineInterface,
  trigger: string,
  messages: readonly SessionMessage[],
): Promise<Draft | undefined> {
  if (!(await isLead($))) return undefined
  const root = await $.session.root()
  if (!(await $.fs.exists(`${root}/${EXPORTS_DIR}`))) return undefined

  const draft = await saveDraft($, `before a ${trigger} compaction`, messages)
  await showDrafts($)
  return draft
}

// Writes the trace to drafts/, which the write makes where it is missing, and
// answers what it wrote. `when` says in the header why it was saved.
async function saveDraft(
  $: EngineInterface,
  when: string,
  messages: readonly SessionMessage[],
): Promise<Draft> {
  const [root, id, usage, now, existing] = await Promise.all([
    $.session.root(),
    $.session.id(),
    $.session.usage(),
    $.clock.now(),
    listDrafts($),
  ])
  // Named by the day the session started, the session, and which of its
  // drafts this is, so a resumed session never overwrites its own.
  const prefix = `${localDate(usage.startedAt)}-${id.slice(0, 8)}-`
  const taken = existing
    .filter(name => name.startsWith(prefix))
    .map(name => Number(name.slice(prefix.length, -'.txt'.length)))
    .filter(Number.isInteger)
  const n = Math.max(await read($, draftCount), ...taken) + 1
  await update($, draftCount, () => n)
  const name = `${prefix}${n}.txt`

  const header = `Conversation trace saved by fabrik ${when}, ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC. Session ${id}.`
  await $.fs.write(`${root}/${DRAFTS_DIR}/${name}`, `${header}\n\n${renderTrace(messages)}`)
  return { name, sessionId: id }
}

function localDate(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// The user's text, which tools were used (names and counts only, never inputs
// or results), and the model's text, in /export's marks. System reminders are
// the harness talking, not the user, so they are left out.
export function renderTrace(messages: readonly SessionMessage[]): string {
  const blocks: string[] = []
  let tools = new Map<string, number>()

  const flushTools = () => {
    if (tools.size === 0) return
    const used = [...tools].map(([tool, n]) => (n === 1 ? tool : `${tool} ×${n}`)).join(', ')
    blocks.push(`  (used ${used})`)
    tools = new Map()
  }
  const block = (mark: string, text: string) => {
    flushTools()
    blocks.push(`${mark} ${text.replace(/\n/g, '\n  ')}`)
  }

  for (const m of messages) {
    const text = m.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
    if (m.role === 'user') {
      // A slash command and its output are stored as tags; /export shows them
      // as the command line and its result, so the trace does too.
      const command = /<command-name>([\s\S]*?)<\/command-name>[\s\S]*?<command-args>([\s\S]*?)<\/command-args>/.exec(text)
      const output = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text)
      if (command) block('❯', `${command[1]} ${command[2]}`.trim())
      else if (output) blocks.push(`  ⎿ ${(output[1] ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim()}`)
      else if (/^<local-command-caveat>/.test(text)) continue
      else if (text !== '') block('❯', text)
      continue
    }
    if (text !== '') block('⏺', text)
    for (const use of m.toolUses) tools.set(use.tool, (tools.get(use.tool) ?? 0) + 1)
  }
  flushTools()

  return `${blocks.join('\n\n')}\n`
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
