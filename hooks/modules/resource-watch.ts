// resource-watch: tells the model, once per crossing, when the machine runs
// low on disk or memory, or its CPU load is high. Claude Code only: a hooks
// module, which Codex and Antigravity have no equivalent of. Facts only: it
// says what it measured, not what to do about it. Urgent findings start a turn
// in an idle session; everything else waits for the next model call. It never
// interrupts a running turn.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ResourceWarned } from '../../types'

const INTERVAL_MS = 60_000

// Each limit warns at the first value and stays quiet until the reading is
// back past the second, so a value hovering at a limit doesn't repeat itself.
const MAIN_FREE_GB = { warn: 10, clear: 15 } // main disk: warn under, clear at or over
const VOLUME_PCT = { warn: 95, clear: 90 } // other volumes: warn at or over, clear under
const SWAP_MB = { warn: 10_000, clear: 9_000 }
const FSEVENTSD_GB = { warn: 10, clear: 9 }
const LOAD_PER_CORE = { warn: 4, clear: 3 } // 5-minute load average over core count

// Watched besides the main disk and the project's own volume while mounted.
// Once seen mounted on this machine, it being unmounted is a finding too.
const EXTRA_VOLUMES = ['/Volumes/990']
// The main disk: on macOS the Data volume (`/` is a read-only system snapshot
// sharing its free space), elsewhere `/`.
const MAIN_MOUNTS = ['/System/Volumes/Data', '/']

const warned = atom(
  { plugin: 'fabrik', key: 'resourceWarned' } as const,
  {} as ResourceWarned,
  { shape: 'flags' },
)

type Disk = { pct: number; freeGB: number; mount: string }
type Load = { one: number; five: number; cores: number }

// One measurement: `warn` and `clear` say where it stands against its limit.
type Finding = { id: string; warn: boolean; clear: boolean; note: string; isUrgent: boolean }

export const register: Register = on => {
  let isChecking = false

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const cwd = e.cwd

    const tick = async () => {
      if (isChecking) return
      isChecking = true
      try {
        await check($, cwd)
      } catch {
        // A failed check is skipped; the next tick tries again.
      } finally {
        isChecking = false
      }
    }

    void tick()
    $.clock.every(INTERVAL_MS, () => void tick())

    return result
  })
}

async function check($: EngineInterface, cwd: string) {
  const findings = (
    await Promise.all([diskFindings($, cwd), swapFinding($), fseventsdFinding($), loadFinding($)])
  ).flat()

  const before = await read($, warned)
  const after: ResourceWarned = {}
  const fresh: Finding[] = []

  // A finding missing from this round (an unmounted volume, a failed read)
  // drops its flag, so it is mentioned again once it comes back over.
  for (const f of findings) {
    if (before[f.id] === true) {
      if (!f.clear) after[f.id] = true
    } else if (f.warn) {
      after[f.id] = true
      fresh.push(f)
    }
  }

  if (JSON.stringify(after) !== JSON.stringify(before)) {
    await update($, warned, () => after)
  }
  if (fresh.length === 0) return

  const text =
    `Resource warning (informational, no reply needed):\n${fresh.map(f => `- ${f.note}`).join('\n')}\n` +
    `These are machine-wide readings, and many agent sessions usually run on this machine at once, so other sessions or processes may be the cause, not necessarily this session.`

  // An idle session would only see a note at its next model call, which may be
  // hours away, so an urgent one starts a turn. A busy session sees the note
  // at its next model call anyway.
  const isUrgent = fresh.some(f => f.isUrgent)
  const { state } = await $.session.info()
  if (isUrgent && state?.status !== 'busy') {
    await $.prompt.submit({ text })
  } else {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
  }
}

async function diskFindings($: EngineInterface, cwd: string): Promise<Finding[]> {
  const [main, project, ...extras] = await Promise.all([
    readMainDisk($),
    readDisk($, cwd),
    ...EXTRA_VOLUMES.map(path => readDisk($, path)),
  ])
  const findings: Finding[] = []
  const seen = new Set<string>(MAIN_MOUNTS)

  if (main) {
    findings.push({
      id: 'disk:main',
      warn: main.freeGB < MAIN_FREE_GB.warn,
      clear: main.freeGB >= MAIN_FREE_GB.clear,
      note: `The main disk has ${main.freeGB} GB free (${main.pct}% full). When it reaches zero, no command can start.`,
      isUrgent: true,
    })
  }

  const volume = (disk: Disk, holds: string): Finding => ({
    id: `disk:${disk.mount}`,
    warn: disk.pct >= VOLUME_PCT.warn,
    clear: disk.pct < VOLUME_PCT.clear,
    note: `Disk is ${disk.pct}% full on ${disk.mount} (${disk.freeGB} GB free)${holds}.`,
    isUrgent: false,
  })

  if (project && !seen.has(project.mount)) {
    seen.add(project.mount)
    findings.push(volume(project, `, the volume holding ${cwd}`))
  }

  for (const [i, path] of EXTRA_VOLUMES.entries()) {
    // An unmounted volume's leftover mount-point folder reports the volume it
    // sits on, so only an exact mount point counts as mounted.
    const disk = extras[i]
    const isMounted = disk?.mount === path
    const seenKey = `seen-mounted:${path}`
    if (disk && isMounted) {
      await $.store.set(seenKey, true)
      if (!seen.has(path)) {
        seen.add(path)
        findings.push(volume(disk, ''))
      }
    } else if ((await $.store.get(seenKey)) === true) {
      findings.push({
        id: `unmounted:${path}`,
        warn: true,
        clear: false,
        note: `${path} is not mounted, so work that normally goes there may land on the main disk.`,
        isUrgent: false,
      })
    }
  }

  return findings
}

async function readMainDisk($: EngineInterface): Promise<Disk | undefined> {
  for (const path of MAIN_MOUNTS) {
    const disk = await readDisk($, path)
    if (disk?.mount === path) return disk
  }
  return undefined
}

// The filesystem holding `path`.
async function readDisk($: EngineInterface, path: string): Promise<Disk | undefined> {
  const { exitCode, stdout } = await $.process.run(['df', '-kP', path])
  if (exitCode !== 0) return undefined
  return parseDf(stdout)
}

function parseDf(stdout: string): Disk | undefined {
  const line = stdout.trim().split('\n').at(-1)
  const cols = line?.trim().split(/\s+/)
  if (!cols || cols.length < 6) return undefined
  const used = Number(cols[2])
  const avail = Number(cols[3])
  if (!Number.isFinite(used) || !Number.isFinite(avail) || used + avail === 0) return undefined
  return {
    pct: Math.round((used / (used + avail)) * 100),
    freeGB: Math.round(avail / 1024 / 1024),
    mount: cols.slice(5).join(' '),
  }
}

// macOS: `sysctl -n vm.swapusage` prints "total = 2048.00M  used = 771.12M  free = ...".
// Elsewhere the command fails and there's no finding.
async function swapFinding($: EngineInterface): Promise<Finding[]> {
  const { exitCode, stdout } = await $.process.run(['sysctl', '-n', 'vm.swapusage'])
  const match = exitCode === 0 ? /used = ([\d.]+)M/.exec(stdout) : null
  if (!match) return []
  const mb = Math.round(Number(match[1]))
  return [
    {
      id: 'swap',
      warn: mb > SWAP_MB.warn,
      clear: mb < SWAP_MB.clear,
      note: `Swap in use is ${mb} MB. Swap lives on the main disk, so it grows into the main disk's free space.`,
      isUrgent: true,
    },
  ]
}

// macOS: fseventsd's resident memory. It can grow without bound under heavy
// file churn. Elsewhere there's no such process and no finding.
async function fseventsdFinding($: EngineInterface): Promise<Finding[]> {
  const { exitCode, stdout } = await $.process.run(['ps', '-axo', 'rss=,comm='])
  if (exitCode !== 0) return []
  const line = stdout.split('\n').find(l => /\/fseventsd\s*$|^\s*\d+\s+fseventsd\s*$/.test(l))
  const kb = Number(line?.trim().split(/\s+/)[0])
  if (!line || !Number.isFinite(kb)) return []
  const gb = Math.round((kb / 1024 / 1024) * 10) / 10
  return [
    {
      id: 'fseventsd',
      warn: gb >= FSEVENTSD_GB.warn,
      clear: gb < FSEVENTSD_GB.clear,
      note: `fseventsd is using ${gb} GB of memory. It is a known macOS bug for it to grow without bound under heavy file churn.`,
      isUrgent: true,
    },
  ]
}

async function loadFinding($: EngineInterface): Promise<Finding[]> {
  const load = await readLoad($)
  if (!load) return []
  const perCore = load.five / load.cores
  return [
    {
      id: 'load',
      warn: perCore >= LOAD_PER_CORE.warn,
      clear: perCore < LOAD_PER_CORE.clear,
      note:
        `The 5-minute load average is ${load.five} on ${load.cores} cores (1-minute: ${load.one}). ` +
        `That's often expected during tests, fuzzing, or builds; it mainly means commands may take longer than usual.`,
      isUrgent: false,
    },
  ]
}

async function readLoad($: EngineInterface): Promise<Load | undefined> {
  // macOS: `sysctl -n hw.ncpu vm.loadavg` prints "10\n{ 1.78 6.18 30.11 }".
  const mac = await $.process.run(['sysctl', '-n', 'hw.ncpu', 'vm.loadavg'])
  if (mac.exitCode === 0) {
    const [ncpu, loadavg] = mac.stdout.trim().split('\n')
    if (!ncpu || !loadavg) return undefined
    return toLoad(Number(ncpu.trim()), loadavg.replace(/[{}]/g, '').trim().split(/\s+/))
  }

  // Linux: /proc/loadavg and nproc.
  const [avg, nproc] = await Promise.all([
    $.process.run(['cat', '/proc/loadavg']),
    $.process.run(['nproc']),
  ])
  if (avg.exitCode !== 0 || nproc.exitCode !== 0) return undefined
  return toLoad(Number(nproc.stdout.trim()), avg.stdout.trim().split(/\s+/))
}

function toLoad(cores: number, avgs: string[]): Load | undefined {
  const one = Number(avgs[0])
  const five = Number(avgs[1])
  if (!(cores > 0) || !Number.isFinite(one) || !Number.isFinite(five)) return undefined
  return { one, five, cores }
}
