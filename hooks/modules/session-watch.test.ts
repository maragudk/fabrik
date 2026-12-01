import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const CWD = '/Users/markus/proj'

// A fake session: tests set who it runs as, how full its context is, and
// whether the project keeps exported conversations.
function session(on: On) {
  const dials: {
    agentType: string | undefined
    pct: number | undefined
    hasExports: boolean
    weekly: number | undefined // the 7-day window's percent used; undefined: no reading
    fable: number | 'down' | 'signed-out' | undefined // Fable's weekly percent, per the usage endpoint
  } = {
    agentType: 'fabrik:lead',
    pct: 10,
    hasExports: false,
    weekly: undefined,
    fable: undefined,
  }

  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', agentType: dials.agentType } }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200_000, percent: dials.pct },
      rateLimits:
        dials.weekly === undefined
          ? []
          : [{ kind: 'seven_day', percentUsed: dials.weekly, resetsAt: '2026-12-04T20:00:00.000Z' }],
    },
  }))
  on('session.cwd', () => ({ value: CWD }))
  on('fs.exists', (_, e) => ({ value: dials.hasExports && e.path === `${CWD}/docs/conversations` }))
  on('turn.complete', () => ({ text: '' }))
  // The status line under the prompt as the user sees it: the last text set.
  const status: { text: string | undefined } = { text: undefined }
  on('ui.status', (_, e) => {
    status.text = e.text
    return { value: undefined }
  })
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

  const rows = mock.session(on)
  const texts = () =>
    rows.appended().map(row => row.message.content.map(b => ('text' in b ? b.text : '')).join(''))

  return { dials, texts, fetched, status }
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

test('a lead with room to spare hears nothing', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 34

  await $.turn.complete(turn())

  expect(texts()).toEqual([])
})

test('a lead past 35% is nudged to compact, once', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 36

  await $.turn.complete(turn())
  dials.pct = 48
  await $.turn.complete(turn())

  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/context window is 36% full/)
  expect(texts()[0]).toMatch(/compact the conversation with \/compact/)
  expect(texts()[0]).not.toMatch(/\/export/)
  expect(texts()[0]).not.toMatch(/only once/)
})

test('a project that keeps exports gets export first, then compact', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 40
  dials.hasExports = true

  await $.turn.complete(turn())

  expect(texts()[0]).toMatch(/export the conversation with \/export first .*docs\/conversations\/.*then compact it with \/compact/)
})

test('after a compaction, the next fill-up is nudged again', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 40
  await $.turn.complete(turn())

  // Compacted, though not by much: still above the clear level, so quiet.
  dials.pct = 25
  await $.turn.complete(turn())
  dials.pct = 37
  await $.turn.complete(turn())
  expect(texts().length).toBe(1)

  // A proper compaction, then a long stretch of work.
  dials.pct = 8
  await $.turn.complete(turn())
  dials.pct = 41
  await $.turn.complete(turn())
  expect(texts().length).toBe(2)
  expect(texts()[1]).toMatch(/41% full/)
})

test('only the lead is nudged', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 90

  dials.agentType = undefined
  await $.turn.complete(turn())
  dials.agentType = 'fabrik:builder'
  await $.turn.complete(turn())

  expect(texts()).toEqual([])
})

test("a subagent's turn doesn't count", async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 90

  await $.turn.complete(turn('agent-1'))

  expect(texts()).toEqual([])
})

test('no reading yet means no nudge', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = undefined

  await $.turn.complete(turn())

  expect(texts()).toEqual([])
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

test('the context nudge and the weekly report can arrive together', async ($, on) => {
  const { dials, texts } = session(on)
  dials.pct = 40
  dials.weekly = 15

  await $.turn.complete(turn())

  expect(texts().length).toBe(2)
  expect(texts().some(t => /Context nudge/.test(t))).toBe(true)
  expect(texts().some(t => /Weekly usage/.test(t))).toBe(true)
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

test('a status line shows the context figure from the nudge until it clears', async ($, on) => {
  const { dials, status } = session(on)

  dials.pct = 30
  await $.turn.complete(turn())
  expect(status.text).toBeUndefined()

  dials.pct = 36
  await $.turn.complete(turn())
  expect(status.text).toBe('Context 36% full')

  // It follows the figure while the nudge stands, even below 35%.
  dials.pct = 44
  await $.turn.complete(turn())
  expect(status.text).toBe('Context 44% full')
  dials.pct = 25
  await $.turn.complete(turn())
  expect(status.text).toBe('Context 25% full')

  // Compacted: gone.
  dials.pct = 9
  await $.turn.complete(turn())
  expect(status.text).toBeUndefined()
})

test('the status line is just the figure, even where the project keeps exports', async ($, on) => {
  const { dials, status } = session(on)
  dials.pct = 50
  dials.hasExports = true

  await $.turn.complete(turn())

  expect(status.text).toBe('Context 50% full')
})

test('no status line outside the lead', async ($, on) => {
  const { dials, status } = session(on)
  dials.agentType = 'fabrik:writer'
  dials.pct = 80

  await $.turn.complete(turn())

  expect(status.text).toBeUndefined()
})
