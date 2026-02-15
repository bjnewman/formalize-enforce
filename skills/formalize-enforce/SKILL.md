# Formalize Enforce

Write Quint specs that enforce agent behavior invariants at runtime. This plugin mechanically checks preconditions before tool calls and blocks violations — no prompt compliance required.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Init: SessionStart
    Init --> Ready: spec parsed ∧ state persisted
    Ready --> Check: PreToolUse (mapped tool)
    Ready --> Ready: PreToolUse (unmapped tool)
    Check --> Ready: precondition holds
    Check --> Blocked: precondition fails
    Blocked --> Ready: exit 2
    Ready --> Apply: PostToolUse (mapped tool)
    Apply --> Ready: state persisted
    Ready --> [*]: SessionEnd
```

## Spec Constraints

### ALWAYS
- `G(∃ init ∈ module.actions)` — every spec must define an `init` action
- `G(parameterized(action) → return_type = bool)` — parameterized actions need `: bool`
- `G(∀ v ∈ vars, ∀ a ∈ actions, v' ∈ assignments(a))` — frame: assign all vars in every action
- `G(guard ∈ action.body → position(guard) = first)` — precondition guards come first in `all { ... }`

### NEVER
- Omit a state variable assignment in an action — Quint will error on missing frame conditions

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

```
{spec_written} verify {no_violations}
  ORDERING: quint run spec.qnt --invariant=inv_name → deploy
```

## Mapping

### Resolution Order

`G(resolve(mapping) = first_match([project/.claude/enforce-mapping.json, plugin/specs/mapping.json]))` — project mapping takes precedence

### Structure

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

```
ArgValue : {v | v ∈ {"true","false"} → bool
              ∨ v = "exit_code_zero" → tool_exit_success
              ∨ v.startsWith("tool_input.") → tool_input[v.field]
              ∨ otherwise → literal(v)}
```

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

## Default Invariants

The built-in spec (`specs/agent_rules.qnt`) enforces:

- `G(edit(f) → f ∈ files_read)` — read before edit
- `G(commit → tests_pass ∧ ¬tests_stale)` — green before commit
- `G(pkg_cmd → is_bun)` — bun only
