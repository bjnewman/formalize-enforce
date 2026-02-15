# Generate Spec

Generate a Quint spec and mapping from a formalized CLAUDE.md. Closes the loop: prose → formal notation (formalize-spec) → mechanical enforcement (this skill).

## Process

```mermaid
stateDiagram-v2
    [*] --> Extract: read CLAUDE.md
    Extract --> Classify: G(predicates) found
    Classify --> Generate: enforceable identified
    Classify --> Report: prompt-only identified
    Generate --> Verify: .qnt + mapping.json written
    Verify --> [*]: quint run passes
```

### ALWAYS
- `G(read(claude_md) → extract(invariants))` — extract all G(predicates) from ALWAYS section
- `G(∀ inv, classify(inv) ∈ {enforceable, prompt_only})` — classify every invariant
- `G(generated_spec → frame_complete)` — every action assigns all state vars
- `G(generated_spec → has_step)` — include `step` action for design-time verification
- `G(generated_spec → has_init)` — include `init` action

## Classification

Not all invariants can be mechanically enforced. Classify each G(predicate):

### Enforceable — state-trackable via tool events

| Pattern | State vars | Actions | Guard |
|---|---|---|---|
| `G(edit(f) → f ∈ files_read)` | `files_read: Set[str]`, `files_edited: Set[str]` | `read_file`, `edit_file` | `files_read.contains(path)` |
| `G(commit → tests_pass)` | `tests_pass: bool`, `tests_stale: bool` | `commit`, `tests_completed` | `tests_pass ∧ ¬tests_stale` |
| `G(pkg_cmd → uses_bun)` | (resolved in mapper) | `pkg_command` | `is_bun` |
| `G(¬cd_command)` | (resolved in mapper) | Bash pattern block | match `^cd\s` → block |
| `G(delete(f) → user_approved)` | `deletion_approved: bool` | `delete_file`, `approve_deletion` | `deletion_approved` |

### Prompt-only — semantic, not state-trackable

These remain as prompt-level instructions in CLAUDE.md:

- `G(uncertainty → ask_user)` — requires judging uncertainty
- `G(simpler_approach → propose_it)` — requires evaluating simplicity
- `G(style(change) = style(surrounding))` — requires code style analysis
- `G(multi_interpretation → present_all)` — requires semantic parsing
- `G(orphaned_by_your_change → remove_it)` — requires dependency analysis

When an invariant is prompt-only, note it in the output so the user knows it's not mechanically enforced.

## Tool → Action Mapping Reference

Standard mappings from Claude Code tools to Quint actions:

| Tool | Hook | Action | Args |
|---|---|---|---|
| `Read` | PostToolUse | `read_file` | `path: tool_input.file_path` |
| `Edit` | PreToolUse | `edit_file` | `path: tool_input.file_path` |
| `Write` | PreToolUse | `write_file` | `path: tool_input.file_path` |
| `Bash` `^git\s+commit` | PreToolUse | `commit` | — |
| `Bash` `^bun\s` | PreToolUse | `pkg_command` | `is_bun: "true"` |
| `Bash` `^(npm\|yarn\|pnpm)\s` | PreToolUse | `pkg_command` | `is_bun: "false"` |
| `Bash` `(bun test\|jest\|vitest\|pytest)` | PostToolUse | `tests_completed` | `passed: exit_code_zero` |
| `Glob` | PostToolUse | (optional) `search_file` | `path: tool_input.pattern` |

## Generation Steps

1. **Read** the target CLAUDE.md (or specified spec file)
2. **Extract** all `G(predicate)` invariants from the ALWAYS section
3. **Classify** each as enforceable or prompt-only using the tables above
4. **Identify state variables** needed for enforceable invariants — merge overlapping vars (e.g., two invariants both needing `files_read`)
5. **Generate actions** with guards for PreToolUse checks and state transitions for PostToolUse updates
6. **Generate frame conditions** — every action must assign every state var (use `var' = var` for unchanged vars)
7. **Generate `init`** — set initial values for all state vars
8. **Generate `step`** — nondeterministic choice over all actions for design-time verification
9. **Generate invariant vals** — one per enforceable G(predicate)
10. **Generate mapping.json** — route tool events to actions
11. **Write** `.claude/enforce-rules.qnt` and `.claude/enforce-mapping.json`
12. **Report** which invariants are enforced vs prompt-only

## Output Format

Present the generated files for user review before writing. Include a summary:

```
Generated spec from CLAUDE.md:
  Enforceable (mechanical): 3 invariants → .claude/enforce-rules.qnt
    - G(edit(f) → f ∈ files_read) → read_before_edit
    - G(commit → tests_pass ∧ ¬tests_stale) → green_before_commit
    - G(pkg_cmd → is_bun) → bun_only
  Prompt-only (not enforced): 4 invariants
    - G(uncertainty → ask_user)
    - G(simpler_approach → propose_it)
    - G(style(change) = style(surrounding))
    - G(multi_interpretation → present_all)
```

## Quint Syntax Reference

```quint
module rules {
  // State variables
  var name: Type              // Type ∈ {bool, int, str, Set[T]}

  // Init — set all vars
  action init = all {
    var1' = initial_value,
    var2' = initial_value,
  }

  // Parameterized action with guard
  action name(arg: Type): bool = all {
    guard_expression,           // precondition — first in all { }
    var1' = new_value,          // state transition
    var2' = var2,               // frame — unchanged
  }

  // Non-parameterized action with guard
  action name = all {
    guard_expression,
    var1' = var1,
  }

  // Step — nondeterministic choice for verification
  action step = any {
    nondet x = domain.oneOf()
    action1(x),
    action2,
  }

  // Invariant
  val inv_name = predicate_over_vars
}
```
