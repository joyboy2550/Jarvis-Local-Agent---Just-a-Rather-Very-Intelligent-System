import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { openExternalUrl } from '../hostBridge'
import type { AssistantConfig } from '../config'
import { confirmFileWrite, confirmGitPush, ensureShellAllowed } from './safety'
import { logToolEvent } from './logger'
import { TOOL_REGISTRY } from './registry'
import type { ToolExecutionResult } from './types'

const toolTimeoutMs = 20_000

interface ToolContext {
  config: AssistantConfig
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, name: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${name} timed out after ${timeoutMs}ms`)), timeoutMs)
    promise
      .then((value) => {
        clearTimeout(timeout)
        resolve(value)
      })
      .catch((error) => {
        clearTimeout(timeout)
        reject(error)
      })
  })
}

async function withRetry<T>(factory: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await factory()
    } catch (error) {
      lastError = error
      if (attempt === attempts - 1) {
        throw error
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function resolveSafePath(config: AssistantConfig, candidate: string): string {
  const resolved = path.resolve(candidate)
  const root = config.workspaceRoot
  if (resolved === root || resolved.startsWith(`${root}${path.sep}`)) {
    return resolved
  }

  throw new Error(`Path is outside workspace root: ${resolved}`)
}

function summarizeText(text: string, maxLength = 1200): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= maxLength ? clean : `${clean.slice(0, maxLength)}...`
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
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

function parseNewsDate(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

function isRecentNews(value: unknown, maxAgeDays = 14): boolean {
  const timestamp = parseNewsDate(value)
  if (timestamp === null) {
    return true
  }

  return Date.now() - timestamp <= maxAgeDays * 24 * 60 * 60 * 1000
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''")
}

async function execFileAsync(file: string, args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, windowsHide: true, maxBuffer: 1024 * 1024 * 4 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || stdout || error.message))
        return
      }

      resolve({ stdout, stderr })
    })
  })
}

async function startProcessAsync(filePath: string, args: string[]): Promise<void> {
  const escapedFilePath = escapePowerShellSingleQuoted(filePath)
  const escapedArgs = args.map((arg) => `'${escapePowerShellSingleQuoted(arg)}'`).join(', ')
  const command =
    args.length > 0
      ? `Start-Process -FilePath '${escapedFilePath}' -ArgumentList @(${escapedArgs})`
      : `Start-Process -FilePath '${escapedFilePath}'`

  await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command])
}

async function runPythonJson<T>(ctx: ToolContext, payload: Record<string, unknown>): Promise<T> {
  const scriptPath = path.resolve(ctx.config.workspaceRoot, 'src', 'python', 'ddgs_search.py')

  return new Promise((resolve, reject) => {
    const child = execFile(
      ctx.config.pythonExe,
      [scriptPath],
      { windowsHide: true, maxBuffer: 1024 * 1024 * 4 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || stdout || error.message))
          return
        }

        try {
          resolve(JSON.parse(stdout) as T)
        } catch {
          reject(new Error(`Failed to parse search helper output: ${stdout || stderr}`))
        }
      }
    )

    child.stdin?.end(JSON.stringify(payload))
  })
}

function normalizeWebTarget(candidate: string): string {
  const trimmed = candidate.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }

  const knownSites: Record<string, string> = {
    youtube: 'https://www.youtube.com',
    google: 'https://www.google.com',
    github: 'https://github.com',
    wikipedia: 'https://www.wikipedia.org',
    reddit: 'https://www.reddit.com'
  }

  const lower = trimmed.toLowerCase()
  if (knownSites[lower]) {
    return knownSites[lower]
  }

  if (/^[\w-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`
  }

  return trimmed
}

function looksLikeBrowserExecutable(target: string): boolean {
  return ['firefox', 'chrome', 'msedge', 'edge', 'brave', 'opera'].some((name) => target.toLowerCase().includes(name))
}

function normalizeBrowserExecutable(target: string): string {
  const normalized = target.trim().toLowerCase()
  const aliases: Record<string, string> = {
    edge: 'msedge',
    'edge browser': 'msedge',
    firefox: 'firefox',
    chrome: 'chrome',
    brave: 'brave',
    opera: 'opera'
  }

  return aliases[normalized] || target
}

function extractPageText(html: string): { title: string; description: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const descriptionMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i)
  const stripped = summarizeText(
    decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    ),
    2400
  )

  return {
    title: decodeHtmlEntities(titleMatch?.[1]?.trim() || ''),
    description: decodeHtmlEntities(descriptionMatch?.[1]?.trim() || ''),
    text: stripped
  }
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    const next = line[index + 1]

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"'
        index += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (char === delimiter && !inQuotes) {
      result.push(current)
      current = ''
      continue
    }

    current += char
  }

  result.push(current)
  return result.map((cell) => cell.trim())
}

function parseDelimitedTable(content: string, delimiter: string): { headers: string[]; rows: string[][] } {
  const lines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)

  if (lines.length === 0) {
    return { headers: [], rows: [] }
  }

  const headers = splitDelimitedLine(lines[0], delimiter)
  const rows = lines.slice(1).map((line) => splitDelimitedLine(line, delimiter))
  return { headers, rows }
}

function detectColumnType(values: string[]): 'number' | 'boolean' | 'date' | 'text' | 'empty' {
  const nonEmpty = values.map((value) => value.trim()).filter(Boolean)
  if (nonEmpty.length === 0) {
    return 'empty'
  }

  if (nonEmpty.every((value) => /^-?\d+(?:\.\d+)?$/.test(value))) {
    return 'number'
  }

  if (nonEmpty.every((value) => /^(true|false|yes|no)$/i.test(value))) {
    return 'boolean'
  }

  if (nonEmpty.every((value) => !Number.isNaN(Date.parse(value)))) {
    return 'date'
  }

  return 'text'
}

function analyzeDelimitedDataset(filePath: string, content: string, groupBy?: string): { summary: string; raw: Record<string, unknown> } {
  const delimiter = filePath.toLowerCase().endsWith('.tsv') ? '\t' : ','
  const { headers, rows } = parseDelimitedTable(content, delimiter)
  if (headers.length === 0) {
    throw new Error('Dataset is empty or could not be parsed.')
  }

  // If groupBy is specified, perform grouped analysis
  if (groupBy) {
    const groupByIndex = headers.findIndex((h) => h.toLowerCase() === groupBy.toLowerCase())
    if (groupByIndex === -1) {
      throw new Error(`Column "${groupBy}" not found in dataset. Available columns: ${headers.join(', ')}`)
    }

    const groups: Record<string, string[][]> = {}
    for (const row of rows) {
      const groupKey = row[groupByIndex] || 'N/A'
      if (!groups[groupKey]) {
        groups[groupKey] = []
      }
      groups[groupKey].push(row)
    }

    const numericColumns = headers
      .map((header, index) => {
        const values = rows.map((row) => row[index] || '')
        const type = detectColumnType(values)
        return { name: header, index, type }
      })
      .filter((col) => col.type === 'number')

    const groupedStats: Record<string, Record<string, unknown>> = {}
    for (const [groupKey, groupRows] of Object.entries(groups)) {
      const stats: Record<string, unknown> = {
        count: groupRows.length,
        uniqueId: groupKey
      }

      for (const numCol of numericColumns) {
        const values = groupRows.map((row) => row[numCol.index] || '').filter((v) => v.trim().length > 0)
        if (values.length > 0) {
          const numeric = values.map(Number)
          const sum = numeric.reduce((a, v) => a + v, 0)
          stats[`${numCol.name}_avg`] = Number((sum / numeric.length).toFixed(2))
          stats[`${numCol.name}_min`] = Math.min(...numeric)
          stats[`${numCol.name}_max`] = Math.max(...numeric)
          stats[`${numCol.name}_sum`] = Number(sum.toFixed(2))
        }
      }

      groupedStats[groupKey] = stats
    }

    const summaryLines = [
      `Dataset: ${path.basename(filePath)} (grouped by "${groupBy}")`,
      `Total Rows: ${rows.length}`,
      `Groups: ${Object.keys(groups).length}`,
      ''
    ]

    for (const [groupKey, stats] of Object.entries(groupedStats)) {
      const lines: string[] = []
      lines.push(`${groupBy}: ${groupKey}`)
      lines.push(`  Row Count: ${stats.count}`)
      for (const [key, value] of Object.entries(stats)) {
        if (key !== 'count' && key !== 'uniqueId') {
          lines.push(`  ${key}: ${value}`)
        }
      }
      summaryLines.push(lines.join('\n'))
    }

    return {
      summary: summaryLines.join('\n'),
      raw: {
        path: filePath,
        rowCount: rows.length,
        groupByColumn: groupBy,
        groupCount: Object.keys(groups).length,
        groupedStats
      }
    }
  }

  // Original non-grouped analysis
  const columnProfiles = headers.map((header, index) => {
    const values = rows.map((row) => row[index] || '')
    const type = detectColumnType(values)
    const nonEmpty = values.filter((value) => value.trim().length > 0)
    const nullCount = values.length - nonEmpty.length
    const uniqueCount = new Set(nonEmpty).size
    const profile: Record<string, unknown> = {
      name: header,
      type,
      nullCount,
      uniqueCount
    }

    if (type === 'number') {
      const numeric = nonEmpty.map(Number)
      const sum = numeric.reduce((accumulator, value) => accumulator + value, 0)
      profile.min = Math.min(...numeric)
      profile.max = Math.max(...numeric)
      profile.avg = Number((sum / numeric.length).toFixed(2))
      profile.sum = Number(sum.toFixed(2))
    }

    return profile
  })

  const numericColumns = columnProfiles.filter((profile) => profile.type === 'number')
  const issues: string[] = []
  for (const profile of columnProfiles) {
    const nullCount = Number(profile.nullCount || 0)
    if (nullCount > 0) {
      issues.push(`${profile.name} has ${nullCount} missing values`)
    }
  }

  const preview = rows.slice(0, 3).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] || ''])))
  const summaryLines = [
    `Dataset: ${path.basename(filePath)}`,
    `Rows: ${rows.length}`,
    `Columns: ${headers.length}`,
    `Schema: ${columnProfiles.map((profile) => `${profile.name}=${profile.type}`).join(', ')}`
  ]

  if (numericColumns.length > 0) {
    summaryLines.push(
      `Numeric KPIs: ${numericColumns
        .map((profile) => `${profile.name} avg=${profile.avg} min=${profile.min} max=${profile.max}`)
        .join(' | ')}`
    )
  }

  if (issues.length > 0) {
    summaryLines.push(`Data quality: ${issues.join('; ')}`)
  }

  return {
    summary: summaryLines.join('\n'),
    raw: {
      path: filePath,
      rowCount: rows.length,
      columnCount: headers.length,
      columns: columnProfiles,
      issues,
      preview
    }
  }
}

async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolExecutionResult> {
  const startedAt = Date.now()
  const definition = TOOL_REGISTRY.find((tool) => tool.name === name)
  if (!definition) {
    throw new Error(`Unknown tool: ${name}`)
  }
  const parsedInput = definition.schema.parse(input)

  const success = (summary: string, raw: unknown, retryable = false): ToolExecutionResult => ({
    ok: true,
    name,
    summary,
    raw,
    durationMs: Date.now() - startedAt,
    retryable
  })

  switch (name) {
    case 'current_datetime': {
      const now = new Date()
      return success(
        `${now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} ${now.toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          second: '2-digit'
        })} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`,
        { iso: now.toISOString() }
      )
    }
    case 'web_search': {
      const { query, maxResults = 5 } = parsedInput as { query: string; maxResults?: number }
      const response = await withRetry(
        () =>
          withTimeout(
            runPythonJson<{ results?: Array<{ title?: string; link?: string; snippet?: string; body?: string; href?: string }>; error?: string }>(ctx, {
              operation: 'text',
              query,
              max_results: maxResults
            }),
            toolTimeoutMs,
            name
          ),
        2
      )

      if (response.error) {
        throw new Error(response.error)
      }

      const results = (response.results || [])
        .map((item) => ({
          title: item.title || 'Untitled',
          url: item.link || item.href || '',
          body: item.snippet || item.body || ''
        }))
        .filter((item) => item.url)

      return success(
        results.length
          ? results.map((item, index) => `${index + 1}. ${item.title} - ${item.url}${item.body ? `\n${item.body}` : ''}`).join('\n\n')
          : 'No search results returned.',
        results,
        true
      )
    }
    case 'top_news': {
      const { topic, maxResults = 5 } = parsedInput as { topic?: string; maxResults?: number }
      const response = await withRetry(
        () =>
          withTimeout(
            runPythonJson<{ results?: Array<{ title?: string; link?: string; date?: string; source?: string; snippet?: string }>; error?: string }>(ctx, {
              operation: 'news',
              query: topic?.trim() || 'latest news',
              max_results: maxResults
            }),
            toolTimeoutMs,
            name
          ),
        2
      )

      if (response.error) {
        throw new Error(response.error)
      }

      const items = (response.results || [])
        .map((item) => ({
          title: item.title || 'Untitled',
          link: item.link || '',
          pubDate: item.date || '',
          source: normalizeNewsSource(item.source),
          description: item.snippet || ''
        }))
        .filter((item) => item.link)
        .filter((item) => isRecentNews(item.pubDate))

      const deduped = items.filter((item, index, array) => {
        const key = item.title.trim().toLowerCase()
        return array.findIndex((candidate) => candidate.title.trim().toLowerCase() === key) === index
      })

      deduped.sort((left, right) => {
        const leftTime = parseNewsDate(left.pubDate) ?? 0
        const rightTime = parseNewsDate(right.pubDate) ?? 0
        return rightTime - leftTime
      })

      const limited = deduped.slice(0, maxResults)

      return success(
        limited.map((item, index) => `${index + 1}. ${item.title}${item.source ? ` (${item.source})` : ''}`).join('\n'),
        limited,
        true
      )
    }
    case 'search_images': {
      const { query, maxResults = 8 } = parsedInput as { query: string; maxResults?: number }
      const response = await withTimeout(
        runPythonJson<{ results?: Array<{ title?: string; original?: string; link?: string; source?: string }>; error?: string }>(ctx, {
          operation: 'images',
          query,
          max_results: maxResults
        }),
        toolTimeoutMs,
        name
      )

      if (response.error) {
        throw new Error(response.error)
      }

      const items = (response.results || []).map((item) => ({
        title: item.title || 'Untitled',
        image: item.original || '',
        url: item.link || '',
        source: item.source || ''
      }))

      return success(
        items.length ? items.map((item, index) => `${index + 1}. ${item.title}\n${item.url || item.image}`).join('\n\n') : 'No image results returned.',
        items,
        true
      )
    }
    case 'search_videos': {
      const { query, maxResults = 8 } = parsedInput as { query: string; maxResults?: number }
      const response = await withTimeout(
        runPythonJson<{ results?: Array<{ title?: string; link?: string; channel?: string; description?: string; duration?: string }>; error?: string }>(ctx, {
          operation: 'videos',
          query,
          max_results: maxResults
        }),
        toolTimeoutMs,
        name
      )

      if (response.error) {
        throw new Error(response.error)
      }

      const items = (response.results || []).map((item) => ({
        title: item.title || 'Untitled',
        url: item.link || '',
        description: item.description || '',
        publisher: item.channel || '',
        duration: item.duration || ''
      }))

      return success(
        items.length ? items.map((item, index) => `${index + 1}. ${item.title}\n${item.url}`).join('\n\n') : 'No video results returned.',
        items,
        true
      )
    }
    case 'browse_url': {
      const { url } = parsedInput as { url: string }
      const response = await withRetry(
        () => withTimeout(fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 Jarvis' } }), toolTimeoutMs, name),
        2
      )
      if (!response.ok) {
        throw new Error(`Browse failed with status ${response.status}`)
      }

      const html = await response.text()
      const extracted = extractPageText(html)
      return success([extracted.title, extracted.description, extracted.text].filter(Boolean).join('\n\n'), { url, ...extracted }, true)
    }
    case 'open_app': {
      const { target, args = [] } = parsedInput as { target: string; args?: string[] }
      const normalizedTarget = normalizeWebTarget(target)

      if (/^https?:\/\//i.test(normalizedTarget)) {
        await openExternalUrl(normalizedTarget)
        return success(`Opened URL in external browser: ${normalizedTarget}`, { target: normalizedTarget, args })
      }

      const executable = looksLikeBrowserExecutable(target) ? normalizeBrowserExecutable(target) : target
      const normalizedArgs = looksLikeBrowserExecutable(target) ? args.map(normalizeWebTarget) : args
      await startProcessAsync(executable, normalizedArgs)
      return success(`Launched application: ${executable} ${normalizedArgs.join(' ')}`.trim(), { target: executable, args: normalizedArgs })
    }
    case 'run_shell': {
      if (!ctx.config.allowShell) {
        throw new Error('Shell tool is disabled by configuration.')
      }

      const { command, cwd } = parsedInput as { command: string; cwd?: string }
      const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
      await ensureShellAllowed(command, workingDirectory)
      const result = await withTimeout(execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], workingDirectory), toolTimeoutMs, name)
      const output = [result.stdout, result.stderr].filter(Boolean).join('\n')
      return success(summarizeText(output || 'Command completed with no output.'), { cwd: workingDirectory, ...result })
    }
    case 'read_file': {
      const { path: candidate } = parsedInput as { path: string }
      const filePath = resolveSafePath(ctx.config, candidate)
      const content = await fs.readFile(filePath, 'utf8')
      return success(summarizeText(content, 3000), { path: filePath, content })
    }
    case 'write_file': {
      const { path: candidate, content } = parsedInput as { path: string; content: string }
      const filePath = resolveSafePath(ctx.config, candidate)
      await confirmFileWrite(filePath, content.length)
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      await fs.writeFile(filePath, content, 'utf8')
      return success(`Wrote ${content.length} characters to ${filePath}`, { path: filePath })
    }
    case 'list_files': {
      const { path: inputPath, depth = 2 } = parsedInput as { path?: string; depth?: number }
      const startPath = resolveSafePath(ctx.config, inputPath || ctx.config.workspaceRoot)
      const results: string[] = []

      async function walk(currentPath: string, currentDepth: number): Promise<void> {
        const entries = await fs.readdir(currentPath, { withFileTypes: true })
        for (const entry of entries) {
          const nextPath = path.join(currentPath, entry.name)
          results.push(nextPath)
          if (entry.isDirectory() && currentDepth < depth) {
            await walk(nextPath, currentDepth + 1)
          }
        }
      }

      await walk(startPath, 1)
      return success(results.slice(0, 200).join('\n'), results)
    }
    case 'analyze_dataset': {
      const { path: candidate, groupBy } = parsedInput as { path: string; groupBy?: string }
      const filePath = resolveSafePath(ctx.config, candidate)
      const content = await fs.readFile(filePath, 'utf8')
      const analyzed = analyzeDelimitedDataset(filePath, content, groupBy)
      return success(analyzed.summary, analyzed.raw)
    }
    case 'git_status': {
      const { cwd } = parsedInput as { cwd?: string }
      const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
      const result = await execFileAsync('git', ['status', '--short', '--branch'], workingDirectory).catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        if (/not a git repository/i.test(message)) {
          return { stdout: '', stderr: 'This workspace is not a git repository.' }
        }

        throw error
      })

      return success(result.stdout || result.stderr || 'Git status returned no output.', { cwd: workingDirectory, ...result })
    }
    case 'git_commit_and_push': {
      const { cwd, message, remote, branch } = parsedInput as { cwd?: string; message: string; remote?: string; branch?: string }
      const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
      const remoteName = remote || ctx.config.defaultGitRemote
      await confirmGitPush(workingDirectory, message, remoteName, branch)
      await withTimeout(execFileAsync('git', ['add', '.'], workingDirectory), toolTimeoutMs, `${name}:add`)
      const commit = await execFileAsync('git', ['commit', '-m', message], workingDirectory).catch((error) => ({
        stdout: '',
        stderr: error instanceof Error ? error.message : String(error)
      }))
      const branchName = branch || (await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], workingDirectory)).stdout.trim()
      const pushed = await withTimeout(execFileAsync('git', ['push', remoteName, branchName], workingDirectory), toolTimeoutMs, `${name}:push`)
      return success(summarizeText([commit.stdout, commit.stderr, pushed.stdout, pushed.stderr].filter(Boolean).join('\n')), { cwd: workingDirectory, branch: branchName, remote: remoteName })
    }
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}

export const TOOL_DESCRIPTIONS = TOOL_REGISTRY.map((tool) => `${tool.name}()`).join('\n')

export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolExecutionResult> {
  try {
    const result = await executeTool(name, input, ctx)
    await logToolEvent(ctx.config.workspaceRoot, result, input)
    return result
  } catch (error) {
    const failed: ToolExecutionResult = {
      ok: false,
      name,
      summary: error instanceof Error ? error.message : String(error),
      raw: { error: error instanceof Error ? error.message : String(error) },
      durationMs: 0,
      retryable: false
    }
    await logToolEvent(ctx.config.workspaceRoot, failed, input)
    throw error
  }
}
