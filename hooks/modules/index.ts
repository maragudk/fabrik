// The one hooks module Claude Code loads for fabrik: each watcher registers
// its own hooks.

import type { Register } from 'claude-code'

import { register as resourceWatch } from './resource-watch'
import { register as sessionWatch } from './session-watch'

export const register: Register = (on, options) => {
  resourceWatch(on, options)
  sessionWatch(on, options)
}
