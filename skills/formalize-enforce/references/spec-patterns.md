# Common Spec Patterns

## Read Before Edit

```quint
var files_read: Set[str]
var files_edited: Set[str]

action read_file(path: str): bool = all {
  files_read' = files_read.union(Set(path)),
  files_edited' = files_edited,
}

action edit_file(path: str): bool = all {
  files_read.contains(path),
  files_edited' = files_edited.union(Set(path)),
  files_read' = files_read,
}

val read_before_edit = files_edited.forall(f => f.in(files_read))
```

## Green Before Commit

```quint
var tests_pass: bool
var tests_stale: bool

action edit_file(path: str): bool = all {
  tests_stale' = true,
  tests_pass' = tests_pass,
}

action tests_completed(passed: bool): bool = all {
  tests_pass' = passed,
  tests_stale' = false,
}

action commit: bool = all {
  tests_pass,
  not(tests_stale),
  tests_pass' = tests_pass,
  tests_stale' = tests_stale,
}
```

## Approval Gate

```quint
var approved: bool

action request_approval: bool = all {
  approved' = true,
}

action deploy: bool = all {
  approved,
  approved' = false,
}
```

## File Count Limit

```quint
var files_changed: Set[str]

action edit_file(path: str): bool = all {
  files_changed.size() < 5,
  files_changed' = files_changed.union(Set(path)),
}
```

## Package Manager Restriction

```quint
action pkg_command(is_bun: bool): bool = all {
  is_bun,
}
```

Map in mapping.json with two patterns:
```json
{ "match": "^bun\\s", "action": "pkg_command", "args": { "is_bun": "true" } },
{ "match": "^(npm|yarn|pnpm)\\s", "action": "pkg_command", "args": { "is_bun": "false" } }
```
