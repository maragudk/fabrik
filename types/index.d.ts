// Values fabrik's hooks modules keep in `$.state` for the session.

// `resource-watch`: which findings the model was already told about, keyed by
// finding (`load`, `swap`, `fseventsd`, `disk:main`, `disk:<mount point>`,
// `unmounted:<mount point>`).
export type ResourceWarned = Record<string, boolean>

declare module 'claude-code' {
  interface PluginState {
    fabrik: {
      resourceWarned: Shaped<ResourceWarned>
      // `session-watch`: whether a `fabrik:lead` session was already nudged to
      // export and compact.
      leadContextNudged: boolean
    }
  }
}
