export function reportViolation(
  actionName: string,
  violation: string,
  state: Record<string, any>,
  toolName: string,
  toolInput: Record<string, any>
): void {
  const stateLines = Object.entries(state)
    .map(([k, v]) => `  ${k} = ${JSON.stringify(v)}`)
    .join('\n')

  const detail = toolInput.file_path
    ? `${toolName} ${toolInput.file_path}`
    : toolInput.command
    ? `${toolName}: ${toolInput.command}`
    : toolName

  const output = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: [
        `INVARIANT VIOLATION: ${violation}`,
        `  Action blocked: ${detail}`,
        `  Current state:`,
        stateLines,
      ].join('\n'),
    },
  }

  process.stderr.write(JSON.stringify(output))
}
