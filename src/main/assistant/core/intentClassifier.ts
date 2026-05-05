import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages'
import { ChatOllama } from '@langchain/ollama'
import { detectFollowupIndex, detectHeadlinesOnly, detectTopic, rewriteUserRequest } from '../nlp'
import type { ExecutionMode, IntentKind, IntentResult, ModelTier } from './types'

interface ClassifiedPayload {
  kind?: string
  executionMode?: string
  modelTier?: string
  normalizedMessage?: string
}

function extractText(message: AIMessage): string {
  if (typeof message.content === 'string') {
    return message.content.trim()
  }

  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        if (typeof part === 'string') {
          return part
        }
        if (part && typeof part === 'object' && 'text' in part) {
          const value = (part as Record<string, unknown>).text
          return typeof value === 'string' ? value : ''
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
      .trim()
  }

  return ''
}

function coerceIntentKind(value: string | undefined, fallback: IntentKind): IntentKind {
  const allowed: IntentKind[] = [
    'direct_command',
    'memory_store',
    'memory_recall',
    'workspace_index',
    'project_question',
    'news',
    'datetime',
    'code_task',
    'summarization',
    'general'
  ]

  return allowed.includes(value as IntentKind) ? (value as IntentKind) : fallback
}

function coerceModelTier(value: string | undefined, fallback: ModelTier): ModelTier {
  const allowed: ModelTier[] = ['classifier', 'light', 'reasoning']
  return allowed.includes(value as ModelTier) ? (value as ModelTier) : fallback
}

function coerceExecutionMode(value: string | undefined, fallback: ExecutionMode): ExecutionMode {
  const allowed: ExecutionMode[] = ['direct', 'light_llm', 'reasoning_llm', 'hybrid']
  return allowed.includes(value as ExecutionMode) ? (value as ExecutionMode) : fallback
}

function deterministicKind(message: string): IntentKind {
  const trimmed = message.trim()

  if (
    /\b([A-Za-z0-9][A-Za-z0-9._-]*\.(?:csv|tsv))\b/i.test(message) &&
    /use this file as context|analy[sz]e|summary|summari[sz]e|breakdown|tell me what|what is it about|what is this about/i.test(message)
  ) {
    return 'summarization'
  }

  if (/^(?:by|group(?:ed)? by|breakdown by)\s+[A-Za-z_][A-Za-z0-9_]*[.!?]*$/i.test(trimmed)) {
    return 'summarization'
  }

  if (/my name is|call me|i like|i prefer/i.test(message)) {
    return 'memory_store'
  }

  if (/what is my name/i.test(message)) {
    return 'memory_recall'
  }

  if (/index workspace knowledge/i.test(message)) {
    return 'workspace_index'
  }

  if (/what does this project use|what is this project using|how does this project/i.test(message)) {
    return 'project_question'
  }

  if (/latest news|top news|news updates|headlines|news|updates/i.test(message)) {
    return 'news'
  }

  if (
    /what(?:'s| is)\s+today'?s date|what\s+is\s+today\s+date|what date is it|today'?s date|current time|what time is it|what is the date today/i.test(message)
  ) {
    return 'datetime'
  }

  if (/^(?:what is|what's|calculate|solve)\s+[-+*/()0-9.\s]+[?!.]*$/i.test(trimmed) || /^[-+*/()0-9.\s]+$/.test(trimmed)) {
    return 'direct_command'
  }

  if (/summarize|summary|explain this page|explain this article/i.test(message)) {
    return 'summarization'
  }

  if (/write code|create .*file|build .*app|fix .*bug|refactor|implement|write .*function|create .*component|update .*file|execute .*script|run .*script/i.test(message)) {
    return 'code_task'
  }

  if (/^(?:open|search)\s+/i.test(message)) {
    return 'direct_command'
  }

  return 'general'
}

function defaultsForKind(kind: IntentKind): { executionMode: ExecutionMode; modelTier: ModelTier } {
  switch (kind) {
    case 'direct_command':
    case 'memory_store':
    case 'memory_recall':
    case 'workspace_index':
    case 'project_question':
    case 'news':
    case 'datetime':
      return { executionMode: 'direct', modelTier: 'classifier' }
    case 'summarization':
      return { executionMode: 'light_llm', modelTier: 'light' }
    case 'code_task':
      return { executionMode: 'hybrid', modelTier: 'reasoning' }
    case 'general':
    default:
      return { executionMode: 'light_llm', modelTier: 'light' }
  }
}

function tryParseJson(raw: string): ClassifiedPayload | null {
  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw) as ClassifiedPayload
  } catch {
    const firstBrace = raw.indexOf('{')
    const lastBrace = raw.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(raw.slice(firstBrace, lastBrace + 1)) as ClassifiedPayload
      } catch {
        return null
      }
    }

    return null
  }
}

export async function intentClassifier(
  classifierModel: ChatOllama,
  userMessage: string,
  context: {
    previousUserMessage: string | null
    recentAssistantMessage: string | null
    operationalGuidance: string[]
  }
): Promise<IntentResult> {
  console.log(`[IntentClassifier] Classifying: "${userMessage}"`)
  const topic = detectTopic(userMessage, context.previousUserMessage)
  const headlinesOnly = detectHeadlinesOnly(userMessage)
  const followupIndex = detectFollowupIndex(userMessage)
  
  // For direct commands, don't rewrite to avoid changing simple commands
  const initialKind = deterministicKind(userMessage)
  const shouldRewrite = initialKind !== 'direct_command'
  const rewritten = shouldRewrite ? await rewriteUserRequest(classifierModel, userMessage, context) : { rewritten: userMessage }
  
  console.log(`[IntentClassifier] Rewritten: "${rewritten.rewritten}"`)
  const fallbackKind = deterministicKind(rewritten.rewritten)
  const fallback = defaultsForKind(fallbackKind)
  console.log(`[IntentClassifier] Deterministic fallback: ${fallbackKind} (${fallback.executionMode}, ${fallback.modelTier})`)

  let classifiedKind = fallbackKind
  let executionMode = fallback.executionMode
  let modelTier = fallback.modelTier
  let normalizedMessage = rewritten.rewritten

  // Only use LLM classification if deterministic classification is uncertain (general)
  // For confident deterministic matches (datetime, news, commands), trust the fallback
  const isConfidentDeterministicMatch = fallbackKind !== 'general'

  if (!isConfidentDeterministicMatch) {
    try {
      console.log(`[IntentClassifier] Invoking LLM for classification`)
      const response = await classifierModel.invoke([
        new SystemMessage(
          [
            'Classify the user request into one of these categories:',
            'action: User wants to open an app, file, or perform a system action (e.g., "open firefox", "open file explorer")',
            'internet: User wants information from the web, search, news, or online data (e.g., "search for coffee", "latest news")',
            'conversation: Casual chat, questions about you, or simple queries (e.g., "what is your name", "hello")',
            'reasoning: Complex tasks requiring planning, coding, analysis, or multi-step thinking (e.g., "write a react app", "explain this code")',
            '',
            'Return only the category name: action, internet, conversation, or reasoning.',
            '',
            'Examples:',
            'User: "open vs code" -> action',
            'User: "search for python tutorials" -> internet',
            'User: "what is your name" -> conversation',
            'User: "create a todo app in react" -> reasoning'
          ].join('\n')
        ),
        new HumanMessage(`User request: ${userMessage}`)
      ])

      const parsed = tryParseJson(extractText(response))
      let category = 'conversation' // default
      if (parsed && typeof parsed === 'object' && 'category' in parsed) {
        category = String(parsed.category).toLowerCase()
      } else {
        // Try to extract from plain text
        const text = extractText(response).toLowerCase().trim()
        if (['action', 'internet', 'conversation', 'reasoning'].includes(text)) {
          category = text
        }
      }

      // Map category to intent kind
      let kind: IntentKind = 'general'
      let executionMode: ExecutionMode = 'light_llm'
      let modelTier: ModelTier = 'light'

      if (category === 'action') {
        kind = 'direct_command'
        executionMode = 'direct'
        modelTier = 'classifier'
      } else if (category === 'internet') {
        // Check if it's news-related
        if (/news|headlines|updates/i.test(userMessage)) {
          kind = 'news'
          executionMode = 'direct'
          modelTier = 'classifier'
        } else {
          kind = 'general'
          executionMode = 'light_llm'
          modelTier = 'light'
        }
      } else if (category === 'conversation') {
        kind = 'general'
        executionMode = 'light_llm'
        modelTier = 'light'
      } else if (category === 'reasoning') {
        kind = 'general'
        executionMode = 'reasoning_llm'
        modelTier = 'reasoning'
      }

      classifiedKind = kind
      executionMode = executionMode
      modelTier = modelTier
      normalizedMessage = rewritten.rewritten
      console.log(`[IntentClassifier] LLM classified category: ${category} -> ${kind} (${executionMode}, ${modelTier})`)
    } catch {
      console.log(`[IntentClassifier] Error during LLM classification, using fallback`)
      // Fall back to deterministic classification.
    }
  } else {
    console.log(`[IntentClassifier] Using confident deterministic classification: ${fallbackKind}`)
  }

  const result = {
    kind: classifiedKind,
    normalizedMessage,
    topic,
    headlinesOnly,
    followupIndex,
    modelTier,
    executionMode
  }
  console.log(`[IntentClassifier] Final result:`, result)
  return result
}
