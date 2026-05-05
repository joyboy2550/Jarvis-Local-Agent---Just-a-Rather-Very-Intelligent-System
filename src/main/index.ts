import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadAssistantConfig } from './assistant/config'
import { inspectAssistantHealth } from './assistant/health'
import { JarvisAgent } from './assistant/jarvisAgent'
import { synthesizeWithPiper } from './assistant/tts'
import { TOOL_REGISTRY } from './assistant/tools/registry'
import { ImportStore } from './services/importStore'
import { SchedulerService } from './services/scheduler'
import { SessionStore } from './services/sessionStore'
import { TaskManager } from './services/taskManager'
import { WorkspaceWatcher } from './services/workspaceWatcher'
import type {
  AssistantConfigView,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatSessionSummary,
  ChatStreamEvent
} from '../shared/contracts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const config = loadAssistantConfig()
const agent = new JarvisAgent(config)
const sessionStore = new SessionStore(config.workspaceRoot, config.pythonExe)
const importStore = new ImportStore(config.workspaceRoot, config.pythonExe)
const workspaceWatcher = new WorkspaceWatcher(config.workspaceRoot)

async function runPrompt(prompt: string, sessionId?: string): Promise<string> {
  const activeSessionId = sessionId || (await ensureSession()).id
  const requestId = randomUUID()
  const reply = await agent.reply(requestId, prompt, activeSessionId)
  const now = new Date().toISOString()
  await sessionStore.appendMessages(activeSessionId, [
    {
      id: randomUUID(),
      role: 'user',
      content: prompt,
      createdAt: now
    },
    {
      id: randomUUID(),
      role: 'assistant',
      content: reply.text,
      createdAt: new Date().toISOString(),
      model: reply.model
    }
  ])
  await taskManager.recordChatExchange(prompt, reply.text, activeSessionId, reply.model)
  return reply.text
}

const taskManager = new TaskManager(config.workspaceRoot, config.pythonExe, async (prompt, sessionId) => runPrompt(prompt, sessionId))
const scheduler = new SchedulerService(config.workspaceRoot, async (prompt, sessionId) => {
  const title = `Scheduled: ${prompt.slice(0, 32)}`
  await taskManager.createTask(title, prompt, sessionId, 2)
})

function formatChatError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/ECONNREFUSED.*127\.0\.0\.1:11434|fetch failed/i.test(message)) {
    return [
      `I couldn't reach Ollama at ${config.ollamaBaseUrl}.`,
      `Start Ollama, then make sure the model "${config.ollamaModel}" is installed.`,
      'Example: ollama serve',
      `Then, if needed: ollama pull ${config.ollamaModel}`
    ].join('\n')
  }

  return message
}

async function ensureSession(sessionId?: string): Promise<ChatSessionSummary> {
  if (sessionId) {
    const existing = await sessionStore.getSession(sessionId)
    if (existing) {
      agent.hydrateSession(
        sessionId,
        existing.messages
          .filter((message) => message.role === 'user' || message.role === 'assistant')
          .map((message) => ({ role: message.role, content: message.content }))
      )
      return {
        id: existing.id,
        title: existing.title,
        updatedAt: existing.updatedAt,
        messageCount: existing.messageCount
      }
    }
  }

  return sessionStore.createSession()
}

function getConfigView(): AssistantConfigView {
  return {
    ollamaBaseUrl: config.ollamaBaseUrl,
    ollamaModel: config.ollamaModel,
    hasPiper: Boolean(config.pythonExe && config.piperVoiceModel),
    sttMode: config.whisperApiUrl ? 'whisper-api' : 'browser',
    workspaceRoot: config.workspaceRoot,
    allowShell: config.allowShell,
    pythonExe: config.pythonExe,
    piperVoiceModel: config.piperVoiceModel,
    availableTools: TOOL_REGISTRY.map((tool) => tool.name)
  }
}

async function resetJarvisState(): Promise<void> {
  await scheduler.stop()
  await Promise.all([
    sessionStore.reset(),
    taskManager.reset(),
    scheduler.reset(),
    importStore.reset()
  ])
  workspaceWatcher.reset()
  await agent.reset()

  const stateRoot = path.join(config.workspaceRoot, '.jarvis', 'state')
  try {
    await fs.rm(stateRoot, { recursive: true, force: true })
  } catch {
    // Ignore missing state directory.
  }

  await scheduler.start()
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 1160,
    minHeight: 760,
    backgroundColor: '#0d1a16',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false
    }
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('Renderer failed to load:', errorCode, errorDescription)
  })

  win.webContents.on('console-message', (event) => {
    console.log(`[renderer:${event.level}] ${event.message} (${event.sourceId}:${event.line})`)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  if (!app.isPackaged) {
    win.webContents.openDevTools({ mode: 'detach' })
  }
}

app.whenReady().then(async () => {
  workspaceWatcher.start()
  await scheduler.start()

  ipcMain.handle('jarvis:chat', async (_event, payload: ChatRequest): Promise<ChatResponse> => {
    const requestId = payload.requestId || randomUUID()
    const session = await ensureSession(payload.sessionId)
    const sendStreamEvent = (streamEvent: Omit<ChatStreamEvent, 'requestId'>) => {
      _event.sender.send('jarvis:chat-stream', {
        requestId,
        ...streamEvent
      } satisfies ChatStreamEvent)
    }

    try {
      sendStreamEvent({ type: 'start' })
      const reply = await agent.reply(requestId, payload.message, session.id, {
        onToken: (token) => sendStreamEvent({ type: 'delta', text: token }),
        onToolEvent: (toolEvent) => sendStreamEvent({ type: 'tool', toolEvent })
      })
      let audioUrl: string | null = null

      if (payload.speakReply) {
        try {
          audioUrl = await synthesizeWithPiper(
            config.pythonExe,
            config.piperVoiceModel,
            config.piperVoiceConfig,
            config.workspaceRoot,
            reply.text
          )
        } catch (error) {
          console.error('Piper synthesis failed:', error)
        }
      }

      const messages: ChatMessage[] = [
        {
          id: randomUUID(),
          role: 'user',
          content: payload.message,
          createdAt: new Date().toISOString()
        },
        {
          id: randomUUID(),
          role: 'assistant',
          content: reply.text,
          createdAt: new Date().toISOString(),
          model: reply.model
        }
      ]
      await sessionStore.appendMessages(session.id, messages)
      sendStreamEvent({ type: 'complete', text: reply.text })

      return {
        requestId,
        sessionId: session.id,
        text: reply.text,
        model: reply.model,
        audioUrl,
        toolEvents: reply.toolEvents
      }
    } catch (error) {
      console.error("Error occurred in handler for 'jarvis:chat':", error)
      const message = formatChatError(error)
      sendStreamEvent({ type: 'error', error: message })
      return {
        requestId,
        sessionId: session.id,
        text: message,
        model: 'error',
        audioUrl: null,
        toolEvents: []
      }
    }
  })

  ipcMain.handle('jarvis:speak', async (_event, text: string) => {
    return synthesizeWithPiper(
      config.pythonExe,
      config.piperVoiceModel,
      config.piperVoiceConfig,
      config.workspaceRoot,
      text
    )
  })

  ipcMain.handle('jarvis:config', async () => getConfigView())
  ipcMain.handle('jarvis:health', async () => inspectAssistantHealth(config))
  ipcMain.handle('jarvis:sessions:list', async () => sessionStore.listSessions())
  ipcMain.handle('jarvis:sessions:get', async (_event, sessionId: string) => sessionStore.getSession(sessionId))
  ipcMain.handle('jarvis:sessions:create', async (_event, title?: string) => sessionStore.createSession(title))
  ipcMain.handle('jarvis:tasks:list', async () => taskManager.listTasks())
  ipcMain.handle('jarvis:tasks:run', async (_event, title: string, prompt: string, sessionId?: string, maxAttempts?: number) =>
    taskManager.createTask(title, prompt, sessionId, maxAttempts)
  )
  ipcMain.handle('jarvis:schedules:list', async () => scheduler.listSchedules())
  ipcMain.handle('jarvis:schedules:create', async (_event, name: string, prompt: string, intervalMinutes: number, sessionId?: string) => {
    const session = await ensureSession(sessionId)
    return scheduler.createSchedule(name, prompt, intervalMinutes, session.id)
  })
  ipcMain.handle('jarvis:schedules:toggle', async (_event, scheduleId: string, enabled: boolean) =>
    scheduler.toggleSchedule(scheduleId, enabled)
  )
  ipcMain.handle('jarvis:imports:list', async () => importStore.listFiles())
  ipcMain.handle('jarvis:imports:pick', async () => {
    const browserWindow = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(browserWindow ?? null, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Data and docs', extensions: ['csv', 'tsv', 'pdf', 'json', 'txt', 'md', 'png', 'jpg', 'jpeg'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return []
    }

    return importStore.importFiles(result.filePaths)
  })
  ipcMain.handle('jarvis:workspace-events', async () => workspaceWatcher.listEvents())
  ipcMain.handle('jarvis:reset-all', async () => {
    await resetJarvisState()
  })

  ipcMain.handle('jarvis:transcribe-audio', async (_event, payload: string, mimeType: string) => {
    if (!config.whisperApiUrl) {
      throw new Error('WHISPER_API_URL is not configured. Use browser speech recognition instead.')
    }

    const blob = new Blob([Buffer.from(payload, 'base64')], { type: mimeType })
    const form = new FormData()
    form.set('file', blob, `audio.${mimeType.split('/')[1] || 'webm'}`)
    form.set('model', config.whisperModel)

    const response = await fetch(config.whisperApiUrl, {
      method: 'POST',
      body: form
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Transcription failed: ${response.status} ${text}`)
    }

    const data = (await response.json()) as { text?: string }
    return data.text || ''
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', async () => {
  workspaceWatcher.stop()
  await scheduler.stop()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
