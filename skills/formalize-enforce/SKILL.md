# Formalize Enforce

Write Quint specs that enforce agent behavior invariants at runtime. This plugin mechanically checks preconditions before tool calls and blocks violations — no prompt compliance required.

## How It Works

1. You write a Quint spec defining state variables, actions with preconditions, and invariants
2. A mapping file routes Claude Code hook events (tool calls) to Quint actions
3. On every tool call, the Quint evaluator checks whether the action's precondition holds
4. If the precondition fails, the tool call is blocked (exit code 2)
5. If it passes, the action is applied and state is persisted for the next check

## Writing a Spec

Quint is a TLA-based specification language written in TypeScript. Specs define state machines with variables, actions, and invariants.

### State Variables

```quint
module my_rules {
  var files_read: Set[str]
  var approved: bool
}
```

### Actions

Actions have preconditions (guards) and state transitions (primed variables):

```quint
// Always allowed — just updates state
action read_file(path: str): bool = all {
  files_read' = files_read.union(Set(path)),
  approved' = approved,
}

// Precondition: file must have been read first
action edit_file(path: str): bool = all {
  files_read.contains(path),      // guard — must be true
  files_read' = files_read,
  approved' = approved,
}
```

When the guard evaluates to `false`, the action's precondition fails and the tool call is blocked.

### Init

Every spec needs an `init` action that sets the initial state:

```quint
action init = all {
  files_read' = Set(),
  approved' = false,
}
```

### Invariants

Invariants are checked at design time with `quint run`:

```quint
val read_before_edit = files_edited.forall(f => f.in(files_read))
```

Run `quint run my_rules.qnt --invariant=read_before_edit` to verify your spec before deploying.

## Writing a Mapping

The mapping file (`mapping.json`) routes hook events to Quint actions:

```json
{
  "spec": "./my_rules.qnt",
  "module": "my_rules",
  "mappings": {
    "PreToolUse": {
      "Edit": {
        "action": "edit_file",
        "args": { "path": "tool_input.file_path" }
      }
    },
    "PostToolUse": {
      "Read": {
        "action": "read_file",
        "args": { "path": "tool_input.file_path" }
      }
    }
  }
}
```

### Arg Resolution

- `tool_input.<field>` — extracts a field from the tool's input JSON
- `"true"` / `"false"` — boolean literals
- `exit_code_zero` — true if the tool exited successfully (for PostToolUse)

### Bash Pattern Matching

For the Bash tool, use regex patterns to match specific commands:

```json
{
  "Bash": {
    "patterns": [
      { "match": "^git\\s+commit", "action": "commit" },
      { "match": "^bun\\s", "action": "pkg_command", "args": { "is_bun": "true" } }
    ]
  }
}
```

## Project Setup

1. Place your spec and mapping in `.claude/`:
   - `.claude/my_rules.qnt`
   - `.claude/enforce-mapping.json`

2. The plugin checks for `.claude/enforce-mapping.json` first, then falls back to the default spec.

## Default Spec

The built-in spec (`specs/agent_rules.qnt`) enforces:

- **Read before edit**: `G(edit(f) -> f in files_read)`
- **Green before commit**: `G(commit -> tests_pass /\ ~tests_stale)`
- **Bun only**: `G(pkg_cmd -> is_bun)`
