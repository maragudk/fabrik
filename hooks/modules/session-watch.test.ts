import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionMessage } from 'claude-code'

const CWD = '/Users/markus/proj'
const DRAFTS = `${CWD}/docs/conversations/drafts`
const SESSION_ID = '0a1b2c3d-4e5f-6789-abcd-ef0123456789'

// A fake session and project: tests set who the session runs as, whether the
// project keeps exports, and what the usage figures say. Files written land in
// `files`, by path.
function session(on: On) {
  const dials: {
    agentType: string | undefined
    hasExports: boolean
    weekly: number | undefined // the 7-day window's percent used; undefined: no reading
    fable: number | 'down' | 'signed-out' | undefined // Fable's weekly percent, per the usage endpoint
  } = {
    agentType: 'fabrik:lead',
    hasExports: true,
    weekly: undefined,
    fable: undefined,
  }
  const files = new Map<string, string>()
  mock.clock(on, { now: Date.UTC(2026, 11, 2, 9, 30) })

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
  on('session.cwd', () => ({ value: CWD }))
  on('session.id', () => ({ value: SESSION_ID }))
  on('fs.exists', (_, e) => ({ value: dials.hasExports && e.path === `${CWD}/docs/conversations` }))
  on('fs.list', (_, e) => {
    if (e.path !== DRAFTS) return { value: [] }
    const names = [...files.keys()].filter(p => p.startsWith(`${DRAFTS}/`)).map(p => p.slice(DRAFTS.length + 1))
    return { value: names.map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0, isLink: false })) }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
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

  return { dials, texts, fetched, status, files }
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

test('a compaction saves a trace: user text, tools used, model text, and nothing else', async ($, on) => {
  const { files } = session(on)

  await $.session.compact({ trigger: 'auto', messages: CONVERSATION })

  const draft = files.get(draftPath(1))
  expect(draft).toBeDefined()
  expect(draft).toMatch(/^Conversation trace saved by fabrik before a auto compaction, .* UTC\. Session 0a1b2c3d-4e5f-6789-abcd-ef0123456789\.\n\n/)
  expect(draft?.split('\n\n').slice(1).join('\n\n')).toBe(
    [
      '❯ Can hooks see weekly usage?',
      '⏺ Let me check.',
      '  (used Bash ×2, Read)',
      '⏺ Yes. It returns rateLimits.\n  One window per kind.',
      '❯ Build it.\n',
    ].join('\n\n'),
  )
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

  expect(files.get(draftPath(1))?.split('\n\n').slice(1).join('\n\n')).toBe(
    ['❯ /compact', '  ⎿ Compacted (ctrl+o to see full summary)', '❯ /model fable', '⏺ Done.\n'].join('\n\n'),
  )
})
