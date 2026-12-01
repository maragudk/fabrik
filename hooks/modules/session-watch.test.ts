import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const CWD = '/Users/markus/proj'

// A fake session: tests set who it runs as, how full its context is, and
// whether the project keeps exported conversations.
function session(on: On) {
  const dials: { agentType: string | undefined; pct: number | undefined; hasExports: boolean } = {
    agentType: 'fabrik:lead',
    pct: 10,
    hasExports: false,
  }

  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', agentType: dials.agentType } }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000, percent: dials.pct }, rateLimits: [] },
  }))
  on('session.cwd', () => ({ value: CWD }))
  on('fs.exists', (_, e) => ({ value: dials.hasExports && e.path === `${CWD}/docs/conversations` }))
  on('turn.complete', () => ({ text: '' }))

  const rows = mock.session(on)
  const texts = () =>
    rows.appended().map(row => row.message.content.map(b => ('text' in b ? b.text : '')).join(''))

  return { dials, texts }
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
