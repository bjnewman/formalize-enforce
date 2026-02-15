/**
 * Integration test for the enforce pipeline.
 * Simulates the full hook lifecycle: init → read → edit (allowed) → edit without read (blocked).
 */
import { QuintRuntime } from './quint-runtime'
import { StateManager } from './state-manager'
import { ActionMapper } from './action-mapper'
import { resolve } from 'path'

const SPEC_DIR = resolve(import.meta.dir, '..', 'specs')
const MAPPING_PATH = resolve(SPEC_DIR, 'mapping.json')
const SESSION_ID = 'test-pipeline'

let passed = 0
let failed = 0

function assert(condition: boolean, msg: string) {
  if (condition) {
    console.log(`  ✓ ${msg}`)
    passed++
  } else {
    console.error(`  ✗ ${msg}`)
    failed++
  }
}

// Clean up any prior state
StateManager.cleanup(SESSION_ID)

// --- Step 1: SessionStart ---
console.log('\n1. SessionStart')
const mapper = new ActionMapper(MAPPING_PATH)
const runtime = QuintRuntime.fromSpec(mapper.specPath, mapper.moduleName)
const initOk = runtime.init()
assert(initOk, 'init succeeds')

const snapshot = runtime.snapshotState()
StateManager.save(SESSION_ID, {
  specPath: mapper.specPath,
  moduleName: mapper.moduleName,
  mappingPath: MAPPING_PATH,
  quintState: snapshot,
})
assert(StateManager.load(SESSION_ID) !== null, 'state persisted')

// --- Step 2: PreToolUse Edit without Read → BLOCKED ---
console.log('\n2. PreToolUse: Edit without prior Read → should BLOCK')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Edit', { file_path: '/src/index.ts' })
  assert(resolved !== null, 'Edit maps to edit_file action')

  const check = rt.checkPrecondition(resolved!.action, resolved!.args)
  assert(!check.allowed, 'edit_file blocked — file not read yet')
  assert(check.violation?.includes('edit_file'), 'violation mentions edit_file')
}

// --- Step 3: PostToolUse Read → state updated ---
console.log('\n3. PostToolUse: Read /src/index.ts → state updated')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PostToolUse', 'Read', { file_path: '/src/index.ts' })
  assert(resolved !== null, 'Read maps to read_file action')

  const applied = rt.applyAction(resolved!.action, resolved!.args)
  assert(applied, 'read_file applied successfully')

  StateManager.save(SESSION_ID, {
    ...saved,
    quintState: rt.snapshotState(),
  })
}

// --- Step 4: PreToolUse Edit after Read → ALLOWED ---
console.log('\n4. PreToolUse: Edit /src/index.ts after Read → should ALLOW')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Edit', { file_path: '/src/index.ts' })
  const check = rt.checkPrecondition(resolved!.action, resolved!.args)
  assert(check.allowed, 'edit_file allowed — file was read')
}

// --- Step 5: PreToolUse Edit different file → BLOCKED ---
console.log('\n5. PreToolUse: Edit /src/other.ts (not read) → should BLOCK')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Edit', { file_path: '/src/other.ts' })
  const check = rt.checkPrecondition(resolved!.action, resolved!.args)
  assert(!check.allowed, 'edit_file blocked — /src/other.ts not read')
}

// --- Step 6: PreToolUse npm install → BLOCKED ---
console.log('\n6. PreToolUse: npm install → should BLOCK')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Bash', { command: 'npm install express' })
  assert(resolved !== null, 'npm maps to pkg_command action')

  const check = rt.checkPrecondition(resolved!.action, resolved!.args)
  assert(!check.allowed, 'npm install blocked — not bun')
}

// --- Step 7: PreToolUse bun install → ALLOWED ---
console.log('\n7. PreToolUse: bun install → should ALLOW')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Bash', { command: 'bun install express' })
  assert(resolved !== null, 'bun maps to pkg_command action')

  const check = rt.checkPrecondition(resolved!.action, resolved!.args)
  assert(check.allowed, 'bun install allowed')
}

// --- Step 8: Commit without tests → BLOCKED ---
console.log('\n8. PreToolUse: git commit (tests stale after edit) → should BLOCK')
{
  // First apply the edit to make tests_stale = true
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  // Apply edit to /src/index.ts (already read)
  rt.applyAction('edit_file', { path: '/src/index.ts' })
  StateManager.save(SESSION_ID, { ...saved, quintState: rt.snapshotState() })

  // Now try commit
  const saved2 = StateManager.load(SESSION_ID)
  const rt2 = QuintRuntime.fromSpec(saved2.specPath, saved2.moduleName)
  rt2.init()
  if (saved2.quintState) rt2.restoreState(saved2.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Bash', { command: 'git commit -m "test"' })
  assert(resolved !== null, 'git commit maps to commit action')

  const check = rt2.checkPrecondition(resolved!.action, resolved!.args)
  assert(!check.allowed, 'commit blocked — tests stale')
}

// --- Step 9: Run tests pass, then commit → ALLOWED ---
console.log('\n9. PostToolUse: tests pass, then git commit → should ALLOW')
{
  const saved = StateManager.load(SESSION_ID)
  const rt = QuintRuntime.fromSpec(saved.specPath, saved.moduleName)
  rt.init()
  if (saved.quintState) rt.restoreState(saved.quintState)

  // Apply tests_completed(true)
  rt.applyAction('tests_completed', { passed: true })
  StateManager.save(SESSION_ID, { ...saved, quintState: rt.snapshotState() })

  // Now try commit
  const saved2 = StateManager.load(SESSION_ID)
  const rt2 = QuintRuntime.fromSpec(saved2.specPath, saved2.moduleName)
  rt2.init()
  if (saved2.quintState) rt2.restoreState(saved2.quintState)

  const resolved = mapper.resolve('PreToolUse', 'Bash', { command: 'git commit -m "test"' })
  const check = rt2.checkPrecondition(resolved!.action, resolved!.args)
  assert(check.allowed, 'commit allowed — tests pass and not stale')
}

// Cleanup
StateManager.cleanup(SESSION_ID)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
