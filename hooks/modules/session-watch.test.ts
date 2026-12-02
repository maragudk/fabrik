import { expect, mock, test } from 'claude-code/testing'
import type { CommandSpec, On, SessionMessage } from 'claude-code'

const ROOT = '/Users/markus/proj'
const EXPORTS = `${ROOT}/docs/conversations`
const DRAFTS = `${EXPORTS}/drafts`
const SESSION_ID = '0a1b2c3d-4e5f-6789-abcd-ef0123456789'

// A fake session and project: tests set who the session runs as, where its
// shell has gone, whether the project keeps exports, and what the usage figures
// say. Files written land in `files`, by path; the directories a write makes,
// as `$.fs.write` makes them, stay in `dirs` after the files are moved out.
function session(on: On) {
  const dials: {
    agentType: string | undefined
    cwd: string // the session's directory, which a shell `cd` moves; the project root stays
    hasExports: boolean
    weekly: number | undefined // the 7-day window's percent used; undefined: no reading
    fable: number | 'down' | 'signed-out' | undefined // Fable's weekly percent, per the usage endpoint
    isWriteDenied: boolean // every file write fails
    isIdReadDenied: boolean // reading the conversation by session id is refused
    isRegisterRefused: boolean // registering a slash command fails
  } = {
    agentType: 'fabrik:lead',
    cwd: ROOT,
    hasExports: true,
    weekly: undefined,
    fable: undefined,
    isWriteDenied: false,
    isIdReadDenied: false,
    isRegisterRefused: false,
  }
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const clock = mock.clock(on, { now: Date.UTC(2026, 11, 2, 9, 30) })

  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', agentType: dials.agentType } }))
  on('session.usage', () => ({
    value: {
      // 2026-12-01 at noon UTC, which is the 1st in every zone a test runs in.
      startedAt: Date.UTC(2026, 11, 1, 12),
      context: { window: 1_000_000, percent: 40 },
      rateLimits:
        dials.weekly === undefined
          ? []
          : [{ kind: 'seven_day', percentUsed: dials.weekly, resetsAt: '2026-12-04T20:00:00.000Z' }],
    },
  }))
  on('session.cwd', () => ({ value: dials.cwd }))
  on('session.root', () => ({ value: ROOT }))
  on('session.id', () => ({ value: SESSION_ID }))
  on('fs.exists', (_, e) => ({ value: (dials.hasExports && e.path === EXPORTS) || dirs.has(e.path) }))
  on('fs.list', (_, e) => {
    if (e.path !== DRAFTS) return { value: [] }
    const names = [...files.keys()].filter(p => p.startsWith(`${DRAFTS}/`)).map(p => p.slice(DRAFTS.length + 1))
    return { value: names.map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })) }
  })
  on('fs.write', (_, e) => {
    if (dials.isWriteDenied) throw new Error(`EACCES: permission denied, ${e.path}`)
    files.set(e.path, e.text)
    for (let p = e.path.slice(0, e.path.lastIndexOf('/')); p.length > ROOT.length; p = p.slice(0, p.lastIndexOf('/'))) dirs.add(p)
    return { value: undefined }
  })
  const ran: string[][] = []
  on('process.run', (_, e) => {
    ran.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // By session id, every row since the last compaction; without, a read capped
  // at the newest rows, here only the last one.
  on('session.messages', (_, e) => {
    if (e.id === undefined) return { value: CONVERSATION.slice(-1) }
    if (dials.isIdReadDenied || e.id !== SESSION_ID) return { value: { deny: 'not by id' } }
    return { value: CONVERSATION }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const registered: CommandSpec[] = []
  on('command.register', (_, e) => {
    if (dials.isRegisterRefused) throw new Error('export-trace is taken')
    registered.push(e)
    return { value: { command: e.name } }
  })
  on('turn.complete', () => ({ text: '' }))
  on('session.compact', (_, e) => ({ messages: e.messages.slice(-1) }))
  on('session.authorize', () => ({ value: dials.fable === 'signed-out' ? null : { handle: 'h-1', kind: 'bearer' } }))
  const fetched: { url: string; auth?: string }[] = []
  on('http.fetch', (_, e) => {
    fetched.push({ url: e.url, auth: e.init?.auth })
    if (dials.fable === 'down') return { value: { status: 503, ok: false, headers: {}, text: 'nope' } }
    const limits: unknown[] = [{ kind: 'weekly_all', percent: dials.weekly, scope: null }]
    if (typeof dials.fable === 'number') {
      limits.push({
        kind: 'weekly_scoped',
        percent: dials.fable,
        resets_at: '2026-12-06T19:59:59.660010+00:00',
        scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      })
    }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ limits }) } }
  })
  // The status line under the prompt as the user sees it: the last text set.
  const status: { text: string | undefined } = { text: undefined }
  on('ui.status', (_, e) => {
    status.text = e.text
    return { value: undefined }
  })

  const rows = mock.session(on)
  const texts = () =>
    rows.appended().map(row => row.message.content.map(b => ('text' in b ? b.text : '')).join(''))

  return { dials, texts, fetched, status, files, dirs, registered, ran, clock }
}

let turns = 0
const turn = (agentId?: string) => ({
  answer: 'Done.',
  durationMs: 1000,
  isAborted: false,
  turnId: `turn-${++turns}`,
  reason: 'answer' as const,
  ...(agentId === undefined ? {} : { agentId }),
})

const user = (text: string, toolResults = false): SessionMessage => ({
  role: 'user',
  text,
  toolUses: [],
  ...(toolResults ? { toolResults: [{ tool_use_id: 't', text: 'SECRET_FILE_CONTENTS', isError: false }] } : {}),
})
const assistant = (text: string, ...tools: string[]): SessionMessage => ({
  role: 'assistant',
  text,
  toolUses: tools.map((tool, i) => ({ tool_use_id: `t-${i}`, tool, input: { command: 'cat ~/.ssh/id_ed25519' }, text: 'SECRET_RESULT' })),
})

const CONVERSATION: SessionMessage[] = [
  user('<system-reminder>Note from the fabrik plugin: disk is fine.</system-reminder>\nCan hooks see weekly usage?'),
  assistant('Let me check.', 'Bash'),
  user('', true),
  assistant('', 'Bash', 'Read'),
  user('', true),
  assistant('Yes. It returns rateLimits.\nOne window per kind.'),
  user('Build it.'),
]

const draftPath = (n: number) => `${DRAFTS}/2026-12-01-0a1b2c3d-${n}.txt`

// The trace without its header line.
const body = (draft: string | undefined) => draft?.split('\n\n').slice(1).join('\n\n')
// CONVERSATION's trace.
const TRACE = [
  '❯ Can hooks see weekly usage?',
  '⏺ Let me check.',
  '  (used Bash ×2, Read)',
  '⏺ Yes. It returns rateLimits.\n  One window per kind.',
  '❯ Build it.\n',
].join('\n\n')

test('a compaction saves a trace: user text, tools used, model text, and nothing else', async ($, on) => {
  const { files } = session(on)

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  const draft = files.get(draftPath(1))
  expect(draft).toBeDefined()
  expect(draft).toMatch(/^Conversation trace saved by fabrik before a auto compaction, .* UTC\. Session 0a1b2c3d-4e5f-6789-abcd-ef0123456789\.\n\n/)
  expect(body(draft)).toBe(TRACE)
  expect(draft).not.toMatch(/SECRET|id_ed25519|system-reminder|disk is fine/)
})

test('after the compaction, the lead is asked to commit the draft', async ($, on) => {
  const { texts } = session(on)

  await $.session.compact({ trigger: 'manual', messages: CONVERSATION })

  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/saved to docs\/conversations\/drafts\/2026-12-01-0a1b2c3d-1\.txt/)
  expect(texts()[0]).toMatch(/Commit it in the usual fashion/)
  expect(texts()[0]).toMatch(/new file, replaces an earlier export of this conversation, or is appended to an earlier trace of this session/)
  expect(texts()[0]).toMatch(/here 0a1b2c3d-4e5f-6789-abcd-ef0123456789/)
})

test('numbering goes on after the lead moves earlier drafts out', async ($, on) => {
  const { files } = session(on)

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  // Committed: moved out of drafts/.
  files.clear()
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  expect([...files.keys()]).toEqual([draftPath(2)])
})

test('each compaction gets the next number, so nothing is overwritten', async ($, on) => {
  const { files } = session(on)

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  expect([...files.keys()]).toEqual([draftPath(1), draftPath(2)])
})

test('a status line shows while drafts wait, and clears once they are committed', async ($, on) => {
  const { status, files } = session(on)

  await $.turn.complete(turn())
  expect(status.text).toBeUndefined()

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  expect(status.text).toBe('1 conversation draft to commit in docs/conversations/drafts/')
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  await $.turn.complete(turn())
  expect(status.text).toBe('2 conversation drafts to commit in docs/conversations/drafts/')

  // The lead moved them out of drafts/ and committed them.
  files.clear()
  await $.turn.complete(turn())
  expect(status.text).toBeUndefined()
})

test('no draft in a project that keeps no exports', async ($, on) => {
  const { dials, files, texts } = session(on)
  dials.hasExports = false

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  expect(files.size).toBe(0)
  expect(texts()).toEqual([])
})

test('no draft outside the lead', async ($, on) => {
  const { dials, files, texts, status } = session(on)
  dials.agentType = 'fabrik:builder'

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  await $.turn.complete(turn())

  expect(files.size).toBe(0)
  expect(texts()).toEqual([])
  expect(status.text).toBeUndefined()
})

test("no draft for a subagent's compaction or a precompute", async ($, on) => {
  const { files } = session(on)

  await $.session.compact({ trigger: 'auto', agentId: 'agent-1', messages: CONVERSATION })
  await $.session.compact({ trigger: 'precompute', messages: CONVERSATION })

  expect(files.size).toBe(0)
})

test('weekly usage is reported at every new multiple of 5', async ($, on) => {
  const { dials, texts } = session(on)

  dials.weekly = 36
  await $.turn.complete(turn())
  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/7-day usage window is at 36%\. It resets 2026-12-04 20:00 UTC\./)

  // Same step: quiet.
  dials.weekly = 39.5
  await $.turn.complete(turn())
  expect(texts().length).toBe(1)

  dials.weekly = 40
  await $.turn.complete(turn())
  // A big jump reports once, at the new level, not once per step skipped.
  dials.weekly = 52.5
  await $.turn.complete(turn())
  expect(texts().length).toBe(3)
  expect(texts()[1]).toMatch(/at 40%/)
  expect(texts()[2]).toMatch(/at 52.5%/)
})

test('after the weekly window resets, counting starts again quietly', async ($, on) => {
  const { dials, texts } = session(on)

  dials.weekly = 97
  await $.turn.complete(turn())
  dials.weekly = 2
  await $.turn.complete(turn())
  expect(texts().length).toBe(1)

  dials.weekly = 5
  await $.turn.complete(turn())
  expect(texts().length).toBe(2)
  expect(texts()[1]).toMatch(/at 5%/)
})

test('weekly usage is for the lead only', async ($, on) => {
  const { dials, texts } = session(on)
  dials.agentType = undefined
  dials.weekly = 60

  await $.turn.complete(turn())

  expect(texts()).toEqual([])
})

test("the weekly report includes Fable's own window", async ($, on) => {
  const { dials, texts, fetched } = session(on)
  dials.weekly = 36
  dials.fable = 100

  await $.turn.complete(turn())

  expect(texts()[0]).toMatch(/at 36%\. It resets 2026-12-04 20:00 UTC\. Fable has a weekly window of its own, at 100%\. It resets 2026-12-06 19:59 UTC\./)
  expect(fetched).toEqual([{ url: 'https://api.anthropic.com/api/oauth/usage', auth: 'h-1' }])
})

test('Fable is only looked up when there is a weekly report to make', async ($, on) => {
  const { dials, fetched } = session(on)
  dials.weekly = 36
  dials.fable = 80

  await $.turn.complete(turn())
  dials.weekly = 37
  await $.turn.complete(turn())
  await $.turn.complete(turn())

  expect(fetched.length).toBe(1)
})

for (const fable of ['down', 'signed-out'] as const) {
  test(`without a Fable figure (${fable}), the weekly report still arrives`, async ($, on) => {
    const { dials, texts } = session(on)
    dials.weekly = 41
    dials.fable = fable

    await $.turn.complete(turn())

    expect(texts().length).toBe(1)
    expect(texts()[0]).toMatch(/at 41%/)
    expect(texts()[0]).not.toMatch(/Fable/)
  })
}


test('a slash command and its output read as they do in /export', async ($, on) => {
  const { files } = session(on)

  await $.session.compact({
    trigger: 'auto',
    messages: [
      user('<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'),
      user('<local-command-stdout>\x1b[2mCompacted (ctrl+o to see full summary)\x1b[22m</local-command-stdout>'),
      user('<command-name>/model</command-name><command-message>model</command-message><command-args>fable</command-args>'),
      user('<local-command-caveat>Caveat: the messages below were generated by the user while running local commands.</local-command-caveat>'),
      assistant('Done.'),
    ],
  })

  expect(body(files.get(draftPath(1)))).toBe(
    ['❯ /compact', '  ⎿ Compacted (ctrl+o to see full summary)', '❯ /model fable', '⏺ Done.\n'].join('\n\n'),
  )
})

// What the engine passes when the person types /export-trace at the terminal.
const EXPORT_TRACE = {
  command: 'export-trace',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 120 },
} as const

test('the /export-trace command is registered at session start', async ($, on) => {
  const { registered } = session(on)

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })

  expect(registered.length).toBe(1)
  expect(registered[0]?.name).toBe('export-trace')
  expect(registered[0]?.description).toMatch(/\S/)
  // It waits for the turn to end, so the transcript it reads is settled.
  expect(registered[0]?.immediate).toBeUndefined()
})

test('a refused registration does not stop the session starting', async ($, on) => {
  const { dials, ran, clock } = session(on)
  dials.isRegisterRefused = true

  expect(await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })).toEqual({ cwd: ROOT })
  await clock.settle()

  // The rest of the plugin's start went ahead: resource-watch's first check ran.
  expect(ran.length).toBeGreaterThan(0)
})

test('/export-trace saves a trace in any session, making docs/conversations/ where it is missing', async ($, on) => {
  const { dials, files } = session(on)
  dials.agentType = undefined
  dials.hasExports = false

  const result = await $.command.run(EXPORT_TRACE)

  const draft = files.get(draftPath(1))
  expect(draft).toMatch(/^Conversation trace saved by fabrik on request, 2026-12-02 09:30 UTC\. Session 0a1b2c3d-4e5f-6789-abcd-ef0123456789\.\n\n/)
  expect(body(draft)).toBe(TRACE)
  expect(draft).not.toMatch(/SECRET|id_ed25519|system-reminder|disk is fine/)

  expect(result.text).toMatch(/docs\/conversations\/drafts\/2026-12-01-0a1b2c3d-1\.txt/)
  // The model reads the context, which names the file too.
  expect(result.isTextDisplayOnly).toBe(true)
  expect(result.context?.length).toBe(1)
  const context = result.context?.[0]
  expect(context).toMatch(/docs\/conversations\/drafts\/2026-12-01-0a1b2c3d-1\.txt/)
  expect(context).toMatch(/Commit it in the usual fashion for exported conversations: move it out of drafts\/ into docs\/conversations\/ and commit it/)
  expect(context).toMatch(/new file, replaces an earlier export of this conversation, or is appended to an earlier trace of this session/)
  expect(context).toMatch(/here 0a1b2c3d-4e5f-6789-abcd-ef0123456789/)
  expect(context).not.toMatch(/interrupt/)
})

test('/export-trace and compactions share numbering, with drafts waiting or moved out', async ($, on) => {
  const { files } = session(on)

  await $.command.run(EXPORT_TRACE)
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  expect([...files.keys()]).toEqual([draftPath(1), draftPath(2)])
  expect(files.get(draftPath(1))).toMatch(/^Conversation trace saved by fabrik on request/)
  expect(files.get(draftPath(2))).toMatch(/^Conversation trace saved by fabrik before a auto compaction/)

  // Committed: moved out of drafts/, so only the session's count knows them.
  files.clear()
  await $.command.run(EXPORT_TRACE)
  files.clear()
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })
  expect([...files.keys()]).toEqual([draftPath(4)])
})

test('/export-trace shows the drafts status line in the lead only', async ($, on) => {
  const { dials, status } = session(on)

  dials.agentType = 'fabrik:builder'
  await $.command.run(EXPORT_TRACE)
  expect(status.text).toBeUndefined()

  dials.agentType = 'fabrik:lead'
  await $.command.run(EXPORT_TRACE)
  expect(status.text).toBe('2 conversation drafts to commit in docs/conversations/drafts/')
})

test('/export-trace says so when the trace cannot be saved', async ($, on) => {
  const { dials, files } = session(on)
  dials.isWriteDenied = true

  const result = await $.command.run(EXPORT_TRACE)

  expect(files.size).toBe(0)
  expect(result.text).toMatch(/^Could not save/)
  expect(result.context).toBeUndefined()
  expect(result.exitCode).toBe(1)
})

test('/export-trace saves under the project root wherever the shell has gone', async ($, on) => {
  const { dials, files } = session(on)
  dials.cwd = `${ROOT}/hooks`

  await $.command.run(EXPORT_TRACE)
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  expect([...files.keys()]).toEqual([draftPath(1), draftPath(2)])
})

test('/export-trace falls back to the newest rows where the session cannot be read by id', async ($, on) => {
  const { dials, files } = session(on)
  dials.isIdReadDenied = true

  const result = await $.command.run(EXPORT_TRACE)

  expect(result.context?.length).toBe(1)
  expect(body(files.get(draftPath(1)))).toBe('❯ Build it.\n')
})

test('no compaction draft outside the lead, even where /export-trace made docs/conversations/', async ($, on) => {
  const { dials, files, dirs, texts } = session(on)
  dials.agentType = undefined
  dials.hasExports = false

  await $.command.run(EXPORT_TRACE)
  expect(dirs.has(EXPORTS)).toBe(true)
  files.clear()
  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  expect(files.size).toBe(0)
  expect(texts()).toEqual([])
})
