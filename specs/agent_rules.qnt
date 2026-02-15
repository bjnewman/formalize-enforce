module agent_rules {
  var files_read: Set[str]
  var files_edited: Set[str]
  var tests_pass: bool
  var tests_stale: bool

  action init = all {
    files_read' = Set(),
    files_edited' = Set(),
    tests_pass' = true,
    tests_stale' = false,
  }

  // Read a file — always allowed, updates state
  action read_file(path: str): bool = all {
    files_read' = files_read.union(Set(path)),
    files_edited' = files_edited,
    tests_pass' = tests_pass,
    tests_stale' = tests_stale,
  }

  // Edit a file — precondition: file must have been read
  action edit_file(path: str): bool = all {
    files_read.contains(path),
    files_edited' = files_edited.union(Set(path)),
    tests_stale' = true,
    files_read' = files_read,
    tests_pass' = tests_pass,
  }

  // Write a new file — no read requirement, does not count as edit
  action write_file(path: str): bool = all {
    tests_stale' = true,
    files_read' = files_read,
    files_edited' = files_edited,
    tests_pass' = tests_pass,
  }

  // Commit — precondition: tests must pass and not be stale
  action commit = all {
    tests_pass,
    not(tests_stale),
    files_read' = files_read,
    files_edited' = files_edited,
    tests_pass' = tests_pass,
    tests_stale' = tests_stale,
  }

  // Package manager command — precondition: must use bun
  // The is_bun flag is resolved by the action mapper before calling into Quint
  action pkg_command(is_bun: bool): bool = all {
    is_bun,
    files_read' = files_read,
    files_edited' = files_edited,
    tests_pass' = tests_pass,
    tests_stale' = tests_stale,
  }

  // Tests completed — updates test state
  action tests_completed(passed: bool): bool = all {
    tests_pass' = passed,
    tests_stale' = false,
    files_read' = files_read,
    files_edited' = files_edited,
  }

  // Step for design-time simulation
  action step = any {
    nondet p = Set("a.ts", "b.ts", "c.ts").oneOf()
    read_file(p),
    nondet p = Set("a.ts", "b.ts", "c.ts").oneOf()
    edit_file(p),
    nondet p = Set("a.ts", "b.ts", "c.ts").oneOf()
    write_file(p),
    commit,
    nondet is_bun = Set(true, false).oneOf()
    pkg_command(is_bun),
    nondet passed = Set(true, false).oneOf()
    tests_completed(passed),
  }

  // Invariants for design-time verification
  val read_before_edit = files_edited.forall(f => f.in(files_read))
  val bun_only = true
}
