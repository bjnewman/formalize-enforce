import { parse } from '@informalsystems/quint/dist/src/parsing/quintParserFrontend'
import { analyzeModules } from '@informalsystems/quint/dist/src/quintAnalyzer'
import { newIdGenerator } from '@informalsystems/quint/dist/src/idGenerator'
import { fileSourceResolver } from '@informalsystems/quint/dist/src/parsing/sourceResolver'
import { Evaluator } from '@informalsystems/quint/dist/src/runtime/impl/evaluator'
import { buildDef } from '@informalsystems/quint/dist/src/runtime/impl/builder'
import { newTraceRecorder } from '@informalsystems/quint/dist/src/runtime/trace'
import { newRng } from '@informalsystems/quint/dist/src/rng'
import { rv } from '@informalsystems/quint/dist/src/runtime/impl/runtimeValue'
import type { QuintDef, QuintEx } from '@informalsystems/quint/dist/src/ir/quintIr'

export interface CheckResult {
  allowed: boolean
  violation?: string
}

export class QuintRuntime {
  private evaluator: Evaluator
  private builder: any
  private declarations: Map<string, QuintDef>

  private constructor(evaluator: Evaluator, declarations: Map<string, QuintDef>) {
    this.evaluator = evaluator
    this.builder = (evaluator as any).builder
    this.declarations = declarations
  }

  static fromSpec(specPath: string, moduleName: string): QuintRuntime {
    const code = require('fs').readFileSync(specPath, 'utf-8')
    const dir = require('path').dirname(specPath)
    const basename = require('path').basename(specPath)

    const idGen = newIdGenerator()
    const resolver = fileSourceResolver()
    const mainPath = resolver.lookupPath(dir, basename)
    const result = parse(idGen, specPath, mainPath, code)

    if (result.errors.length > 0) {
      const msgs = result.errors.map((e: any) => e.message || JSON.stringify(e)).join('\n')
      throw new Error(`Quint parse errors:\n${msgs}`)
    }

    const [analysisErrors] = analyzeModules(result.table, result.modules)
    if (analysisErrors.length > 0) {
      const msgs = analysisErrors.map((e: any) => e.message || JSON.stringify(e)).join('\n')
      throw new Error(`Quint analysis errors:\n${msgs}`)
    }

    result.resolver.switchToModule(moduleName)

    const rng = newRng(BigInt(Date.now()))
    const recorder = newTraceRecorder(0, rng)
    const evaluator = new Evaluator(result.resolver.table, recorder, rng, true)

    const mod = result.modules.find((m: any) => m.name === moduleName)
    if (!mod) throw new Error(`Module '${moduleName}' not found`)

    const declarations = new Map<string, QuintDef>()
    for (const d of mod.declarations) {
      if (d.kind === 'def') {
        declarations.set(d.name, d)
      }
    }

    return new QuintRuntime(evaluator, declarations)
  }

  init(): boolean {
    const initDecl = this.declarations.get('init')
    if (!initDecl || initDecl.kind !== 'def') throw new Error("'init' action not found in spec")
    const result = this.evaluator.evaluate(initDecl.expr)
    if (!result.isRight()) return false
    this.evaluator.shift()
    return true
  }

  restoreState(stateEx: QuintEx): void {
    this.evaluator.updateState(stateEx)
  }

  snapshotState(): QuintEx {
    const record = this.builder.varStorage.asRecord()
    return rv.toQuintEx(record)
  }

  checkPrecondition(actionName: string, args: Record<string, any>): CheckResult {
    const decl = this.declarations.get(actionName)
    if (!decl || decl.kind !== 'def') {
      return { allowed: true }
    }

    const snapshot = this.builder.varStorage.snapshot()
    const rawResult = this.callAction(decl, args)
    this.builder.varStorage.recoverSnapshot(snapshot)

    if (rawResult.isLeft()) {
      return {
        allowed: false,
        violation: `Action '${actionName}' evaluation error`,
      }
    }

    try {
      if (rawResult.value.toBool() === true) {
        return { allowed: true }
      }
    } catch {
      // Non-boolean result — treat as precondition failure
    }

    return {
      allowed: false,
      violation: this.describeViolation(actionName, args),
    }
  }

  applyAction(actionName: string, args: Record<string, any>): boolean {
    const decl = this.declarations.get(actionName)
    if (!decl || decl.kind !== 'def') return true

    const rawResult = this.callAction(decl, args)

    if (rawResult.isRight()) {
      try {
        if (rawResult.value.toBool() === true) {
          this.evaluator.shift()
          return true
        }
      } catch {}
    }
    return false
  }

  getStateForDisplay(): Record<string, string> {
    const record = this.builder.varStorage.asRecord()
    return this.runtimeValueToDisplay(record)
  }

  varNames(): string[] {
    return this.evaluator.varNames()
  }

  /**
   * Call an action by compiling its definition and invoking with RuntimeValue args.
   * For parameterized actions (expr.kind === 'lambda'), we call toArrow() on the result.
   * For non-parameterized actions, we evaluate the body directly.
   */
  private callAction(decl: QuintDef, args: Record<string, any>): any {
    if (decl.kind !== 'def') throw new Error('Not a def')

    const defEntry = this.builder.table.get(decl.id)
    if (!defEntry) throw new Error(`Definition '${decl.name}' not found in lookup table`)

    const compiled = buildDef(this.builder, defEntry)

    if (decl.expr.kind !== 'lambda') {
      return compiled(this.evaluator.ctx)
    }

    // Parameterized action — compiled returns a lambda, call toArrow() with RuntimeValue args
    const lambdaResult = compiled(this.evaluator.ctx)
    if (lambdaResult.isLeft()) return lambdaResult

    const lambda = lambdaResult.value
    const arrow = lambda.toArrow()

    const lambdaParams = (decl.expr as any).params as Array<{ id: bigint; name: string }>
    const argValues = lambdaParams.map((param) => {
      const value = args[param.name]
      if (value === undefined) {
        throw new Error(`Missing argument '${param.name}' for action '${decl.name}'`)
      }
      return this.jsToRuntimeValue(value)
    })

    return arrow(this.evaluator.ctx, argValues)
  }

  private jsToRuntimeValue(value: any): any {
    if (typeof value === 'boolean') return rv.mkBool(value)
    if (typeof value === 'number') return rv.mkInt(BigInt(value))
    if (typeof value === 'string') return rv.mkStr(value)
    throw new Error(`Unsupported argument type: ${typeof value}`)
  }

  private describeViolation(actionName: string, args: Record<string, any>): string {
    const argStr = Object.entries(args)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(', ')
    return `Precondition failed for '${actionName}(${argStr})'`
  }

  private runtimeValueToDisplay(value: any): Record<string, string> {
    const result: Record<string, string> = {}
    if (typeof value?.toOrderedMap === 'function') {
      for (const [k, v] of value.toOrderedMap()) {
        result[String(k)] = this.formatRuntimeValue(v)
      }
    }
    return result
  }

  private formatRuntimeValue(value: any): string {
    if (value === undefined || value === null) return 'undefined'
    try { return String(value.toBool()) } catch {}
    try { return String(value.toInt()) } catch {}
    try { return `"${value.toStr()}"` } catch {}
    try {
      const items = Array.from(value.toSet()).map((v: any) => this.formatRuntimeValue(v))
      return `{ ${items.join(', ')} }`
    } catch {}
    try {
      const entries: string[] = []
      for (const [k, v] of value.toOrderedMap()) {
        entries.push(`${String(k)}: ${this.formatRuntimeValue(v)}`)
      }
      return `{ ${entries.join(', ')} }`
    } catch {}
    return String(value)
  }
}
