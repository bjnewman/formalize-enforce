import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'

interface DirectMapping {
  action: string
  args: Record<string, string>
}

interface PatternMapping {
  match: string
  action: string
  args?: Record<string, string>
}

interface ToolMapping {
  action?: string
  args?: Record<string, string>
  patterns?: PatternMapping[]
}

interface MappingConfig {
  spec: string
  module: string
  mappings: {
    PreToolUse?: Record<string, ToolMapping>
    PostToolUse?: Record<string, ToolMapping>
  }
}

export interface ResolvedAction {
  action: string
  args: Record<string, any>
}

export class ActionMapper {
  private config: MappingConfig
  specPath: string
  moduleName: string

  constructor(mappingPath: string) {
    this.config = JSON.parse(readFileSync(mappingPath, 'utf-8'))
    this.specPath = resolve(dirname(mappingPath), this.config.spec)
    this.moduleName = this.config.module
  }

  resolve(
    hookEvent: string,
    toolName: string,
    toolInput: Record<string, any>,
    toolResult?: any
  ): ResolvedAction | null {
    const eventMappings = this.config.mappings[hookEvent as keyof typeof this.config.mappings]
    if (!eventMappings) return null

    const toolMapping = eventMappings[toolName]
    if (!toolMapping) return null

    // Direct mapping (non-Bash tools)
    if (toolMapping.action) {
      return {
        action: toolMapping.action,
        args: this.resolveArgs(toolMapping.args || {}, toolInput, toolResult),
      }
    }

    // Pattern-based mapping (Bash tool)
    if (toolMapping.patterns) {
      const command = toolInput.command || ''
      for (const pattern of toolMapping.patterns) {
        if (new RegExp(pattern.match).test(command)) {
          return {
            action: pattern.action,
            args: this.resolveArgs(pattern.args || {}, toolInput, toolResult),
          }
        }
      }
    }

    return null
  }

  private resolveArgs(
    argDefs: Record<string, string>,
    toolInput: Record<string, any>,
    toolResult?: any
  ): Record<string, any> {
    const resolved: Record<string, any> = {}

    for (const [name, expr] of Object.entries(argDefs)) {
      if (expr === 'true' || expr === 'false') {
        resolved[name] = expr === 'true'
      } else if (expr === 'exit_code_zero') {
        // Special case for test results — check if tool exited successfully
        resolved[name] = toolResult !== undefined && !String(toolResult).startsWith('Exit code')
      } else if (expr.startsWith('tool_input.')) {
        const field = expr.slice('tool_input.'.length)
        resolved[name] = toolInput[field]
      } else {
        resolved[name] = expr
      }
    }

    return resolved
  }
}
