import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const CWD = '/Users/markus/proj'

// A tiny fake machine: tests turn the dials, the mod reads df and sysctl.
// `ext` is /Volumes/990: a percentage while mounted, null while not.
function machine(on: On) {
  const dials: { diskPct: number; ext: number | null; load5: number; cores: number } = {
    diskPct: 50,
    ext: null,
    load5: 1,
    cores: 10,
  }

  const run = (exitCode: number, stdout: string) => ({
    value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  const df = (dev: string, pct: number, mount: string) => {
    const total = 1_000_000_000
    const used = (total * pct) / 100
    return run(
      0,
      `Filesystem 1024-blocks Used Available Capacity Mounted on\n` +
        `${dev} ${total} ${used} ${total - used} ${pct}% ${mount}\n`,
    )
  }

  on('process.run', (_, e) => {
    if (e.argv[0] === 'df' && e.argv[2] === '/Volumes/990') {
      // Unmounted: the leftover folder reports the volume it sits on.
      return dials.ext === null
        ? df('/dev/disk2s5', dials.diskPct, '/System/Volumes/Data')
        : df('/dev/disk7s1', dials.ext, '/Volumes/990')
    }
    if (e.argv[0] === 'df') return df('/dev/disk2s5', dials.diskPct, '/System/Volumes/Data')
    if (e.argv[0] === 'sysctl') return run(0, `${dials.cores}\n{ 0.50 ${dials.load5.toFixed(2)} 1.00 }\n`)
    return run(1, '')
  })

  return dials
}

function start(on: On) {
  const clock = mock.clock(on)
  const session = mock.session(on)
  const dials = machine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const texts = () =>
    session.appended().map(row => row.message.content.map(b => ('text' in b ? b.text : '')).join(''))
  return { clock, dials, texts }
}

const SESSION = { cwd: CWD, surface: 'terminal', isInteractive: true } as const

test('a healthy machine is not worth mentioning', async ($, on) => {
  const { clock, dials, texts } = start(on)
  dials.ext = 19

  await $.session.start(SESSION)
  await clock.advance(10 * 60_000)

  expect(texts()).toEqual([])
})

test('a full disk is mentioned once, and again only after it recovers and refills', async ($, on) => {
  const { clock, dials, texts } = start(on)

  dials.diskPct = 93
  await $.session.start(SESSION)
  await clock.advance(5 * 60_000)

  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/Disk is 93% full on \/System\/Volumes\/Data .*the volume holding \/Users\/markus\/proj/)
  expect(texts()[0]).toMatch(/many agent sessions usually run on this machine/)

  // Hovering between clear and warn levels stays quiet.
  dials.diskPct = 87
  await clock.advance(60_000)
  dials.diskPct = 91
  await clock.advance(60_000)
  expect(texts().length).toBe(1)

  // Cleaned up, then filled again (someone downloaded every model on Hugging Face).
  dials.diskPct = 70
  await clock.advance(60_000)
  dials.diskPct = 95
  await clock.advance(60_000)
  expect(texts().length).toBe(2)
  expect(texts()[1]).toMatch(/Disk is 95% full/)
})

test('a mounted /Volumes/990 is watched on its own', async ($, on) => {
  const { clock, dials, texts } = start(on)
  dials.ext = 96

  await $.session.start(SESSION)
  await clock.advance(3 * 60_000)

  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/Disk is 96% full on \/Volumes\/990 \(/)
  expect(texts()[0]).not.toMatch(/System\/Volumes\/Data/)
  expect(texts()[0]).not.toMatch(/the volume holding/)

  // The project volume filling up is its own warning.
  dials.diskPct = 92
  await clock.advance(60_000)
  expect(texts().length).toBe(2)
  expect(texts()[1]).toMatch(/Disk is 92% full on \/System\/Volumes\/Data/)
})

test('an unmounted /Volumes/990 is not mistaken for the volume under it', async ($, on) => {
  const { clock, dials, texts } = start(on)
  dials.diskPct = 93
  dials.ext = null

  await $.session.start(SESSION)
  await clock.advance(3 * 60_000)

  // One warning, for the project volume, not a second one for the leftover folder.
  expect(texts().length).toBe(1)
  expect(texts()[0]).not.toMatch(/Volumes\/990/)
})

test('a full /Volumes/990 that is unmounted and remounted is mentioned again', async ($, on) => {
  const { clock, dials, texts } = start(on)
  dials.ext = 95

  await $.session.start(SESSION)
  await clock.advance(60_000)
  dials.ext = null
  await clock.advance(60_000)
  dials.ext = 95
  await clock.advance(60_000)

  expect(texts().length).toBe(2)
})

test('high load per core is mentioned once', async ($, on) => {
  const { clock, dials, texts } = start(on)

  await $.session.start(SESSION)
  dials.load5 = 14.5
  await clock.advance(3 * 60_000)

  expect(texts().length).toBe(1)
  expect(texts()[0]).toMatch(/5-minute load average 14.5 on 10 cores/)
})

test('a warning from before a reload is not repeated', async ($, on) => {
  const { clock, dials, texts } = start(on)
  on('state.get', () => ({
    value: {
      value: { shape: 'per-volume', value: { load: false, disks: { '/System/Volumes/Data': true } } },
      version: 1,
    },
  }))

  dials.diskPct = 93
  await $.session.start(SESSION)
  await clock.advance(2 * 60_000)

  expect(texts()).toEqual([])
})
