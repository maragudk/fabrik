// The one hooks module Claude Code loads for fabrik: each watcher registers
// its own hooks. A plugin holds one session.start hook without a matcher, so
// the watchers start from the one here.

import type { Register } from 'claude-code'

import { watchResources } from './resource-watch'
import { register as sessionWatch, registerCommands } from './session-watch'

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    await registerCommands($)
    const result = await next(e)
    watchResources($, e.cwd)
    return result
  })

  sessionWatch(on, options)
}
