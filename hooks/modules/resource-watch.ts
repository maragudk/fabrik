// resource-watch: tells the model, once per crossing, when a disk it works on
// is nearly full or the machine's CPU load is high. Claude Code only: a hooks
// module, which Codex and Antigravity have no equivalent of. Informational, so
// it adds a reminder for the next model call and never interrupts a turn.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ResourceWarned } from '../../types'

// Warn at or above these; stay quiet until the value drops below the clear
// level, so a value hovering at the threshold doesn't repeat the warning.
const DISK_WARN_PCT = 90
const DISK_CLEAR_PCT = 85
const LOAD_WARN_PER_CORE = 1
const LOAD_CLEAR_PER_CORE = 0.8
const INTERVAL_MS = 60_000

// Watched besides the project's own volume, but only while it is mounted.
const EXTRA_VOLUMES = ['/Volumes/990']

const warned = atom(
  { plugin: 'fabrik', key: 'resourceWarned' } as const,
  { load: false, disks: {} } as ResourceWarned,
  { shape: 'per-volume' },
)

type Disk = { pct: number; freeGB: number; mount: string; isProject?: boolean }
type Load = { one: number; five: number; cores: number }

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
  const [disks, load] = await Promise.all([readDisks($, cwd), readLoad($)])
  const before = await read($, warned)
  const after: ResourceWarned = { load: before.load, disks: {} }
  const notes: string[] = []

  // A volume missing from this reading (unmounted) drops its flag, so a
  // remount that is still full is mentioned again.
  for (const disk of disks) {
    const wasWarned = before.disks[disk.mount] === true
    if (!wasWarned && disk.pct >= DISK_WARN_PCT) {
      after.disks[disk.mount] = true
      const holds = disk.isProject ? `, the volume holding ${cwd}` : ''
      notes.push(
        `Disk is ${disk.pct}% full on ${disk.mount} (${disk.freeGB} GB free)${holds}. ` +
          `Factor that in before writing large files, running big builds, or downloading.`,
      )
    } else if (wasWarned && disk.pct >= DISK_CLEAR_PCT) {
      after.disks[disk.mount] = true
    }
  }

  if (load) {
    const perCore = load.five / load.cores
    if (!before.load && perCore > LOAD_WARN_PER_CORE) {
      after.load = true
      notes.push(
        `CPU load is high: 5-minute load average ${load.five} on ${load.cores} cores (1-minute: ${load.one}). ` +
          `Commands and builds may run slower than usual, so allow extra time before treating them as stuck.`,
      )
    } else if (before.load && perCore < LOAD_CLEAR_PER_CORE) {
      after.load = false
    }
  }

  if (JSON.stringify(after) !== JSON.stringify(before)) {
    await update($, warned, () => after)
  }

  if (notes.length > 0) {
    const text =
      `Resource warning (informational, no reply needed):\n${notes.map(n => `- ${n}`).join('\n')}\n` +
      `These are machine-wide readings, and many agent sessions usually run on this machine at once, so other sessions or processes may be the cause, not necessarily this session.`
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
  }
}

async function readDisks($: EngineInterface, cwd: string): Promise<Disk[]> {
  const [project, ...extras] = await Promise.all([
    readDisk($, cwd),
    ...EXTRA_VOLUMES.map(path => readDisk($, path)),
  ])
  const disks: Disk[] = project ? [{ ...project, isProject: true }] : []
  extras.forEach((disk, i) => {
    // An unmounted volume's empty mount-point folder reports its parent
    // volume instead, so only an exact mount point counts.
    if (disk && disk.mount === EXTRA_VOLUMES[i] && !disks.some(d => d.mount === disk.mount)) {
      disks.push(disk)
    }
  })
  return disks
}

// The filesystem holding `path`. For the project, that makes macOS report
// the Data volume rather than the sealed system snapshot at /.
async function readDisk($: EngineInterface, path: string): Promise<Disk | undefined> {
  const { exitCode, stdout } = await $.process.run(['df', '-kP', path])
  if (exitCode !== 0) return undefined
  return parseDf(stdout)
}

export function parseDf(stdout: string): Disk | undefined {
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

async function readLoad($: EngineInterface): Promise<Load | undefined> {
  // macOS: `sysctl -n hw.ncpu vm.loadavg` prints "10\n{ 1.78 6.18 30.11 }".
  const mac = await $.process.run(['sysctl', '-n', 'hw.ncpu', 'vm.loadavg'])
  if (mac.exitCode === 0) return parseSysctl(mac.stdout)

  // Linux: /proc/loadavg and nproc.
  const [avg, nproc] = await Promise.all([
    $.process.run(['cat', '/proc/loadavg']),
    $.process.run(['nproc']),
  ])
  if (avg.exitCode !== 0 || nproc.exitCode !== 0) return undefined
  return toLoad(Number(nproc.stdout.trim()), avg.stdout.trim().split(/\s+/))
}

export function parseSysctl(stdout: string): Load | undefined {
  const [ncpu, loadavg] = stdout.trim().split('\n')
  if (!ncpu || !loadavg) return undefined
  return toLoad(Number(ncpu.trim()), loadavg.replace(/[{}]/g, '').trim().split(/\s+/))
}

function toLoad(cores: number, avgs: string[]): Load | undefined {
  const one = Number(avgs[0])
  const five = Number(avgs[1])
  if (!(cores > 0) || !Number.isFinite(one) || !Number.isFinite(five)) return undefined
  return { one, five, cores }
}
