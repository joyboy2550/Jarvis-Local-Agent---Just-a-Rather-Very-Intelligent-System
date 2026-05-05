import type { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages'
import type { ToolEvent } from '../../../shared/contracts'

export type IntentKind =
  | 'direct_command'
  | 'memory_store'
  | 'memory_recall'
  | 'workspace_index'
  | 'project_question'
  | 'news'
  | 'datetime'
  | 'code_task'
  | 'summarization'
  | 'general'

export type ModelTier = 'classifier' | 'light' | 'reasoning'
export type ExecutionMode = 'direct' | 'light_llm' | 'reasoning_llm' | 'hybrid'

export interface IntentResult {
  kind: IntentKind
  normalizedMessage: string
  topic?: string
  headlinesOnly: boolean
  followupIndex?: number
  modelTier: ModelTier
  executionMode: ExecutionMode
}

export interface RetrievedMemory {
  id: string
  text: string
  metadata: Record<string, unknown>
  score: number
}

export interface RetrievedContext {
  userMemory: RetrievedMemory[]
  workspaceKnowledge: RetrievedMemory[]
  operationalKnowledge: RetrievedMemory[]
}

export interface RouteResult {
  handled: boolean
  text?: string
  toolEvents?: ToolEvent[]
}

export interface RagContextBundle {
  systemPrompt: string
  promptSections: string[]
}

export interface AgentExecutionInput {
  requestId: string
  originalMessage: string
  intent: IntentResult
  context: RetrievedContext
  conversation: Array<{ role: 'user' | 'assistant'; content: string }>
}

export interface AgentExecutionResult {
  text: string
  toolEvents: ToolEvent[]
}

export interface StreamCallbacks {
  onToken?: (token: string) => void
  onToolEvent?: (event: ToolEvent) => void
}

export type LlmMessage = SystemMessage | HumanMessage | AIMessage | ToolMessage
