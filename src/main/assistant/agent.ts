import { z } from 'zod'
import type { ToolEvent } from '../../shared/contracts'
import type { AssistantConfig } from './config'
import { chatWithOllama, type OllamaMessage } from './ollama'
import { SYSTEM_PROMPT } from './prompts'
import { runTool, TOOL_DESCRIPTIONS } from './tools'

const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('final'),
    message: z.string().min(1)
  }),
  z.object({
    type: z.literal('tool'),
    tool: z.string().min(1),
    input: z.record(z.string(), z.unknown())
  })
])

type Action = z.infer<typeof actionSchema>

function normalizeActionShape(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }

  const record = value as Record<string, unknown>
  if (record.type === 'tool' || record.type === 'final') {
    return value
  }

  if (typeof record.type === 'string') {
    const toolName = record.type
    const input = { ...record }
    delete input.type
    return {
      type: 'tool',
      tool: toolName,
      input
    }
  }

  if (typeof record.tool === 'string') {
    return {
      type: 'tool',
      tool: record.tool,
      input: typeof record.input === 'object' && record.input !== null ? record.input : {}
    }
  }

  return value
}

function browserCommandFromUserInput(userMessage: string): { browser: string; url?: string; response: string } | null {
  const text = userMessage.trim()
  const normalized = text.toLowerCase()

  const browserMap: Record<string, string> = {
    firefox: 'firefox',
    edge: 'msedge',
    'edge browser': 'msedge',
    chrome: 'chrome',
    brave: 'brave'
  }

  const browserMatch = Object.keys(browserMap).find((name) => normalized.includes(name))
  if (!browserMatch) {
    return null
  }

  const browser = browserMap[browserMatch]

  const openAndSearchMatch = text.match(
    /open\s+(.+?)\s+on\s+(firefox|edge|edge browser|chrome|brave)\s+and\s+search\s+for\s+(.+?)(?:\s+on\s+it)?[.!?]*$/i
  )
  if (openAndSearchMatch) {
    const site = openAndSearchMatch[1]
    const query = openAndSearchMatch[3]
    const siteUrl = site.toLowerCase().includes('youtube') ? 'https://www.youtube.com/results?search_query=' : ''

    if (siteUrl) {
      return {
        browser,
        url: `${siteUrl}${encodeURIComponent(query.trim())}`,
        response: `Opened ${site.trim()} in ${browserMatch} and searched for "${query.trim()}".`
      }
    }
  }

  const searchOnSiteMatch = text.match(
    /search\s+for\s+(.+?)\s+on\s+(.+?)\s+in\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i
  )
  if (searchOnSiteMatch) {
    const query = searchOnSiteMatch[1]
    const site = searchOnSiteMatch[2]
    const siteUrl = site.toLowerCase().includes('youtube') ? 'https://www.youtube.com/results?search_query=' : ''

    if (siteUrl) {
      return {
        browser,
        url: `${siteUrl}${encodeURIComponent(query.trim())}`,
        response: `Opened ${site.trim()} in ${browserMatch} and searched for "${query.trim()}".`
      }
    }
  }

  const openSiteMatch = text.match(/open\s+(.+?)\s+on\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i)
  if (openSiteMatch) {
    const site = openSiteMatch[1].trim()
    const urlMap: Record<string, string> = {
      youtube: 'https://www.youtube.com',
      google: 'https://www.google.com',
      github: 'https://github.com'
    }

    return {
      browser,
      url: urlMap[site.toLowerCase()] || undefined,
      response: `Opened ${site} in ${browserMatch}.`
    }
  }

  const browserAndSiteMatch = text.match(/open\s+(firefox|edge|edge browser|chrome|brave)\s+and\s+(.+?)\s+on\s+it[.!?]*$/i)
  if (browserAndSiteMatch) {
    const site = browserAndSiteMatch[2].trim()
    const urlMap: Record<string, string> = {
      youtube: 'https://www.youtube.com',
      google: 'https://www.google.com',
      github: 'https://github.com'
    }

    return {
      browser,
      url: urlMap[site.toLowerCase()] || undefined,
      response: `${browserMatch[0].toUpperCase()} and ${site} have been opened.`
    }
  }

  const openBrowserMatch = text.match(/open\s+(firefox|edge|edge browser|chrome|brave)(?:\s+browser)?[.!?]*$/i)
  if (openBrowserMatch) {
    return {
      browser,
      response: `Opened ${browserMatch}.`
    }
  }

  return null
}

function tryParseJsonObject(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new Error('Model returned an empty response.')
  }

  try {
    return JSON.parse(trimmed)
  } catch {
    const firstBrace = trimmed.indexOf('{')
    const lastBrace = trimmed.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1))
    }

    throw new Error(`Model did not return valid JSON: ${trimmed.slice(0, 200)}`)
  }
}

export class AssistantAgent {
  private readonly conversation: OllamaMessage[] = []

  constructor(private readonly config: AssistantConfig) {}

  async reply(userMessage: string): Promise<{ text: string; toolEvents: ToolEvent[] }> {
    const toolEvents: ToolEvent[] = []
    const directBrowserCommand = browserCommandFromUserInput(userMessage)

    if (directBrowserCommand) {
      const result = await runTool(
        'open_app',
        {
          target: directBrowserCommand.browser,
          args: directBrowserCommand.url ? [directBrowserCommand.url] : []
        },
        { config: this.config }
      )

      toolEvents.push({
        name: 'open_app',
        input: {
          target: directBrowserCommand.browser,
          args: directBrowserCommand.url ? [directBrowserCommand.url] : []
        },
        summary: result.summary
      })

      return {
        text: directBrowserCommand.response,
        toolEvents
      }
    }

    if (/what is my name/i.test(userMessage)) {
      return {
        text: "I don't know your name yet. If you want, tell me what to call you and I'll use it in this session.",
        toolEvents
      }
    }

    if (/what(?:'s| is)\s+today'?s date|what date is it|today'?s date/i.test(userMessage)) {
      const dateResult = await runTool('current_datetime', {}, { config: this.config })
      toolEvents.push({
        name: 'current_datetime',
        input: {},
        summary: dateResult.summary
      })

      if (/news|headlines|updates/i.test(userMessage)) {
        const newsResult = await runTool('top_news', { maxResults: 5 }, { config: this.config })
        toolEvents.push({
          name: 'top_news',
          input: { maxResults: 5 },
          summary: newsResult.summary
        })

        const newsItems = Array.isArray(newsResult.raw) ? newsResult.raw : []
        const formattedNews = newsItems
          .map((item, index) => {
            if (!item || typeof item !== 'object') {
              return ''
            }

            const record = item as Record<string, unknown>
            const headline = String(record.title || 'Untitled')
            const source = record.source ? ` (${record.source})` : ''
            const pubDate = record.pubDate ? `\nTime: ${record.pubDate}` : ''
            const description = record.description ? `\nSummary: ${record.description}` : ''
            return `${index + 1}. ${headline}${source}${pubDate}${description}`
          })
          .filter(Boolean)
          .join('\n\n')

        return {
          text: `Today is ${dateResult.summary}.\n\nHere are the top news updates:\n\n${formattedNews}`,
          toolEvents
        }
      }

      return {
        text: `Today is ${dateResult.summary}.`,
        toolEvents
      }
    }

    if (/latest news|top news|news updates|headlines/i.test(userMessage)) {
      const topicMatch = userMessage.match(/(?:about|on)\s+(.+)$/i)
      const topic = topicMatch?.[1]?.trim()
      const newsResult = await runTool('top_news', { topic, maxResults: 5 }, { config: this.config })
      toolEvents.push({
        name: 'top_news',
        input: { topic, maxResults: 5 },
        summary: newsResult.summary
      })

      const newsItems = Array.isArray(newsResult.raw) ? newsResult.raw : []
      const formattedNews = newsItems
        .map((item, index) => {
          if (!item || typeof item !== 'object') {
            return ''
          }

          const record = item as Record<string, unknown>
          const headline = String(record.title || 'Untitled')
          const source = record.source ? ` (${record.source})` : ''
          const pubDate = record.pubDate ? `\nTime: ${record.pubDate}` : ''
          const description = record.description ? `\nSummary: ${record.description}` : ''
          return `${index + 1}. ${headline}${source}${pubDate}${description}`
        })
        .filter(Boolean)
        .join('\n\n')

      return {
        text: formattedNews
          ? `Here are the latest news updates:\n\n${formattedNews}\n\nIf you want, I can also open any specific story for you.`
          : 'I could not fetch any news items.',
        toolEvents
      }
    }

    const workingMessages: OllamaMessage[] = [
      {
        role: 'system',
        content: `${SYSTEM_PROMPT}\n\nAvailable tools:\n${TOOL_DESCRIPTIONS}`
      },
      ...this.conversation,
      {
        role: 'user',
        content: userMessage
      }
    ]

    for (let step = 0; step < 8; step += 1) {
      const rawResponse = await chatWithOllama(this.config.ollamaBaseUrl, this.config.ollamaModel, workingMessages)
      let action: Action

      try {
        action = actionSchema.parse(normalizeActionShape(tryParseJsonObject(rawResponse)))
      } catch (error) {
        if (step === 0) {
          workingMessages.push(
            {
              role: 'assistant',
              content: rawResponse
            },
            {
              role: 'user',
              content:
                'Your previous response was invalid. Reply again using strict JSON only and exactly one object matching the required schema.'
            }
          )
          continue
        }

        const fallbackMessage =
          rawResponse.trim() || 'I could not produce a reliable response from the local model.'

        this.conversation.push(
          {
            role: 'user',
            content: userMessage
          },
          {
            role: 'assistant',
            content: fallbackMessage
          }
        )

        return {
          text: fallbackMessage,
          toolEvents
        }
      }

      if (action.type === 'final') {
        this.conversation.push(
          {
            role: 'user',
            content: userMessage
          },
          {
            role: 'assistant',
            content: action.message
          }
        )

        if (this.conversation.length > 12) {
          this.conversation.splice(0, this.conversation.length - 12)
        }

        return {
          text: action.message,
          toolEvents
        }
      }

      let toolResultText: string

      try {
        const result = await runTool(action.tool, action.input, { config: this.config })
        const summary = typeof result.summary === 'string' ? result.summary : JSON.stringify(result.summary)

        toolEvents.push({
          name: action.tool,
          input: action.input,
          summary
        })

        toolResultText = `Tool ${action.tool} returned:\n${JSON.stringify(result.raw)}`
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        toolEvents.push({
          name: action.tool,
          input: action.input,
          summary: `Tool failed: ${message}`
        })

        toolResultText = `Tool ${action.tool} failed:\n${JSON.stringify({ error: message })}`
      }

      workingMessages.push(
        {
          role: 'assistant',
          content: rawResponse
        },
        {
          role: 'user',
          content: `${toolResultText}\nNow decide the next best action. If the task is complete, return {"type":"final","message":"..."}.`
        }
      )
    }

    throw new Error('Agent exceeded maximum tool steps.')
  }
}
