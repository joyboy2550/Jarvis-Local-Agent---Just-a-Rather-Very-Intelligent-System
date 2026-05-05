import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { z } from 'zod'
import type { AssistantConfig } from './config'
import { confirmWithUser, openExternalUrl } from './hostBridge'

export interface ToolRunResult {
  summary: string
  raw: unknown
}

interface ToolContext {
  config: AssistantConfig
}

const searchInputSchema = z.object({
  query: z.string().min(1),
  maxResults: z.number().int().min(1).max(8).optional()
})

const browseInputSchema = z.object({
  url: z.string().url()
})

const openAppInputSchema = z.object({
  target: z.string().min(1),
  args: z.array(z.string()).optional()
})

const shellInputSchema = z.object({
  command: z.string().min(1),
  cwd: z.string().optional()
})

const readFileInputSchema = z.object({
  path: z.string().min(1)
})

const writeFileInputSchema = z.object({
  path: z.string().min(1),
  content: z.string()
})

const listFilesInputSchema = z.object({
  path: z.string().optional(),
  depth: z.number().int().min(1).max(5).optional()
})

const gitStatusInputSchema = z.object({
  cwd: z.string().optional()
})

const gitPushInputSchema = z.object({
  cwd: z.string().optional(),
  message: z.string().min(1),
  remote: z.string().optional(),
  branch: z.string().optional()
})

const topNewsInputSchema = z.object({
  topic: z.string().optional(),
  maxResults: z.number().int().min(1).max(10).optional()
})

const imageSearchInputSchema = z.object({
  query: z.string().min(1),
  maxResults: z.number().int().min(1).max(20).optional()
})

const videoSearchInputSchema = z.object({
  query: z.string().min(1),
  maxResults: z.number().int().min(1).max(20).optional()
})

async function execFileAsync(file: string, args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message))
        return
      }

      resolve({ stdout, stderr })
    })
  })
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''")
}

async function startProcessAsync(filePath: string, args: string[]): Promise<void> {
  const escapedFilePath = escapePowerShellSingleQuoted(filePath)
  const escapedArgs = args.map((arg) => `'${escapePowerShellSingleQuoted(arg)}'`).join(', ')
  const command =
    args.length > 0
      ? `Start-Process -FilePath '${escapedFilePath}' -ArgumentList @(${escapedArgs})`
      : `Start-Process -FilePath '${escapedFilePath}'`

  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', command],
      { windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || error.message))
          return
        }

        resolve()
      }
    )
  })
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

function normalizeDuckDuckGoUrl(candidate: string): string {
  if (!candidate.startsWith('//duckduckgo.com/l/?')) {
    return candidate
  }

  const url = new URL(`https:${candidate}`)
  const direct = url.searchParams.get('uddg')
  return direct || `https:${candidate}`
}

function looksLikeBrowserExecutable(target: string): boolean {
  const normalized = target.toLowerCase()
  return ['firefox', 'chrome', 'msedge', 'edge', 'brave', 'opera'].some((name) => normalized.includes(name))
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

function normalizeWebTarget(candidate: string): string {
  const trimmed = candidate.trim()
  if (!trimmed) {
    return trimmed
  }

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
          const parsed = JSON.parse(stdout) as T
          resolve(parsed)
        } catch {
          reject(new Error(`Failed to parse ddgs helper output: ${stdout || stderr}`))
        }
      }
    )

    child.stdin?.end(JSON.stringify(payload))
  })
}

function looksPotentiallyDestructiveShellCommand(command: string): boolean {
  return /\brm\b|\bdel\b|\brmdir\b|\bformat\b|\bshutdown\b|\brestart\b|\btaskkill\b|\bkill\b|\bgit\s+reset\b|\bgit\s+clean\b/i.test(
    command
  )
}

async function confirmDangerousAction(title: string, detail: string): Promise<void> {
  const confirmed = await confirmWithUser(title, detail)
  if (!confirmed) {
    throw new Error('Action cancelled by user.')
  }
}

async function webSearch(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { query, maxResults = 5 } = searchInputSchema.parse(input)
  const response = await runPythonJson<{ results?: Array<{ title?: string; href?: string; body?: string }>; error?: string }>(
    ctx,
    {
      operation: 'text',
      keywords: query,
      region: ctx.config.ddgsRegion,
      safesearch: 'moderate',
      backend: 'auto',
      max_results: maxResults,
      timeout: 20
    }
  )
  if (response.error) {
    throw new Error(response.error)
  }
  const matches = (response.results || []).map((item) => ({
    title: item.title || 'Untitled',
    url: item.href || '',
    body: item.body || ''
  })).filter((item) => item.url)

  const summary = matches.length
    ? matches.map((item, index) => `${index + 1}. ${item.title} - ${item.url}${item.body ? `\n${item.body}` : ''}`).join('\n\n')
    : 'No search results returned from DDGS.'

  return {
    summary,
    raw: matches
  }
}

async function browseUrl(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { url } = browseInputSchema.parse(input)
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 Jarvis'
    }
  })

  if (!response.ok) {
    throw new Error(`Browse failed with status ${response.status}`)
  }

  const html = await response.text()
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const metaDescriptionMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i
  )
  const stripped = summarizeText(
    decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    ),
    2000
  )
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].trim()) : ''
  const description = metaDescriptionMatch ? decodeHtmlEntities(metaDescriptionMatch[1].trim()) : ''
  const summary = [title, description, stripped].filter(Boolean).join('\n\n')

  return {
    summary,
    raw: {
      url,
      title,
      description,
      text: stripped
    }
  }
}

async function currentDateTimeTool(): Promise<ToolRunResult> {
  const now = new Date()
  const date = now.toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  })
  const time = now.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  })
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  return {
    summary: `${date} ${time} (${timezone})`,
    raw: {
      iso: now.toISOString(),
      date,
      time,
      timezone
    }
  }
}

async function topNewsTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { topic, maxResults = 5 } = topNewsInputSchema.parse(input)
  const query = topic?.trim() || 'latest news'
  const response = await runPythonJson<{ results?: Array<{ date?: string; title?: string; body?: string; url?: string; source?: string; image?: string }>; error?: string }>(
    ctx,
    {
      operation: 'news',
      keywords: query,
      region: ctx.config.ddgsRegion,
      safesearch: 'moderate',
      timelimit: 'd',
      max_results: maxResults,
      timeout: 20
    }
  )
  if (response.error) {
    throw new Error(response.error)
  }
  const items = (response.results || []).map((item) => ({
    title: item.title || 'Untitled',
    link: item.url || '',
    pubDate: item.date || '',
    source: item.source || '',
    description: item.body || '',
    image: item.image || ''
  })).filter((item) => item.title && item.link)

  return {
    summary: items
      .map((item, index) => {
        const date = item.pubDate ? ` - ${item.pubDate}` : ''
        const source = item.source ? ` (${item.source})` : ''
        return `${index + 1}. ${item.title}${source}${date}`
      })
      .join('\n'),
    raw: items
  }
}

async function imageSearchTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { query, maxResults = 8 } = imageSearchInputSchema.parse(input)
  const response = await runPythonJson<{ results?: Array<{ title?: string; image?: string; url?: string; source?: string }>; error?: string }>(
    ctx,
    {
      operation: 'images',
      keywords: query,
      region: ctx.config.ddgsRegion,
      safesearch: 'moderate',
      max_results: maxResults,
      timeout: 20
    }
  )
  if (response.error) {
    throw new Error(response.error)
  }
  const items = (response.results || []).map((item) => ({
    title: item.title || 'Untitled',
    image: item.image || '',
    url: item.url || '',
    source: item.source || ''
  })).filter((item) => item.image || item.url)

  return {
    summary: items.length
      ? items.map((item, index) => `${index + 1}. ${item.title}${item.source ? ` (${item.source})` : ''}\n${item.url || item.image}`).join('\n\n')
      : 'No image results returned from DDGS.',
    raw: items
  }
}

async function videoSearchTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { query, maxResults = 8 } = videoSearchInputSchema.parse(input)
  const response = await runPythonJson<{ results?: Array<{ title?: string; content?: string; description?: string; publisher?: string; duration?: string }>; error?: string }>(
    ctx,
    {
      operation: 'videos',
      keywords: query,
      region: ctx.config.ddgsRegion,
      safesearch: 'moderate',
      max_results: maxResults,
      timeout: 20
    }
  )
  if (response.error) {
    throw new Error(response.error)
  }
  const items = (response.results || []).map((item) => ({
    title: item.title || 'Untitled',
    url: item.content || '',
    description: item.description || '',
    publisher: item.publisher || '',
    duration: item.duration || ''
  })).filter((item) => item.url)

  return {
    summary: items.length
      ? items
          .map((item, index) => `${index + 1}. ${item.title}${item.publisher ? ` (${item.publisher})` : ''}${item.duration ? ` - ${item.duration}` : ''}\n${item.url}${item.description ? `\n${item.description}` : ''}`)
          .join('\n\n')
      : 'No video results returned from DDGS.',
    raw: items
  }
}

async function openApp(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { target, args = [] } = openAppInputSchema.parse(input)
  const normalizedTarget = normalizeWebTarget(target)

  if (/^https?:\/\//i.test(normalizedTarget)) {
    await openExternalUrl(normalizedTarget)
    return {
      summary: `Opened URL in external browser: ${normalizedTarget}`,
      raw: { target: normalizedTarget, args }
    }
  }

  const executable = looksLikeBrowserExecutable(target) ? normalizeBrowserExecutable(target) : target
  const normalizedArgs = looksLikeBrowserExecutable(target) ? args.map(normalizeWebTarget) : args

  await startProcessAsync(executable, normalizedArgs)

  return {
    summary: `Launched application: ${executable} ${normalizedArgs.join(' ')}`.trim(),
    raw: { target: executable, args: normalizedArgs }
  }
}

async function runShell(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  if (!ctx.config.allowShell) {
    throw new Error('Shell tool is disabled by configuration.')
  }

  const { command, cwd } = shellInputSchema.parse(input)
  if (looksPotentiallyDestructiveShellCommand(command)) {
    throw new Error('Potentially destructive shell commands are blocked.')
  }
  const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
  await confirmDangerousAction(
    'Allow shell command?',
    `Jarvis wants to run this shell command:\n\n${command}\n\nWorking directory:\n${workingDirectory}`
  )
  const result = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], workingDirectory)
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n')

  return {
    summary: summarizeText(output || 'Command completed with no output.'),
    raw: {
      cwd: workingDirectory,
      stdout: result.stdout,
      stderr: result.stderr
    }
  }
}

async function readFileTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const parsed = readFileInputSchema.parse(input)
  const filePath = resolveSafePath(ctx.config, parsed.path)
  const content = await fs.readFile(filePath, 'utf8')

  return {
    summary: summarizeText(content, 3000),
    raw: {
      path: filePath,
      content
    }
  }
}

async function writeFileTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const parsed = writeFileInputSchema.parse(input)
  const filePath = resolveSafePath(ctx.config, parsed.path)
  await confirmDangerousAction(
    'Allow file write?',
    `Jarvis wants to write this file:\n\n${filePath}\n\nContent length: ${parsed.content.length} characters`
  )
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, parsed.content, 'utf8')

  return {
    summary: `Wrote ${parsed.content.length} characters to ${filePath}`,
    raw: {
      path: filePath
    }
  }
}

async function listFilesTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { path: inputPath, depth = 2 } = listFilesInputSchema.parse(input)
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

  return {
    summary: results.slice(0, 200).join('\n'),
    raw: results
  }
}

async function gitStatusTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { cwd } = gitStatusInputSchema.parse(input)
  const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
  const result = await execFileAsync('git', ['status', '--short', '--branch'], workingDirectory).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    if (/not a git repository/i.test(message)) {
      return {
        stdout: '',
        stderr: 'This workspace is not a git repository.'
      }
    }

    throw error
  })

  return {
    summary: result.stdout || result.stderr || 'Git status returned no output.',
    raw: {
      cwd: workingDirectory,
      stdout: result.stdout,
      stderr: result.stderr
    }
  }
}

async function gitCommitAndPushTool(ctx: ToolContext, input: unknown): Promise<ToolRunResult> {
  const { cwd, message, remote, branch } = gitPushInputSchema.parse(input)
  const workingDirectory = cwd ? resolveSafePath(ctx.config, cwd) : ctx.config.workspaceRoot
  const remoteName = remote || ctx.config.defaultGitRemote

  await confirmDangerousAction(
    'Allow git commit and push?',
    `Jarvis wants to commit and push changes.\n\nDirectory:\n${workingDirectory}\n\nMessage:\n${message}\n\nRemote: ${remoteName}${
      branch ? `\nBranch: ${branch}` : ''
    }`
  )

  await execFileAsync('git', ['add', '.'], workingDirectory)
  const commit = await execFileAsync('git', ['commit', '-m', message], workingDirectory).catch((error) => ({
    stdout: '',
    stderr: error instanceof Error ? error.message : String(error)
  }))

  const branchName =
    branch ||
    (await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], workingDirectory)).stdout.trim()

  const pushed = await execFileAsync('git', ['push', remoteName, branchName], workingDirectory)

  return {
    summary: summarizeText([commit.stdout, commit.stderr, pushed.stdout, pushed.stderr].filter(Boolean).join('\n')),
    raw: {
      cwd: workingDirectory,
      branch: branchName,
      remote: remoteName
    }
  }
}

export const TOOL_DESCRIPTIONS = [
  'current_datetime()',
  'top_news(topic?, maxResults?)',
  'web_search(query, maxResults?)',
  'search_images(query, maxResults?)',
  'search_videos(query, maxResults?)',
  'browse_url(url)',
  'open_app(target, args?)',
  'run_shell(command, cwd?)',
  'read_file(path)',
  'write_file(path, content)',
  'list_files(path?, depth?)',
  'git_status(cwd?)',
  'git_commit_and_push(cwd?, message, remote?, branch?)'
].join('\n')

export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolRunResult> {
  switch (name) {
    case 'current_datetime':
      return currentDateTimeTool()
    case 'top_news':
      return topNewsTool(ctx, input)
    case 'web_search':
      return webSearch(ctx, input)
    case 'search_images':
      return imageSearchTool(ctx, input)
    case 'search_videos':
      return videoSearchTool(ctx, input)
    case 'browse_url':
      return browseUrl(ctx, input)
    case 'open_app':
      return openApp(ctx, input)
    case 'run_shell':
      return runShell(ctx, input)
    case 'read_file':
      return readFileTool(ctx, input)
    case 'write_file':
      return writeFileTool(ctx, input)
    case 'list_files':
      return listFilesTool(ctx, input)
    case 'git_status':
      return gitStatusTool(ctx, input)
    case 'git_commit_and_push':
      return gitCommitAndPushTool(ctx, input)
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}
