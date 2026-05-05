import path from 'node:path'
import type { ToolEvent } from '../../../shared/contracts'
import type { AssistantConfig } from '../config'
import { MemoryService } from '../memory/memoryService'
import { runTool } from '../tools/runtime'
import type { IntentResult, RouteResult } from './types'

function evaluateArithmeticExpression(userMessage: string): number | null {
  const normalized = userMessage
    .trim()
    .replace(/^(?:what is|what's|calculate|solve)\s+/i, '')
    .replace(/[?!=]+$/g, '')
    .trim()

  if (!/^[0-9+\-*/().\s]+$/.test(normalized) || !/[0-9]/.test(normalized)) {
    return null
  }

  try {
    const result = Function(`"use strict"; return (${normalized})`)()
    return typeof result === 'number' && Number.isFinite(result) ? result : null
  } catch {
    return null
  }
}

function findDatasetFileName(message: string | null | undefined): string | null {
  if (!message) {
    return null
  }

  const match = message.match(/\b([A-Za-z0-9][A-Za-z0-9._-]*\.(?:csv|tsv))\b/i)
  return match?.[1] || null
}

function extractGroupBy(message: string): string | null {
  const match = message.match(/(?:^|\b)(?:by|group(?:ed)? by|breakdown by)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i)
  return match?.[1] || null
}

function looksLikeDatasetRequest(message: string): boolean {
  return (
    /\b([A-Za-z0-9][A-Za-z0-9._-]*\.(?:csv|tsv))\b/i.test(message) &&
    /use this file as context|analy[sz]e|summary|summari[sz]e|breakdown|tell me what|what is it about|what is this about/i.test(message)
  )
}

function looksLikeDatasetFollowup(message: string): boolean {
  const trimmed = message.trim()
  return /^(?:by|group(?:ed)? by|breakdown by)\s+[A-Za-z_][A-Za-z0-9_]*[.!?]*$/i.test(trimmed)
}

function extractUserFacts(message: string): string[] {
  const facts: string[] = []
  const nameMatch = message.match(/(?:my name is|call me)\s+([a-z][a-z\s'-]+)/i)
  if (nameMatch) {
    facts.push(`User name is ${nameMatch[1].trim()}.`)
  }

  const preferenceMatch = message.match(/i (?:like|love|prefer)\s+(.+)/i)
  if (preferenceMatch) {
    facts.push(`User preference: ${preferenceMatch[1].trim()}.`)
  }

  return facts
}

function extractYouTubeVideoId(urlValue: string): string | null {
  try {
    const parsed = new URL(urlValue)
    const host = parsed.hostname.toLowerCase()
    if (host.includes('youtu.be')) {
      return parsed.pathname.split('/').filter(Boolean)[0] || null
    }

    if (host.includes('youtube.com')) {
      if (parsed.pathname === '/watch') {
        return parsed.searchParams.get('v')
      }

      const pathParts = parsed.pathname.split('/').filter(Boolean)
      if (pathParts[0] === 'shorts' || pathParts[0] === 'embed') {
        return pathParts[1] || null
      }
    }
  } catch {
    return null
  }

  return null
}

function buildAutoPlayYouTubeUrl(urlValue: string): string {
  const videoId = extractYouTubeVideoId(urlValue)
  if (!videoId) {
    return urlValue
  }

  const embedUrl = new URL(`https://www.youtube.com/embed/${videoId}`)
  embedUrl.searchParams.set('autoplay', '1')
  embedUrl.searchParams.set('playinline', '1')
  return embedUrl.toString()
}

function extractContextualYouTubeSearchCommand(
  userMessage: string,
  previousUserMessage?: string | null,
  recentAssistantMessage?: string | null
): { browser: string; url: string; response: string; youtubeQuery: string } | null {
  const currentMatch = userMessage.trim().match(/^search\s+for\s+(.+?)[.!?]*$/i)
  if (!currentMatch) {
    return null
  }

  const contextText = [previousUserMessage, recentAssistantMessage].filter(Boolean).join('\n').toLowerCase()
  if (!contextText) {
    return null
  }

  const browserMatch = contextText.match(/\b(firefox|edge|edge browser|chrome|brave)\b/)
  if (!browserMatch || !contextText.includes('youtube')) {
    return null
  }

  const browserMap: Record<string, string> = {
    firefox: 'firefox',
    edge: 'msedge',
    'edge browser': 'msedge',
    chrome: 'chrome',
    brave: 'brave'
  }

  const browserToken = browserMatch[1]
  const browser = browserMap[browserToken]
  const query = currentMatch[1].trim()
  if (!browser || !query) {
    return null
  }

  return {
    browser,
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
    response: `Opened YouTube in ${browserToken} for "${query}".`,
    youtubeQuery: query
  }
}

function extractGenericSearchQuery(userMessage: string): string | null {
  const match = userMessage.trim().match(/^search\s+for\s+(.+?)[.!?]*$/i)
  return match?.[1]?.trim() || null
}

function browserCommandFromUserInput(
  userMessage: string
): { browser: string; url?: string; response: string; youtubeQuery?: string } | null {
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
  const youtubeInBrowserMatch = text.match(
    /^(?:open|play)\s+(.+?)\s+on\s+youtube\s+(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i
  )
  if (youtubeInBrowserMatch) {
    const query = youtubeInBrowserMatch[1].trim()
    return {
      browser,
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      response: `Opened YouTube in ${browserMatch} for "${query}".`,
      youtubeQuery: query
    }
  }

  const searchOnYouTubeInBrowserMatch = text.match(
    /^search\s+for\s+(.+?)\s+on\s+youtube\s+(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i
  )
  if (searchOnYouTubeInBrowserMatch) {
    const query = searchOnYouTubeInBrowserMatch[1].trim()
    return {
      browser,
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      response: `Opened YouTube in ${browserMatch} and searched for "${query}".`,
      youtubeQuery: query
    }
  }

  const searchForInBrowserMatch = text.match(
    /^search\s+for\s+(.+?)\s+(?:on\s+youtube\s+)?(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i
  )
  if (searchForInBrowserMatch && normalized.includes('youtube')) {
    const query = searchForInBrowserMatch[1].trim()
    return {
      browser,
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      response: `Opened YouTube in ${browserMatch} and searched for "${query}".`,
      youtubeQuery: query
    }
  }

  const openAndPlayMatch = text.match(
    /open\s+(.+?)\s+(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)\s+and\s+play\s+(.+?)(?:\s+on\s+it)?[.!?]*$/i
  )
  if (openAndPlayMatch) {
    const site = openAndPlayMatch[1]
    const query = openAndPlayMatch[3]
    if (site.toLowerCase().includes('youtube')) {
      return {
        browser,
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}`,
        response: `Opened the top YouTube match in ${browserMatch} for "${query.trim()}".`,
        youtubeQuery: query.trim()
      }
    }
  }

  const openAndSearchMatch = text.match(
    /open\s+(.+?)\s+(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)\s+and\s+search\s+for\s+(.+?)(?:\s+on\s+it)?[.!?]*$/i
  )
  if (openAndSearchMatch) {
    const site = openAndSearchMatch[1]
    const query = openAndSearchMatch[3]
    if (site.toLowerCase().includes('youtube')) {
      return {
        browser,
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim())}`,
        response: `Opened ${site.trim()} in ${browserMatch} and searched for "${query.trim()}".`
      }
    }
  }

  const openSiteMatch = text.match(/open\s+(.+?)\s+(?:in|on)\s+(firefox|edge|edge browser|chrome|brave)[.!?]*$/i)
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

  if (/open\s+(firefox|edge|edge browser|chrome|brave)(?:\s+browser)?[.!?]*$/i.test(text)) {
    return {
      browser,
      response: `Opened ${browserMatch}.`
    }
  }

  return null
}

function appCommandFromUserInput(userMessage: string): { target: string; args?: string[]; response: string } | null {
  const rawText = userMessage.trim()
  const text = rawText.toLowerCase()

  if (/^open file explorer[.!?]*$/.test(text) || /^open explorer[.!?]*$/.test(text)) {
    return {
      target: 'explorer',
      response: 'Opened File Explorer.'
    }
  }

  const vscodeFolderMatch = rawText.match(
    /^open\s+(?:vscode|vs code|visual studio code)\s+(?:with\s+(?:this\s+)?)?folder\s+["']([^"']+)["'][.!?]*$/i
  )
  if (vscodeFolderMatch) {
    const folderPath = vscodeFolderMatch[1].trim()
    return {
      target: 'code',
      args: [folderPath],
      response: `Opened VS Code with folder: ${folderPath}`
    }
  }

  if (/^open vscode[.!?]*$/.test(text) || /^open vs code[.!?]*$/.test(text) || /^open visual studio code[.!?]*$/.test(text)) {
    return {
      target: 'code',
      response: 'Opened VS Code.'
    }
  }

  return null
}

function normalizeNewsSource(source: unknown): string {
  if (typeof source === 'string') {
    return source.trim()
  }

  if (source && typeof source === 'object') {
    const record = source as Record<string, unknown>
    const candidate = record.name || record.title || record.source
    return typeof candidate === 'string' ? candidate.trim() : ''
  }

  return ''
}

function formatNewsItems(items: Array<Record<string, unknown>>, options?: { headlinesOnly?: boolean }): string {
  return items
    .map((item, index) => {
      const headline = String(item.title || 'Untitled')
      const sourceName = normalizeNewsSource(item.source)
      const source = sourceName ? ` (${sourceName})` : ''
      const link = typeof item.link === 'string' ? item.link : ''
      if (options?.headlinesOnly || link) {
        return link ? `${index + 1}. [${headline}${source}](${link})` : `${index + 1}. ${headline}${source}`
      }
      const pubDate = item.pubDate ? `\nTime: ${item.pubDate}` : ''
      const description = item.description ? `\nSummary: ${item.description}` : ''
      return link
        ? `${index + 1}. [${headline}${source}](${link})${pubDate}${description}`
        : `${index + 1}. ${headline}${source}${pubDate}${description}`
    })
    .join('\n\n')
}

export async function commandRouter(
  config: AssistantConfig,
  memory: MemoryService,
  originalMessage: string,
  intent: IntentResult,
  context?: {
    previousUserMessage?: string | null
    recentAssistantMessage?: string | null
  }
): Promise<RouteResult> {
  console.log(`[CommandRouter] Routing intent: ${intent.kind}, message: "${originalMessage}"`)
  const toolEvents: ToolEvent[] = []
  const effectiveMessage = intent.normalizedMessage
  const trimmedLower = originalMessage.trim().toLowerCase()

  if (/^(hi|hello|hey|hello jarvis|hi jarvis|hey jarvis)[.!?]*$/.test(trimmedLower)) {
    console.log(`[CommandRouter] Handled greeting`)
    return {
      handled: true,
      text: 'Hello! How can I help?',
      toolEvents
    }
  }

  if (/^(what is your name|what's your name|who are you|what are you)[.!?]*$/i.test(trimmedLower)) {
    console.log(`[CommandRouter] Handled name query`)
    return {
      handled: true,
      text: 'My name is Jarvis.',
      toolEvents
    }
  }

  const arithmeticResult = evaluateArithmeticExpression(originalMessage)
  if (arithmeticResult !== null) {
    return {
      handled: true,
      text: String(arithmeticResult),
      toolEvents
    }
  }

  const directBrowserCommand =
    browserCommandFromUserInput(originalMessage) ||
    extractContextualYouTubeSearchCommand(originalMessage, context?.previousUserMessage, context?.recentAssistantMessage)
  if (directBrowserCommand) {
    const targetArgs: string[] = []

    if (directBrowserCommand.youtubeQuery) {
      try {
        const result = await runTool(
          'search_videos',
          { query: `${directBrowserCommand.youtubeQuery} site:youtube.com`, maxResults: 5 },
          { config }
        )
        toolEvents.push({
          name: 'search_videos',
          input: { query: `${directBrowserCommand.youtubeQuery} site:youtube.com`, maxResults: 5 },
          summary: result.summary,
          durationMs: result.durationMs,
          ok: result.ok,
          timestamp: new Date().toISOString()
        })

        const firstVideoUrl = Array.isArray(result.raw)
          ? result.raw
              .map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>).url : ''))
              .find((value) => typeof value === 'string' && /^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(value))
          : ''

        if (typeof firstVideoUrl === 'string' && firstVideoUrl) {
          targetArgs.push(buildAutoPlayYouTubeUrl(firstVideoUrl))
        }
      } catch {
        // Fall back to YouTube results if video search fails.
      }
    }

    if (targetArgs.length === 0 && directBrowserCommand.url) {
      targetArgs.push(directBrowserCommand.url)
    }

    const result = await runTool(
      'open_app',
      { target: directBrowserCommand.browser, args: targetArgs },
      { config }
    )
    toolEvents.push({
      name: 'open_app',
      input: { target: directBrowserCommand.browser, args: targetArgs },
      summary: result.summary,
      durationMs: result.durationMs,
      ok: result.ok,
      timestamp: new Date().toISOString()
    })
    return { handled: true, text: directBrowserCommand.response, toolEvents }
  }

  const directAppCommand = appCommandFromUserInput(originalMessage)
  if (directAppCommand) {
    const result = await runTool('open_app', { target: directAppCommand.target, args: directAppCommand.args || [] }, { config })
    toolEvents.push({ name: 'open_app', input: { target: directAppCommand.target }, summary: result.summary })
    return { handled: true, text: directAppCommand.response, toolEvents }
  }

  const genericSearchQuery = extractGenericSearchQuery(originalMessage)
  if (genericSearchQuery) {
    const result = await runTool('web_search', { query: genericSearchQuery, maxResults: 5 }, { config })
    toolEvents.push({
      name: 'web_search',
      input: { query: genericSearchQuery, maxResults: 5 },
      summary: result.summary,
      durationMs: result.durationMs,
      ok: result.ok,
      timestamp: new Date().toISOString()
    })

    return {
      handled: true,
      text: result.summary || `Search completed for "${genericSearchQuery}".`,
      toolEvents
    }
  }

  if (intent.kind === 'memory_store') {
    console.log(`[CommandRouter] Storing user facts`)
    const facts = extractUserFacts(originalMessage)
    for (const fact of facts) {
      await memory.saveFact(fact, { type: 'user_fact' })
    }

    const nameFact = facts.find((fact) => fact.startsWith('User name is '))
    return {
      handled: true,
      text: nameFact ? `Hello ${nameFact.replace(/^User name is\s*/i, '').replace(/\.$/, '')}! I will remember that.` : 'I will remember that.',
      toolEvents
    }
  }

  if (intent.kind === 'memory_recall') {
    console.log(`[CommandRouter] Recalling user memory`)
    const memories = await memory.query('user_memory', 'user name', 3)
    const nameMemory = memories.find((item) => /user name is/i.test(item.text))
    return {
      handled: true,
      text: nameMemory ? nameMemory.text.replace(/^User name is\s*/i, 'Your name is ') : "I don't know your name yet. Tell me what to call you, and I'll remember it.",
      toolEvents
    }
  }

  if (intent.kind === 'workspace_index') {
    return {
      handled: true,
      text: 'Workspace RAG indexing is disabled in this build. Ask me to inspect files directly and I can still use tools to analyze the project.',
      toolEvents
    }
  }

  if (intent.kind === 'project_question') {
    return {
      handled: true,
      text: 'Indexed project knowledge is disabled right now for speed. Ask me to inspect specific files or folders and I can analyze them directly with tools.',
      toolEvents
    }
  }

  if (intent.kind === 'datetime') {
    const dateResult = await runTool('current_datetime', {}, { config })
    toolEvents.push({ name: 'current_datetime', input: {}, summary: dateResult.summary })

    if (/news|headlines|updates/i.test(effectiveMessage)) {
      const newsResult = await runTool('top_news', { topic: intent.topic, maxResults: 5 }, { config })
      toolEvents.push({ name: 'top_news', input: { topic: intent.topic, maxResults: 5 }, summary: newsResult.summary })
      const items = Array.isArray(newsResult.raw) ? (newsResult.raw as Array<Record<string, unknown>>) : []
      return {
        handled: true,
        text: `Latest headlines${intent.topic ? ` in ${intent.topic}` : ''}:\n\n${formatNewsItems(items, { headlinesOnly: true })}`,
        toolEvents
      }
    }

    return {
      handled: true,
      text: `Today is ${dateResult.summary}.`,
      toolEvents
    }
  }

  if (intent.kind === 'news') {
    const newsResult = await runTool('top_news', { topic: intent.topic, maxResults: 5 }, { config })
    toolEvents.push({ name: 'top_news', input: { topic: intent.topic, maxResults: 5 }, summary: newsResult.summary })
    const items = Array.isArray(newsResult.raw) ? (newsResult.raw as Array<Record<string, unknown>>) : []
    return {
      handled: true,
      text: `Latest headlines${intent.topic ? ` in ${intent.topic}` : ''}:\n\n${formatNewsItems(items, { headlinesOnly: true })}`,
      toolEvents
    }
  }

  const datasetFileName =
    findDatasetFileName(originalMessage) ||
    (looksLikeDatasetFollowup(originalMessage) ? findDatasetFileName(context?.previousUserMessage) : null)

  if (datasetFileName && (intent.kind === 'summarization' || looksLikeDatasetRequest(originalMessage) || looksLikeDatasetFollowup(originalMessage))) {
    const candidatePath = path.join(config.workspaceRoot, datasetFileName)
    const groupBy = extractGroupBy(originalMessage) || undefined
    try {
      const result = await runTool('analyze_dataset', groupBy ? { path: candidatePath, groupBy } : { path: candidatePath }, { config })
      toolEvents.push({
        name: 'analyze_dataset',
        input: groupBy ? { path: candidatePath, groupBy } : { path: candidatePath },
        summary: result.summary,
        durationMs: result.durationMs,
        ok: result.ok,
        timestamp: new Date().toISOString()
      })
      return {
        handled: true,
        text: [
          groupBy
            ? `Workspace file **${datasetFileName}** (grouped by **${groupBy}** with the dataset tool):`
            : `Workspace file **${datasetFileName}** (analyzed with the dataset tool):`,
          '',
          result.summary,
          '',
          'Say if you want a different breakdown (e.g. by region, category, or date).'
        ].join('\n'),
        toolEvents
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      console.log(`[CommandRouter] dataset route + ${datasetFileName}: analyze_dataset skipped (${detail})`)
    }
  }

  console.log(`[CommandRouter] Not handled, passing to agent executor`)
  return { handled: false }
}
