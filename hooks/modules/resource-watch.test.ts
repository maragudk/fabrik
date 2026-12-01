import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const CWD = '/Users/markus/proj'
const DATA = '/System/Volumes/Data'
const MINUTE = 60_000

// A fake Mac Mini: tests turn the dials, the mod reads df, sysctl and ps.
type Dials = {
  mainFreeGB: number
  projectOn990: boolean
  ext: number | null // /Volumes/990 percent full while mounted, null while not
  swapMB: number
  fseventsdGB: number
  load5: number
  cores: number
  status: 'busy' | 'waiting' | 'idle'
}

function machine(on: On) {
  const dials: Dials = {
    mainFreeGB: 100,
    projectOn990: false,
    ext: 19,
    swapMB: 800,
    fseventsdGB: 0.1,
    load5: 6,
    cores: 10,
    status: 'busy',
  }

  const run = (exitCode: number, stdout: string) => ({
    value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  const df = (dev: string, totalGB: number, freeGB: number, mount: string) => {
    const total = totalGB * 1024 * 1024
    const avail = freeGB * 1024 * 1024
    return run(
      0,
      `Filesystem 1024-blocks Used Available Capacity Mounted on\n` +
        `${dev} ${total} ${total - avail} ${avail} 0% ${mount}\n`,
    )
  }
  const main = () => df('/dev/disk2s5', 228, dials.mainFreeGB, DATA)
  const ext = () => df('/dev/disk7s1', 2000, (2000 * (100 - (dials.ext ?? 0))) / 100, '/Volumes/990')

  on('process.run', (_, e) => {
    const [cmd, ...args] = e.argv
    if (cmd === 'df') {
      const path = args[1]
      if (path === DATA) return main()
      if (path === '/Volumes/990') return dials.ext === null ? main() : ext()
      if (path === CWD) return dials.projectOn990 && dials.ext !== null ? ext() : main()
      return run(1, '')
    }
    if (cmd === 'sysctl' && args.includes('vm.swapusage')) {
      return run(0, `total = 16384.00M  used = ${dials.swapMB.toFixed(2)}M  free = 1.00M  (encrypted)\n`)
    }
    if (cmd === 'sysctl') return run(0, `${dials.cores}\n{ 2.00 ${dials.load5.toFixed(2)} 3.00 }\n`)
    if (cmd === 'ps') {
      const kb = Math.round(dials.fseventsdGB * 1024 * 1024)
      return run(
        0,
        `  1234 /sbin/launchd\n` +
          `${kb} /System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/FSEvents.framework/Versions/A/Support/fseventsd\n`,
      )
    }
    return run(1, '')
  })

  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', state: { status: dials.status } } }))

  const submitted: string[] = []
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })

  return { dials, submitted }
}

function start(on: On, store: Record<string, unknown> = { 'seen-mounted:/Volumes/990': true }) {
  const clock = mock.clock(on)
  const session = mock.session(on)
  mock.store(on, store)
  const { dials, submitted } = machine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const appended = () =>
    session.appended().map(row => row.message.content.map(b => ('text' in b ? b.text : '')).join(''))
  return { clock, dials, appended, submitted }
}

const SESSION = { cwd: CWD, surface: 'terminal', isInteractive: true } as const

test('a healthy, busy afternoon is not worth mentioning', async ($, on) => {
  const { clock, appended, submitted } = start(on)

  await $.session.start(SESSION)
  await clock.advance(10 * MINUTE)

  expect(appended()).toEqual([])
  expect(submitted).toEqual([])
})

test('the main disk under 10 GB free is mentioned once, and again after it recovers and refills', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.mainFreeGB = 8

  await $.session.start(SESSION)
  await clock.advance(5 * MINUTE)
  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/The main disk has 8 GB free/)
  expect(appended()[0]).toMatch(/many agent sessions usually run on this machine/)

  // 12 GB is above the warning line but below the clear line: quiet.
  dials.mainFreeGB = 12
  await clock.advance(MINUTE)
  dials.mainFreeGB = 7
  await clock.advance(MINUTE)
  expect(appended().length).toBe(1)

  // Mutation testing's scratch directories cleaned up, then made again.
  dials.mainFreeGB = 60
  await clock.advance(MINUTE)
  dials.mainFreeGB = 3
  await clock.advance(MINUTE)
  expect(appended().length).toBe(2)
  expect(appended()[1]).toMatch(/3 GB free/)
})

test('the main disk is watched even when the project lives on /Volumes/990', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.projectOn990 = true
  dials.mainFreeGB = 9

  await $.session.start(SESSION)
  await clock.settle()

  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/The main disk has 9 GB free/)
})

test('a full /Volumes/990 is its own warning at 95%, mentioned once', async ($, on) => {
  const { clock, dials, appended, submitted } = start(on)
  dials.ext = 94
  await $.session.start(SESSION)
  await clock.advance(MINUTE)
  expect(appended()).toEqual([])

  dials.ext = 95

  await $.session.start(SESSION)
  await clock.advance(3 * MINUTE)

  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/Disk is 95% full on \/Volumes\/990 \(/)
  expect(appended()[0]).not.toMatch(/main disk/)
  expect(submitted).toEqual([])
})

test('an unmounted /Volumes/990 is mentioned once, where it has been seen before', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.ext = null

  await $.session.start(SESSION)
  await clock.advance(3 * MINUTE)

  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/\/Volumes\/990 is not mounted/)

  // Mounted again, then gone again: a fresh warning.
  dials.ext = 19
  await clock.advance(MINUTE)
  dials.ext = null
  await clock.advance(MINUTE)
  expect(appended().length).toBe(2)
})

test("a machine that has never had /Volumes/990 (the Pi) doesn't miss it", async ($, on) => {
  const { clock, dials, appended } = start(on, {})
  dials.ext = null

  await $.session.start(SESSION)
  await clock.advance(3 * MINUTE)

  expect(appended()).toEqual([])
})

test('swap over 10,000 MB is mentioned', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.swapMB = 10_000

  await $.session.start(SESSION)
  await clock.advance(MINUTE)
  expect(appended()).toEqual([])

  dials.swapMB = 10_500
  await clock.advance(MINUTE)
  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/Swap in use is 10500 MB/)
})

test('fseventsd at 10 GB or more is mentioned', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.fseventsdGB = 51

  await $.session.start(SESSION)
  await clock.advance(2 * MINUTE)

  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/fseventsd is using 51 GB of memory/)
})

test('load at 4× the cores is mentioned, and at 3.9× it is not', async ($, on) => {
  const { clock, dials, appended } = start(on)
  dials.load5 = 39

  await $.session.start(SESSION)
  await clock.advance(2 * MINUTE)
  expect(appended()).toEqual([])

  // Sixty abandoned `while :; do :; done` loops later.
  dials.load5 = 62
  await clock.advance(MINUTE)
  expect(appended().length).toBe(1)
  expect(appended()[0]).toMatch(/5-minute load average is 62 on 10 cores/)
  expect(appended()[0]).toMatch(/often expected during tests, fuzzing, or builds/)
})

for (const [what, turn] of [
  ['the main disk', (d: Dials) => (d.mainFreeGB = 5)],
  ['swap', (d: Dials) => (d.swapMB = 11_000)],
  ['fseventsd', (d: Dials) => (d.fseventsdGB = 12)],
] as const) {
  test(`${what} starts a turn in an idle session`, async ($, on) => {
    const { clock, dials, appended, submitted } = start(on)
    dials.status = 'idle'
    turn(dials)

    await $.session.start(SESSION)
    await clock.settle()

    expect(submitted.length).toBe(1)
    expect(appended()).toEqual([])
  })
}

test('an urgent finding in a busy session waits for the next model call', async ($, on) => {
  const { clock, dials, appended, submitted } = start(on)
  dials.status = 'busy'
  dials.mainFreeGB = 5

  await $.session.start(SESSION)
  await clock.settle()

  expect(submitted).toEqual([])
  expect(appended().length).toBe(1)
})

test('a non-urgent finding never starts a turn, even when idle', async ($, on) => {
  const { clock, dials, appended, submitted } = start(on)
  dials.status = 'idle'
  dials.load5 = 50
  dials.ext = 97

  await $.session.start(SESSION)
  await clock.settle()

  expect(submitted).toEqual([])
  expect(appended().length).toBe(1)
})

test('a warning from before a reload is not repeated', async ($, on) => {
  const { clock, dials, appended } = start(on)
  on('state.get', () => ({
    value: { value: { shape: 'flags', value: { 'disk:main': true } }, version: 1 },
  }))
  dials.mainFreeGB = 5

  await $.session.start(SESSION)
  await clock.advance(2 * MINUTE)

  expect(appended()).toEqual([])
})
