import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages'
import { ChatOllama } from '@langchain/ollama'

export interface NlpContext {
  previousUserMessage: string | null
  recentAssistantMessage: string | null
  operationalGuidance?: string[]
}

export interface NormalizedRequest {
  original: string
  rewritten: string
  topic?: string
  headlinesOnly: boolean
  followupIndex?: number
}

export function detectTopic(text: string, previousUserMessage: string | null): string | undefined {
  const trimmed = text.trim()
  if (/^in\s+/i.test(trimmed) && previousUserMessage && /news|headlines|updates/i.test(previousUserMessage)) {
    return normalizeTopicName(trimmed.replace(/^in\s+/i, '').trim())
  }

  const aboutMatch = text.match(/(?:in|about|on|for)\s+([a-zA-Z][a-zA-Z\s]+?)(?:\s+(?:news|headlines|updates|just the headlines))?[.!?]*$/i)
  if (aboutMatch) {
    return normalizeTopicName(aboutMatch[1])
  }

  // For "latest X news", extract X
  const newsMatch = text.match(/(?:latest|top|current)\s+([a-zA-Z][a-zA-Z\s]+?)\s+(?:news|headlines|updates)/i)
  if (newsMatch) {
    return normalizeTopicName(newsMatch[1])
  }

  return undefined
}

export function detectHeadlinesOnly(text: string): boolean {
  return /headlines only|just the headlines|only headlines/i.test(text)
}

export function detectFollowupIndex(text: string): number | undefined {
  const match =
    text.match(/^(\d+)\./)?.[1] ||
    text.match(/\bmore about\s+(\d+)\b/i)?.[1] ||
    text.match(/\bdetails (?:about|for)\s+(\d+)\b/i)?.[1] ||
    text.match(/\b(\d+)\s*(?:please)?\s*(?:more|details)\b/i)?.[1]

  if (!match) {
    return undefined
  }

  const value = Number(match)
  return Number.isFinite(value) ? value : undefined
}

export function normalizeTopicName(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ')
  const lower = normalized.toLowerCase()
  const aliases: Record<string, string> = {
    tamilnadu: 'Tamil Nadu',
    'tamil nadu': 'Tamil Nadu',
    delhi: 'Delhi',
    mumbai: 'Mumbai',
    bengaluru: 'Bengaluru',
    bangalore: 'Bengaluru',
    india: 'India'
  }

  return aliases[lower] || normalized
}

export async function rewriteUserRequest(
  model: ChatOllama,
  userMessage: string,
  context: NlpContext
): Promise<NormalizedRequest> {
  const topic = detectTopic(userMessage, context.previousUserMessage)
  const headlinesOnly = detectHeadlinesOnly(userMessage)
  const followupIndex = detectFollowupIndex(userMessage)

  const deterministicRewrite = deterministicRewriteRequest(userMessage, {
    previousUserMessage: context.previousUserMessage,
    recentAssistantMessage: context.recentAssistantMessage,
    topic,
    headlinesOnly,
    followupIndex
  })

  if (!shouldUseLlmRewrite(userMessage, deterministicRewrite, { topic, followupIndex })) {
    return {
      original: userMessage,
      rewritten: deterministicRewrite,
      topic,
      headlinesOnly,
      followupIndex
    }
  }

  let rewritten = deterministicRewrite

  try {
    const response = await model.invoke([
      new SystemMessage(
        [
          'Rewrite the user request into one clear instruction for a local desktop assistant.',
          'Preserve intent exactly.',
          'Resolve shorthand and follow-ups using the provided context.',
          'Use the operational guidance to make the rewrite more actionable and correct.',
          'Keep it concise.',
          'Do not answer the request.',
          'Return only the rewritten instruction.'
        ].join(' ')
      ),
      new HumanMessage(
        [
          `Original user request: ${userMessage}`,
          context.previousUserMessage ? `Previous user message: ${context.previousUserMessage}` : '',
          context.recentAssistantMessage ? `Recent assistant message: ${context.recentAssistantMessage}` : '',
          context.operationalGuidance && context.operationalGuidance.length > 0
            ? `Operational guidance:\n${context.operationalGuidance.map((item) => `- ${item}`).join('\n')}`
            : '',
          deterministicRewrite ? `Draft normalized instruction: ${deterministicRewrite}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      )
    ])

    const text = extractText(response)
    if (text) {
      rewritten = text
    }
  } catch {
    // Fall back to deterministic normalization if rewrite model fails.
  }

  return {
    original: userMessage,
    rewritten,
    topic,
    headlinesOnly,
    followupIndex
  }
}

function deterministicRewriteRequest(
  userMessage: string,
  context: {
    previousUserMessage: string | null
    recentAssistantMessage: string | null
    topic?: string
    headlinesOnly: boolean
    followupIndex?: number
  }
): string {
  const trimmed = userMessage.trim()

  if (context.followupIndex && /more|details/i.test(trimmed)) {
    return `Provide more detail about news item ${context.followupIndex} from the most recent news list.`
  }

  if (/^in\s+/i.test(trimmed) && context.topic && context.previousUserMessage && /news|headlines|updates/i.test(context.previousUserMessage)) {
    return `Get the latest news updates in ${context.topic}${context.headlinesOnly ? ' with headlines only' : ''}.`
  }

  if (/latest news|top news|news updates|headlines/i.test(trimmed) && context.topic) {
    return `Get the latest news updates in ${context.topic}${context.headlinesOnly ? ' with headlines only' : ''}.`
  }

  if (/what does this project use|what is this project using|how does this project/i.test(trimmed)) {
    return `Answer this project question using local workspace knowledge: ${trimmed}`
  }

  if (/index workspace knowledge/i.test(trimmed)) {
    return trimmed
  }

  return trimmed
}

function shouldUseLlmRewrite(
  userMessage: string,
  deterministicRewrite: string,
  context: {
    topic?: string
    followupIndex?: number
  }
): boolean {
  const trimmed = userMessage.trim()

  if (!trimmed) {
    return false
  }

  if (deterministicRewrite !== trimmed) {
    return true
  }

  if (context.topic || context.followupIndex) {
    return true
  }

  if (/^open\s+/i.test(trimmed)) {
    return false
  }

  if (/^(hi+|hello+|hey+|yo+|sup+|hola+|hell+o+|hell+l+o+)[!. ]*$/i.test(trimmed)) {
    return false
  }

  if (trimmed.split(/\s+/).length <= 4) {
    return false
  }

  return /news|headlines|updates|project|workspace|summari[sz]e|explain|analy[sz]e|write|build|fix|refactor|implement/i.test(trimmed)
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
