import fs from 'node:fs/promises'
import path from 'node:path'
import type { ToolExecutionResult } from './types'

export async function logToolEvent(workspaceRoot: string, result: ToolExecutionResult, input: unknown): Promise<void> {
  const logPath = path.join(workspaceRoot, '.jarvis', 'logs', 'tool-events.jsonl')
  await fs.mkdir(path.dirname(logPath), { recursive: true })
  await fs.appendFile(
    logPath,
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      name: result.name,
      ok: result.ok,
      durationMs: result.durationMs,
      summary: result.summary,
      input
    })}\n`,
    'utf8'
  )
}
