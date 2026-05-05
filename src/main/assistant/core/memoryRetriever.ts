import type { RetrievedContext } from './types'
import { MemoryService } from '../memory/memoryService'

export async function memoryRetriever(
  memory: MemoryService,
  message: string,
  options?: {
    topK?: number
    minimumScore?: number
    workspaceFilter?: Record<string, unknown>
  }
): Promise<RetrievedContext> {
  const topK = options?.topK ?? 4
  const minimumScore = options?.minimumScore ?? 0.22
  const [userMemory, workspaceKnowledge, operationalKnowledge] = await Promise.all([
    memory.query('user_memory', message, topK).catch(() => []),
    memory.query('workspace_knowledge', message, topK, options?.workspaceFilter).catch(() => []),
    memory.query('operational_knowledge', message, topK).catch(() => [])
  ])

  return {
    userMemory: userMemory.filter((item) => item.score >= minimumScore),
    workspaceKnowledge: workspaceKnowledge.filter((item) => item.score >= minimumScore),
    operationalKnowledge: operationalKnowledge.filter((item) => item.score >= minimumScore)
  }
}
