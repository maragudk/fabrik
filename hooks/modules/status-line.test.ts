import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, On, TurnStepInput } from 'claude-code'

import { modelName, modelText } from './status-line'

const ROOT = '/Users/markus/proj'
const SESSION = { cwd: ROOT, surface: 'terminal', isInteractive: true } as const

// A fake session: tests set the model `/model` shows, the effort in settings,
// and whether this session runs as the lead with drafts waiting.
function session(on: On) {
  const dials: {
    model: string
    effortLevel: string | undefined
    modelSettings: Record<string, { effortLevel: string }>
    agentType: string | undefined
    drafts: string[]
  } = { model: 'claude-opus-5-5', effortLevel: undefined, modelSettings: {}, agentType: undefined, drafts: [] }

  on('session.model', () => ({ value: dials.model }))
  on('settings.read', () => ({
    value: {
      modelSettings: dials.modelSettings,
      ...(dials.effortLevel === undefined ? {} : { effortLevel: dials.effortLevel }),
    },
  }))
  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', agentType: dials.agentType } }))
  on('session.root', () => ({ value: ROOT }))
  on('session.usage', () => ({ value: { rateLimits: {} } }))
  on('fs.list', () => ({
    value: dials.drafts.map(name => ({ name, kind: 'file' as const, path: `${ROOT}/docs/conversations/drafts/${name}` })),
  }))
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))
  mock.clock(on, { now: Date.UTC(2026, 11, 16, 9, 30) })
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))

  // Every model request, answered without a model.
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  // The status line under the prompt as the user sees it: the last text set.
  const status: { text: string | undefined; sent: number } = { text: undefined, sent: 0 }
  on('ui.status', (_, e) => {
    status.text = e.text
    status.sent++
    return { value: undefined }
  })

  return { dials, status }
}

let steps = 0
async function step($: EngineInterface, input: Partial<TurnStepInput>) {
  const s = $.turn.step({ turnId: 'turn-1', index: steps++, model: 'claude-opus-5-5', messageCount: 1, ...input })
  for await (const _ of s);
  return s.result
}

test('model ids and names are shortened', () => {
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelName('claude-opus-5-5[1m]')).toBe('Opus 5.5 1m')
  expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(modelName('claude-fable-5-2')).toBe('Fable 5.2')
  expect(modelName('claude-sonnet-4-20250514')).toBe('Sonnet 4')
  expect(modelName('Opus 5.5 (1M context)')).toBe('Opus 5.5 1m')
  expect(modelName('some-gateway/model-x')).toBe('Some-gateway/model-x')
  expect(modelText('claude-opus-5-5', 'medium')).toBe('Opus 5.5 med')
  expect(modelText('claude-opus-5-5', 'xhigh')).toBe('Opus 5.5 xhigh')
  expect(modelText('claude-opus-5-5', 31999)).toBe('Opus 5.5 31999')
})

test('the session start shows the model and the effort in settings', async ($, on) => {
  const { dials, status } = session(on)
  dials.effortLevel = 'high'

  await $.session.start(SESSION)

  expect(status.text).toBe('Opus 5.5 high')
})

test("the model's own effort setting wins over the general one", async ($, on) => {
  const { dials, status } = session(on)
  dials.effortLevel = 'high'
  dials.modelSettings = { 'claude-opus-5-5': { effortLevel: 'medium' }, 'claude-fable-5-2': { effortLevel: 'max' } }

  await $.session.start(SESSION)

  expect(status.text).toBe('Opus 5.5 med')
})

test('a reload keeps the effort a request showed', async ($, on) => {
  const { status } = session(on)
  await $.session.start(SESSION)
  await step($, { effort: 'xhigh' })

  // A reload runs session start again.
  await $.session.start(SESSION)

  expect(status.text).toBe('Opus 5.5 xhigh')
})

test('the model shows alone until a request names the effort', async ($, on) => {
  const { status } = session(on)

  await $.session.start(SESSION)
  expect(status.text).toBe('Opus 5.5')

  await step($, { effort: 'xhigh' })
  expect(status.text).toBe('Opus 5.5 xhigh')
})

test('a /model or /effort change shows at the next request, and a subagent changes nothing', async ($, on) => {
  const { status } = session(on)
  await $.session.start(SESSION)

  await step($, { model: 'claude-fable-5-2', effort: 'low' })
  expect(status.text).toBe('Fable 5.2 low')

  await step($, { model: 'claude-haiku-4-5-20251001', agentId: 'agent-1' })
  expect(status.text).toBe('Fable 5.2 low')
})

test('an unchanged line is not sent again at every request', async ($, on) => {
  const { status } = session(on)
  await $.session.start(SESSION)
  await step($, { effort: 'high' })
  const sent = status.sent

  await step($, { effort: 'high' })
  await step($, { effort: 'high' })

  expect(status.sent).toBe(sent)
})

test('waiting drafts share the line with the model', async ($, on) => {
  const { dials, status } = session(on)
  dials.agentType = 'fabrik:lead'
  dials.drafts = ['2026-12-16-a.txt']
  await $.session.start(SESSION)
  await step($, { effort: 'high' })

  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 'turn-1', reason: 'answer' })
  expect(status.text).toBe('Opus 5.5 high · 1 conversation draft to commit in docs/conversations/drafts/')

  dials.drafts = []
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 'turn-2', reason: 'answer' })
  expect(status.text).toBe('Opus 5.5 high')
})
