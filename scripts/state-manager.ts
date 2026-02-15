import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { join } from 'path'

const STATE_DIR = '/tmp/formalize-enforce'

function stateFilePath(sessionId: string): string {
  return join(STATE_DIR, `${sessionId}.json`)
}

// QuintEx contains BigInt values — need custom serialization
function serialize(value: any): string {
  return JSON.stringify(value, (_key, v) =>
    typeof v === 'bigint' ? `__bigint__${v}` : v
  )
}

function deserialize(text: string): any {
  return JSON.parse(text, (_key, v) =>
    typeof v === 'string' && v.startsWith('__bigint__')
      ? BigInt(v.slice('__bigint__'.length))
      : v
  )
}

export const StateManager = {
  save(sessionId: string, state: any): void {
    if (!existsSync(STATE_DIR)) {
      mkdirSync(STATE_DIR, { recursive: true })
    }
    writeFileSync(stateFilePath(sessionId), serialize(state))
  },

  load(sessionId: string): any | null {
    const path = stateFilePath(sessionId)
    if (!existsSync(path)) return null
    return deserialize(readFileSync(path, 'utf-8'))
  },

  cleanup(sessionId: string): void {
    const path = stateFilePath(sessionId)
    if (existsSync(path)) {
      unlinkSync(path)
    }
  },
}
