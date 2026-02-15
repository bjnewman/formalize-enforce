import { QuintRuntime } from './quint-runtime'
import { StateManager } from './state-manager'
import { ActionMapper } from './action-mapper'
import { reportViolation } from './violation-reporter'
import { resolve, dirname } from 'path'
import { existsSync } from 'fs'

const PLUGIN_ROOT = process.env.CLAUDE_PLUGIN_ROOT || dirname(dirname(import.meta.path))

// Read hook input from stdin
const input = JSON.parse(await Bun.stdin.text())
const {
  session_id: sessionId,
  hook_event_name: hookEvent,
  tool_name: toolName,
  tool_input: toolInput,
  tool_result: toolResult,
} = input

// Find mapping config — check project .claude/ first, then plugin default
function findMappingPath(): string {
  const projectMapping = resolve(input.cwd || '.', '.claude', 'enforce-mapping.json')
  if (existsSync(projectMapping)) return projectMapping
  return resolve(PLUGIN_ROOT, 'specs', 'mapping.json')
}

// Reconstruct runtime and restore persisted state
function loadRuntime(saved: any): QuintRuntime {
  const runtime = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  runtime.init()
  if (saved.quintState) {
    runtime.restoreState(saved.quintState)
  }
  return runtime
}

try {
  switch (hookEvent) {
    case 'SessionStart': {
      const mapper = new ActionMapper(findMappingPath())
      const runtime = QuintRuntime.fromSpec(mapper.specPath, mapper.moduleName)
      runtime.init()

      StateManager.save(sessionId, {
        specPath: mapper.specPath,
        moduleName: mapper.moduleName,
        mappingPath: findMappingPath(),
        quintState: runtime.snapshotState(),
      })
      break
    }

    case 'PreToolUse': {
      const saved = StateManager.load(sessionId)
      if (!saved) break

      const mapper = new ActionMapper(saved.mappingPath)
      const resolved = mapper.resolve(hookEvent, toolName, toolInput || {})
      if (!resolved) break

      const runtime = loadRuntime(saved)
      const check = runtime.checkPrecondition(resolved.action, resolved.args)

      if (!check.allowed) {
        reportViolation(
          resolved.action,
          check.violation || `Precondition failed for '${resolved.action}'`,
          runtime.getStateForDisplay(),
          toolName,
          toolInput || {}
        )
        process.exit(2)
      }
      break
    }

    case 'PostToolUse': {
      const saved = StateManager.load(sessionId)
      if (!saved) break

      const mapper = new ActionMapper(saved.mappingPath)
      const resolved = mapper.resolve(hookEvent, toolName, toolInput || {}, toolResult)
      if (!resolved) break

      const runtime = loadRuntime(saved)
      runtime.applyAction(resolved.action, resolved.args)

      StateManager.save(sessionId, {
        ...saved,
        quintState: runtime.snapshotState(),
      })
      break
    }

    case 'SessionEnd': {
      StateManager.cleanup(sessionId)
      break
    }
  }
} catch (err: any) {
  // Don't block on internal errors — log and pass through
  process.stderr.write(`formalize-enforce: ${err.message}\n`)
}
