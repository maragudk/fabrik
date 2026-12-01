// Values fabrik's hooks modules keep in `$.state` for the session.

// `resource-watch`: whether the model was already told about high load, and
// about each volume (keyed by mount point) being nearly full.
export type ResourceWarned = { load: boolean; disks: Record<string, boolean> }

declare module 'claude-code' {
  interface PluginState {
    fabrik: { resourceWarned: Shaped<ResourceWarned> }
  }
}
