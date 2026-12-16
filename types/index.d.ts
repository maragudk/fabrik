// Values fabrik's hooks modules keep in `$.state` for the session.

// `resource-watch`: which findings the model was already told about, keyed by
// finding (`load`, `swap`, `fseventsd`, `disk:main`, `disk:<mount point>`,
// `unmounted:<mount point>`).
export type ResourceWarned = Record<string, boolean>

// `status-line`: the parts of fabrik's status line under the prompt, by part
// (`model`, `drafts`).
export type StatusParts = Partial<Record<string, string>>

declare module 'claude-code' {
  interface PluginState {
    fabrik: {
      resourceWarned: Shaped<ResourceWarned>
      // `session-watch`: the multiple of 5 the lead last heard weekly usage at;
      // -1 before the first report.
      leadWeeklyStep: number
      // `session-watch`: how many conversation drafts this session has saved.
      leadDraftCount: number
      statusParts: StatusParts
    }
  }
}
