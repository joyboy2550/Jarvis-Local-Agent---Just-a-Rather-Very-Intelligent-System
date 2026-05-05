import { tool } from '@langchain/core/tools'
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages'
import { ChatOllama } from '@langchain/ollama'
import { z } from 'zod'
import type { ToolEvent } from '../../../shared/contracts'
import type { AssistantConfig } from '../config'
import { runTool } from '../tools/runtime'
import { TOOL_REGISTRY } from '../tools/registry'
import type { AgentExecutionInput, AgentExecutionResult, LlmMessage, StreamCallbacks } from './types'

function isContextLengthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /input length exceeds the context length|context length/i.test(message)
}

function extractMessageText(message: AIMessage): string {
  if (typeof message.content === 'string' && message.content.trim()) {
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

/** Stream chunks are deltas — do not trim each chunk or spaces between words are lost. */
function extractStreamChunkText(message: AIMessage): string {
  if (typeof message.content === 'string') {
    return message.content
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
      .join('')
  }

  return ''
}

function buildMessages(input: AgentExecutionInput, systemPrompt: string): LlmMessage[] {
  return [
    new SystemMessage(systemPrompt),
    ...input.conversation.slice(-8).map((item) => (item.role === 'user' ? new HumanMessage(item.content) : new AIMessage(item.content))),
    new HumanMessage(
      [`Original user request: ${input.originalMessage}`, `Normalized request: ${input.intent.normalizedMessage}`].join('\n')
    )
  ]
}

async function compressedFallback(model: ChatOllama, input: AgentExecutionInput, callbacks?: StreamCallbacks): Promise<AgentExecutionResult> {
  const minimalMessages: LlmMessage[] = [
    new SystemMessage('You are Jarvis, a local desktop assistant. Answer briefly and accurately.'),
    ...input.conversation.slice(-4).map((item) => (item.role === 'user' ? new HumanMessage(item.content) : new AIMessage(item.content))),
    new HumanMessage(input.originalMessage)
  ]

  const text = await streamFinalAnswer(model, minimalMessages, callbacks)
  return {
    text: text || 'I could not produce a reliable response.',
    toolEvents: []
  }
}

function createToolSet(config: AssistantConfig, toolEvents: ToolEvent[], callbacks?: StreamCallbacks) {
  const runExistingTool = (name: string, schema: z.ZodTypeAny, description: string) =>
    tool(
      async (toolInput) => {
        const result = await runTool(name, toolInput, { config })
        const event = {
          name,
          input: toolInput,
          summary: result.summary,
          durationMs: result.durationMs,
          ok: result.ok,
          timestamp: new Date().toISOString()
        }
        toolEvents.push(event)
        callbacks?.onToolEvent?.(event)
        return result.summary
      },
      { name, description, schema }
    )

  return TOOL_REGISTRY.map((definition) => runExistingTool(definition.name, definition.schema, definition.description))
}

async function streamFinalAnswer(model: ChatOllama, messages: LlmMessage[], callbacks?: StreamCallbacks): Promise<string> {
  let text = ''
  const stream = await model.stream([
    ...messages,
    new HumanMessage('Produce the final user-facing answer now. Use the tool results and context. Do not call tools.')
  ])

  for await (const chunk of stream) {
    const piece = extractStreamChunkText(chunk as AIMessage)
    if (!piece) {
      continue
    }

    text += piece
    callbacks?.onToken?.(text)
  }

  return text.trim()
}

export async function agentExecutor(
  model: ChatOllama,
  config: AssistantConfig,
  input: AgentExecutionInput,
  callbacks?: StreamCallbacks
): Promise<AgentExecutionResult> {
  console.log(`[AgentExecutor] Starting execution for request ${input.requestId}, intent: ${input.intent.kind}`)
  const toolEvents: ToolEvent[] = []
  const toolSet = createToolSet(config, toolEvents, callbacks)
  const llmWithTools = model.bindTools(toolSet)
  const messages = buildMessages(
    input,
    [
      'You are Jarvis, a local-first desktop AI assistant.',
      'Keep answers accurate, concise, and practical.',
      'For simple factual, conceptual, or arithmetic questions, answer directly in plain language and do not mention tools unless the user explicitly asks for code, scripts, or implementation details.',
      'Use tools when current information or local system actions are required.',
      'Never invent tool results.',
      'RAG is disabled for this build, so rely on tools and visible conversation context only.',
      'For CSV/TSV or spreadsheet questions: call analyze_dataset on the workspace file path with optional groupBy parameter (e.g., groupBy: "region", "category"). Use read_file first if unsure of the path. Do not fabricate totals or trends without tool output.',
      'When the user asks for analysis by a specific column (e.g., "by region"), use the groupBy parameter of analyze_dataset to calculate aggregated statistics.',
      'When the user pastes tabular text, still prefer analyze_dataset if they name a file that exists in the workspace.',
      'Write the final answer in normal prose with spaces between words. Use short markdown sections (##, bullets) when it helps readability.',
      'If the user asks you to write code into files, use write_file directly.',
      'If the user asks you to execute code or run scripts, use run_shell when the command is safe and available.',
      'Do not give sample code for ordinary explanations like math definitions, vocabulary, or basic concepts.',
      'For multi-step coding tasks, plan briefly internally, then perform the file/tool actions directly.'
    ].join('\n\n')
  )

  try {
    console.log(`[AgentExecutor] Starting reasoning loop`)
    for (let step = 0; step < 6; step += 1) {
      console.log(`[AgentExecutor] Step ${step + 1}`)
      const aiMessage = await llmWithTools.invoke(messages)
      messages.push(aiMessage)

      if (!aiMessage.tool_calls || aiMessage.tool_calls.length === 0) {
        console.log(`[AgentExecutor] No tool calls, streaming final answer`)
        const streamed = await streamFinalAnswer(model, messages, callbacks)
        return {
          text: streamed || extractMessageText(aiMessage) || 'I could not produce a reliable response.',
          toolEvents
        }
      }

      console.log(`[AgentExecutor] Tool calls: ${aiMessage.tool_calls.map(tc => tc.name).join(', ')}`)
      for (const toolCall of aiMessage.tool_calls) {
        const currentTool = toolSet.find((item) => item.name === toolCall.name)
        if (!currentTool) {
          messages.push(new ToolMessage({ content: `Tool error: unknown tool ${toolCall.name}`, tool_call_id: toolCall.id || toolCall.name }))
          continue
        }

        try {
          const result = await currentTool.invoke(toolCall.args || {})
          messages.push(new ToolMessage({ content: typeof result === 'string' ? result : JSON.stringify(result), tool_call_id: toolCall.id || toolCall.name }))
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          messages.push(new ToolMessage({ content: `Tool error: ${message}`, tool_call_id: toolCall.id || toolCall.name }))
        }
      }
    }

    const fallback = await streamFinalAnswer(model, messages, callbacks)
    return {
      text: fallback || 'I could not produce a reliable response.',
      toolEvents
    }
  } catch (error) {
    console.error(`[AgentExecutor] Error during execution:`, error)
    if (isContextLengthError(error)) {
      console.log(`[AgentExecutor] Context length error, using compressed fallback`)
      return compressedFallback(model, input, callbacks)
    }

    throw error
  }
}
