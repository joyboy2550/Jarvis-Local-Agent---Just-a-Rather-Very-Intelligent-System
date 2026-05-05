import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

import { loadAssistantConfig } from '../src/main/assistant/config'
import { JarvisAgent } from '../src/main/assistant/jarvisAgent'
import { inspectAssistantHealth } from '../src/main/assistant/health'
import { synthesizeWithPiper } from '../src/main/assistant/tts'
import { SessionStore } from '../src/main/services/sessionStore'
import { TaskManager } from '../src/main/services/taskManager'
import { ImportStore } from '../src/main/services/importStore'
import type { ChatMessage } from '../src/shared/contracts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(__dirname, '..')

process.chdir(workspaceRoot)
dotenv.config({ path: path.join(workspaceRoot, '.env') })

const config = loadAssistantConfig()
const agent = new JarvisAgent(config)
const sessionStore = new SessionStore(config.workspaceRoot, config.pythonExe)
const importStore = new ImportStore(config.workspaceRoot, config.pythonExe)
const taskManager = new TaskManager(config.workspaceRoot, config.pythonExe, async (prompt, sessionId) => {
  const requestId = randomUUID()
  const reply = await agent.reply(requestId, prompt, sessionId || WEB_SESSION_ID)
  return reply.text
})

const DEFAULT_PORT = Number(process.env.PORT || 8000)
const HOST = process.env.HOST || '127.0.0.1'
const WEB_SESSION_ID = 'jarvis-web-session'

let actualListenPort = DEFAULT_PORT

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  }
}

function writeJson(response: http.ServerResponse, statusCode: number, payload: unknown) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders()
  })
  response.end(JSON.stringify(payload))
}

function writeText(response: http.ServerResponse, statusCode: number, text: string) {
  response.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    ...corsHeaders()
  })
  response.end(text)
}

async function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(chunk as Buffer)
  }

  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) {
    return {}
  }

  return JSON.parse(raw) as Record<string, unknown>
}

async function ensureSession(sessionId?: string): Promise<string> {
  if (sessionId) {
    const existing = await sessionStore.getSession(sessionId)
    if (existing) {
      agent.hydrateSession(
        sessionId,
        existing.messages
          .filter((message) => message.role === 'user' || message.role === 'assistant')
          .map((message) => ({ role: message.role, content: message.content }))
      )
      return sessionId
    }
  }

  const created = await sessionStore.createSession()
  return created.id
}

function formatChatError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/ECONNREFUSED.*127\.0\.0\.1:11434|fetch failed/i.test(message)) {
    return [
      `Could not reach Ollama at ${config.ollamaBaseUrl}.`,
      `Start Ollama and ensure required models are installed (see .env: OLLAMA_MODEL, etc.).`,
      'Example: ollama serve',
      `Then: ollama pull ${config.ollamaModel}`
    ].join('\n')
  }

  return message
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || `${HOST}:${actualListenPort}`}`)

  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders())
    response.end()
    return
  }

  try {
    if (request.method === 'GET' && url.pathname === '/health') {
      const assistant = await inspectAssistantHealth(config)
      writeJson(response, 200, {
        status: 'ok',
        service: 'jarvis-assistant-api',
        assistant
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/sessions') {
      const sessions = await sessionStore.listSessions()
      writeJson(response, 200, { sessions })
      return
    }

    if (request.method === 'GET' && url.pathname.startsWith('/sessions/')) {
      const sessionId = decodeURIComponent(url.pathname.slice('/sessions/'.length))
      const session = await sessionStore.getSession(sessionId)
      writeJson(response, session ? 200 : 404, session ? { session } : { error: 'Session not found.' })
      return
    }

    if (request.method === 'GET' && url.pathname === '/tasks') {
      const tasks = await taskManager.listTasks()
      writeJson(response, 200, { tasks })
      return
    }

    if (request.method === 'GET' && url.pathname === '/imports') {
      const files = await importStore.listFiles()
      writeJson(response, 200, { files })
      return
    }

    if (request.method === 'POST' && url.pathname === '/chat') {
      const body = await readJsonBody(request)
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      const requestedSessionId =
        typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : WEB_SESSION_ID

      if (!message) {
        writeJson(response, 400, { error: 'Missing "message" in request body.' })
        return
      }

      const requestId = randomUUID()
      try {
        const sessionId = await ensureSession(requestedSessionId)
        const reply = await agent.reply(requestId, message, sessionId)
        const now = new Date().toISOString()
        const messages: ChatMessage[] = [
          {
            id: randomUUID(),
            role: 'user',
            content: message,
            createdAt: now
          },
          {
            id: randomUUID(),
            role: 'assistant',
            content: reply.text,
            createdAt: new Date().toISOString(),
            model: reply.model
          }
        ]
        await sessionStore.appendMessages(sessionId, messages)
        await taskManager.recordChatExchange(message, reply.text, sessionId, reply.model)
        writeJson(response, 200, {
          response: reply.text,
          toolEvents: reply.toolEvents,
          sessionId,
          model: reply.model
        })
      } catch (error) {
        writeJson(response, 200, {
          response: formatChatError(error),
          toolEvents: []
        })
      }
      return
    }

    if (request.method === 'POST' && url.pathname === '/tts') {
      const body = await readJsonBody(request)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) {
        writeJson(response, 400, { error: 'Missing "text" in request body.' })
        return
      }

      const dataUrl = await synthesizeWithPiper(
        config.pythonExe,
        config.piperVoiceModel,
        config.piperVoiceConfig,
        config.workspaceRoot,
        text
      )

      if (!dataUrl) {
        writeText(response, 501, 'TTS is not configured (set PYTHON_EXE and PIPER_VOICE_MODEL in .env).')
        return
      }

      const match = /^data:audio\/wav;base64,(.+)$/i.exec(dataUrl)
      if (!match) {
        writeText(response, 500, 'Unexpected TTS output format.')
        return
      }

      const buf = Buffer.from(match[1], 'base64')
      response.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': buf.length,
        ...corsHeaders()
      })
      response.end(buf)
      return
    }

    writeJson(response, 404, { error: 'Not found.' })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    writeJson(response, 500, { error: message })
  }
})

async function listenWithPortFallback(): Promise<number> {
  let port = DEFAULT_PORT
  const maxPort = DEFAULT_PORT + 40

  while (port <= maxPort) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onErr = (err: NodeJS.ErrnoException) => {
          server.off('error', onErr)
          reject(err)
        }
        server.once('error', onErr)
        server.listen(port, HOST, () => {
          server.off('error', onErr)
          resolve()
        })
      })
      return port
    } catch (error) {
      const err = error as NodeJS.ErrnoException
      if (err.code === 'EADDRINUSE') {
        console.warn(`[jarvis-api] Port ${port} in use, trying ${port + 1}...`)
        port += 1
        continue
      }
      throw error
    }
  }

  throw new Error(`No free port between ${DEFAULT_PORT} and ${maxPort}`)
}

async function main(): Promise<void> {
  actualListenPort = await listenWithPortFallback()

  const jarvisDir = path.join(workspaceRoot, '.jarvis')
  await fs.mkdir(jarvisDir, { recursive: true })
  await fs.writeFile(path.join(jarvisDir, 'listen-port'), String(actualListenPort), 'utf8')

  console.log(`Jarvis assistant API (full agent) listening on http://${HOST}:${actualListenPort}`)
  if (actualListenPort !== DEFAULT_PORT) {
    console.warn(
      `\n[jarvis-api] Default port ${DEFAULT_PORT} was busy; using ${actualListenPort}.\n` +
        `  The Vite dev UI will scan for jarvis-assistant-api, or set Settings → API base URL → http://${HOST}:${actualListenPort}\n`
    )
  }
  console.log(
    `Ollama models: main=${config.ollamaModel} light=${config.ollamaLightModel} classifier=${config.ollamaClassifierModel} embed=${config.ollamaEmbedModel}`
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
