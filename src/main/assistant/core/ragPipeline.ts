import type { RagContextBundle, RetrievedContext } from './types'
import { TOOL_DESCRIPTIONS } from '../tools/runtime'

function compactText(text: string, maxLength = 420): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength)}...`
}

function formatSection(title: string, items: RetrievedContext[keyof RetrievedContext]): string {
  if (!items.length) {
    return ''
  }

  return `${title}:\n${items
    .slice(0, 2)
    .map((item) => `- ${compactText(item.text)}`)
    .join('\n')}`
}

export function ragPipeline(context: RetrievedContext): RagContextBundle {
  const promptSections = [
    formatSection('Operational knowledge', context.operationalKnowledge),
    formatSection('Relevant user memory', context.userMemory),
    formatSection('Relevant workspace knowledge', context.workspaceKnowledge)
  ].filter(Boolean)

  const systemPrompt = [
    'You are Jarvis, a local-first desktop AI assistant.',
    'Prefer accurate, direct answers and safe local actions.',
    'Use tools when current information or system actions are required.',
    'Never invent tool results.',
    'Keep answers concise but complete.',
    `Available tools:\n${TOOL_DESCRIPTIONS}`,
    ...promptSections
  ].join('\n\n')

  return {
    systemPrompt,
    promptSections
  }
}
