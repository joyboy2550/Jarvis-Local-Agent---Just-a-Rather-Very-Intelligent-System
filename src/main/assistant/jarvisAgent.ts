import { ChatOllama } from '@langchain/ollama'
import type { ToolEvent } from '../../shared/contracts'
import type { AssistantConfig } from './config'
import { intentClassifier } from './core/intentClassifier'
import { commandRouter } from './core/commandRouter'
import { agentExecutor } from './core/agentExecutor'
import { MemoryService } from './memory/memoryService'

export class JarvisAgent {
  private readonly reasoningModel: ChatOllama
  private readonly lightModel: ChatOllama
  private readonly classifierModel: ChatOllama
  private readonly memory: MemoryService
  private readonly conversations = new Map<string, Array<{ role: 'user' | 'assistant'; content: string }>>()

  constructor(private readonly config: AssistantConfig) {
    this.reasoningModel = new ChatOllama({
      model: config.ollamaModel,
      baseUrl: config.ollamaBaseUrl,
      temperature: 0.1
    })
    this.lightModel = new ChatOllama({
      model: config.ollamaLightModel,
      baseUrl: config.ollamaBaseUrl,
      temperature: 0.15
    })
    this.classifierModel = new ChatOllama({
      model: config.ollamaClassifierModel,
      baseUrl: config.ollamaBaseUrl,
      temperature: 0
    })
    this.memory = new MemoryService(config)
  }

  hydrateSession(sessionId: string, messages: Array<{ role: 'user' | 'assistant'; content: string }>): void {
    this.conversations.set(sessionId, messages.slice(-16))
  }

  private getConversation(sessionId: string): Array<{ role: 'user' | 'assistant'; content: string }> {
    const existing = this.conversations.get(sessionId)
    if (existing) {
      return existing
    }

    const fresh: Array<{ role: 'user' | 'assistant'; content: string }> = []
    this.conversations.set(sessionId, fresh)
    return fresh
  }

  private rememberExchange(sessionId: string, userMessage: string, assistantMessage: string): void {
    const conversation = this.getConversation(sessionId)
    conversation.push({ role: 'user', content: userMessage }, { role: 'assistant', content: assistantMessage })
    if (conversation.length > 16) {
      conversation.splice(0, conversation.length - 16)
    }
  }

  async reply(
    requestId: string,
    userMessage: string,
    sessionId: string,
    callbacks?: {
      onToken?: (token: string) => void
      onToolEvent?: (event: ToolEvent) => void
    }
  ): Promise<{ text: string; toolEvents: ToolEvent[]; model: string }> {
    console.log(`[JarvisAgent] Received request ${requestId}: "${userMessage}"`)
    const conversation = this.getConversation(sessionId)
    const previousUserMessage = [...conversation].reverse().find((item) => item.role === 'user')?.content || null
    const recentAssistantMessage = [...conversation].reverse().find((item) => item.role === 'assistant')?.content || null

    const intent = await intentClassifier(this.classifierModel, userMessage, {
      previousUserMessage,
      recentAssistantMessage,
      operationalGuidance: []
    })
    console.log(`[JarvisAgent] Classified intent: ${intent.kind} (${intent.executionMode}, ${intent.modelTier})`)

    const routed = await commandRouter(this.config, this.memory, userMessage, intent, {
      previousUserMessage,
      recentAssistantMessage
    })
    if (routed.handled) {
      console.log(`[JarvisAgent] Routed to direct response: "${routed.text}"`)
      this.rememberExchange(sessionId, userMessage, routed.text || '')
      return {
        text: routed.text || '',
        toolEvents: routed.toolEvents || [],
        model: 'direct'
      }
    }

    console.log(`[JarvisAgent] Executing agent for intent: ${intent.kind}`)
    const result = await agentExecutor(
      intent.modelTier === 'reasoning' ? this.reasoningModel : this.lightModel,
      this.config,
      {
        requestId,
        originalMessage: userMessage,
        intent,
        context: {
          userMemory: [],
          workspaceKnowledge: [],
          operationalKnowledge: []
        },
        conversation
      },
      callbacks
    )

    console.log(`[JarvisAgent] Agent execution completed. Response length: ${result.text.length}`)
    this.rememberExchange(sessionId, userMessage, result.text)
    return {
      ...result,
      model: intent.modelTier === 'reasoning' ? this.config.ollamaModel : this.config.ollamaLightModel
    }
  }

  async reset(): Promise<void> {
    this.conversations.clear()
    await this.memory.reset()
  }
}
