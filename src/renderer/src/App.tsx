import { useEffect, useRef, useState, type ReactNode } from 'react'

type PanelId = 'chat' | 'history' | 'tasks' | 'files' | 'system' | 'settings'
type MessageRole = 'user' | 'assistant'
type TaskStatus = 'running' | 'done' | 'failed'

type Message = {
  id: string
  role: MessageRole
  content: string
  createdAt: string
  model?: string
}

type ChatApiResponse = {
  response?: string
  sessionId?: string
  model?: string
}

type SessionMessage = {
  id: string
  role: MessageRole
  content: string
  createdAt: string
  model?: string
}

type SessionSummary = {
  id: string
  title: string
  updatedAt: string
  messageCount: number
}

type SessionDetailResponse = {
  session?: {
    id: string
    messages: SessionMessage[]
  }
}

type SessionsResponse = {
  sessions?: SessionSummary[]
}

type TaskApiRecord = {
  id: string
  title: string
  status: string
  updatedAt: string
  createdAt: string
  output?: string
  input?: {
    prompt?: string
  }
}

type TasksResponse = {
  tasks?: TaskApiRecord[]
}

type TaskItem = {
  id: string
  command: string
  status: TaskStatus
  responsePreview: string
  createdAt: string
}

type ImportedFile = {
  id: string
  name: string
  size: number
  type: string
  uploadedAt: string
  preview: string
}

type SettingsState = {
  apiBaseUrl: string
  autoSpeak: boolean
  persistData: boolean
}

type ApiHealth = {
  status?: string
  service?: string
  assistant?: {
    items?: Array<{ key: string; label: string; ok: boolean; detail: string }>
  }
}

const DEV_ASSISTANT_PORT_MIN = 8000
const DEV_ASSISTANT_PORT_MAX = 8020

async function findJarvisAssistantBaseUrl(): Promise<string | null> {
  for (let p = DEV_ASSISTANT_PORT_MIN; p <= DEV_ASSISTANT_PORT_MAX; p += 1) {
    const base = `http://127.0.0.1:${p}`
    try {
      const response = await fetch(`${base}/health`)
      if (!response.ok) {
        continue
      }
      const data = (await response.json()) as ApiHealth
      if (data.service === 'jarvis-assistant-api' && data.status === 'ok') {
        return base
      }
    } catch {
      continue
    }
  }
  return null
}

type BackendState = 'checking' | 'online' | 'offline'

type SpeechRecognitionResultLike = {
  transcript: string
}

type SpeechRecognitionEventLike = {
  results: ArrayLike<ArrayLike<SpeechRecognitionResultLike>>
}

type SpeechRecognitionErrorEventLike = {
  error: string
}

type SpeechRecognitionInstance = {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance

const STORAGE_KEYS = {
  messages: 'jarvis-web/messages',
  tasks: 'jarvis-web/tasks',
  files: 'jarvis-web/files',
  settings: 'jarvis-web/settings',
  panel: 'jarvis-web/panel',
  sessionId: 'jarvis-web/session-id'
}

const DEFAULT_API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
const WELCOME_MESSAGE = 'ONLINE AND READY.\nHOW CAN I ASSIST YOU TODAY?'

const navItems: Array<{ id: PanelId; label: string; glyph: string }> = [
  { id: 'chat', label: 'Chat', glyph: 'C' },
  { id: 'history', label: 'History', glyph: 'H' },
  { id: 'tasks', label: 'Tasks', glyph: 'T' },
  { id: 'files', label: 'Files', glyph: 'F' },
  { id: 'system', label: 'System', glyph: 'S' },
  { id: 'settings', label: 'Settings', glyph: 'X' }
]

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function createMessage(role: MessageRole, content: string): Message {
  return {
    id: makeId(),
    role,
    content,
    createdAt: new Date().toISOString()
  }
}

function normalizeStoredMessages(messages: Message[]): Message[] {
  return messages.filter((message, index) => {
    const normalized = message.content.replace(/^>\s*/, '').trim()
    if (message.role !== 'assistant' || normalized !== WELCOME_MESSAGE) {
      return true
    }

    return index !== 0
  })
}

function loadStoredArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T[]) : fallback
  } catch {
    return fallback
  }
}

function loadStoredSettings(): SettingsState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.settings)
    if (!raw) {
      return {
        apiBaseUrl: DEFAULT_API_BASE_URL,
        autoSpeak: false,
        persistData: true
      }
    }

    return {
      apiBaseUrl: DEFAULT_API_BASE_URL,
      autoSpeak: false,
      persistData: true,
      ...(JSON.parse(raw) as Partial<SettingsState>)
    }
  } catch {
    return {
      apiBaseUrl: DEFAULT_API_BASE_URL,
      autoSpeak: false,
      persistData: true
    }
  }
}

function formatTime(value: string): string {
  const date = new Date(value)
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date)
}

function formatDayStamp(date: Date): string {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(date).toUpperCase()
  const time = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(date)
  const stamp = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric'
  }).format(date)
  return `${day}  ${time}  ${stamp.toUpperCase()}`
}

function truncateText(value: string, max = 220): string {
  const collapsed = value.replace(/\s+/g, ' ').trim()
  return collapsed.length > max ? `${collapsed.slice(0, max)}...` : collapsed
}

function extractSpeechText(value: string): string {
  const markdownLinks = Array.from(value.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g))
    .map((match) => match[1].trim())
    .filter(Boolean)

  if (markdownLinks.length > 0) {
    return markdownLinks.join('. ')
  }

  const headlineLines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\d+\.\s+/.test(line))
    .map((line) => line.replace(/^\d+\.\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').trim())
    .filter(Boolean)

  if (headlineLines.length > 0) {
    return headlineLines.join('. ')
  }

  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^time:/i.test(line) && !/^latest headlines/i.test(line))
    .join('. ')
}

function renderMessageContent(content: string): ReactNode[] {
  const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g

  return content.split(/\r?\n/).map((line, lineIndex) => {
    const parts: ReactNode[] = []
    let lastIndex = 0

    for (const match of line.matchAll(linkPattern)) {
      const matchIndex = match.index ?? 0
      const [fullMatch, label, href] = match

      if (matchIndex > lastIndex) {
        parts.push(<span key={`text-${lineIndex}-${lastIndex}`}>{line.slice(lastIndex, matchIndex)}</span>)
      }

      parts.push(
        <a
          key={`link-${lineIndex}-${matchIndex}`}
          className="news-link"
          href={href}
          target="_blank"
          rel="noreferrer"
        >
          {label}
        </a>
      )

      lastIndex = matchIndex + fullMatch.length
    }

    if (lastIndex < line.length) {
      parts.push(<span key={`tail-${lineIndex}-${lastIndex}`}>{line.slice(lastIndex)}</span>)
    }

    if (parts.length === 0) {
      parts.push(<span key={`empty-${lineIndex}`}>{line}</span>)
    }

    return (
      <span className="message-line" key={`line-${lineIndex}`}>
        {parts}
      </span>
    )
  })
}

function formatBackendError(reason: unknown, apiBaseUrl: string): string {
  const message = reason instanceof Error ? reason.message : String(reason)
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return `Backend unreachable at ${apiBaseUrl}. Start the Jarvis assistant API (\`npm run dev\` or \`npm run dev:api\`) and try again.`
  }

  return message
}

function buildOfflineReply(message: string, apiBaseUrl: string): string {
  return [
    'The UI is working, but the Jarvis backend is not running.',
    `Expected backend: ${apiBaseUrl}`,
    '',
    `Your message was: "${message}"`,
    '',
    'The site expects the full Jarvis assistant HTTP API (`/health`, `/chat`, `/tts`).',
    'Start it with `npm run dev` or `npm run dev:api`, then refresh the page.'
  ].join('\n')
}

async function readFilePreview(file: File): Promise<string> {
  const textualType = file.type.startsWith('text/') || /json|csv|xml/.test(file.type) || /\.(txt|md|json|csv|tsv)$/i.test(file.name)
  if (!textualType) {
    return `Binary file: ${file.name}`
  }

  const text = await file.text()
  return truncateText(text, 600)
}

export default function App() {
  const [now, setNow] = useState(() => new Date())
  const [activePanel, setActivePanel] = useState<PanelId>('chat')
  const [messages, setMessages] = useState<Message[]>([])
  const [tasks, setTasks] = useState<TaskItem[]>(() => loadStoredArray<TaskItem>(STORAGE_KEYS.tasks, []))
  const [files, setFiles] = useState<ImportedFile[]>(() => loadStoredArray<ImportedFile>(STORAGE_KEYS.files, []))
  const [settings, setSettings] = useState<SettingsState>(() => loadStoredSettings())
  const [sessionId, setSessionId] = useState('')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [systemChecks, setSystemChecks] = useState<Array<{ label: string; detail: string; ok: boolean }>>([])
  const [input, setInput] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('CHECKING')
  const [apiReady, setApiReady] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [backendState, setBackendState] = useState<BackendState>('checking')
  const [lastHealthCheck, setLastHealthCheck] = useState<string>('')
  const [lastRoundtripMs, setLastRoundtripMs] = useState<number | null>(null)
  const [settingsSavedAt, setSettingsSavedAt] = useState('')
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    window.localStorage.removeItem(STORAGE_KEYS.panel)
    window.localStorage.removeItem(STORAGE_KEYS.messages)
    window.localStorage.removeItem(STORAGE_KEYS.sessionId)
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    void checkHealth()

    return () => {
      recognitionRef.current?.stop()
      audioRef.current?.pause()
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current)
      }
    }
  }, [settings.apiBaseUrl])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, isBusy])

  useEffect(() => {
    if (!settings.persistData) {
      return
    }

    window.localStorage.setItem(STORAGE_KEYS.messages, JSON.stringify(messages))
  }, [messages, settings.persistData])

  useEffect(() => {
    if (!settings.persistData) {
      return
    }

    window.localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(tasks))
  }, [tasks, settings.persistData])

  useEffect(() => {
    if (!settings.persistData) {
      return
    }

    window.localStorage.setItem(STORAGE_KEYS.files, JSON.stringify(files))
  }, [files, settings.persistData])

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings))
  }, [settings])

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEYS.panel, activePanel)
  }, [activePanel])

  useEffect(() => {
    if (!sessionId) {
      return
    }

    window.localStorage.setItem(STORAGE_KEYS.sessionId, sessionId)
  }, [sessionId])

  async function loadSessionMessages(targetSessionId: string): Promise<void> {
    if (!targetSessionId) {
      return
    }

    const response = await fetch(`${settings.apiBaseUrl}/sessions/${encodeURIComponent(targetSessionId)}`)
    if (!response.ok) {
      return
    }

    const data = (await response.json()) as SessionDetailResponse
    const remoteMessages = (data.session?.messages || []).map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content.startsWith('>') ? message.content : `> ${message.content}`,
      createdAt: message.createdAt,
      model: message.model
    }))
    setMessages(normalizeStoredMessages(remoteMessages))
  }

  async function loadSessions(): Promise<void> {
    const response = await fetch(`${settings.apiBaseUrl}/sessions`)
    if (!response.ok) {
      return
    }

    const data = (await response.json()) as SessionsResponse
    setSessions(data.sessions || [])
  }

  async function loadPersistedTasks(): Promise<void> {
    const response = await fetch(`${settings.apiBaseUrl}/tasks`)
    if (!response.ok) {
      return
    }

    const data = (await response.json()) as TasksResponse
    const nextTasks: TaskItem[] = (data.tasks || []).map((task) => ({
      id: task.id,
      command: task.input?.prompt || task.title,
      status: task.status === 'completed' ? 'done' : task.status === 'failed' ? 'failed' : 'running',
      responsePreview: truncateText(task.output || '', 140) || 'No output recorded.',
      createdAt: task.updatedAt || task.createdAt
    }))
    setTasks(nextTasks)
  }

  async function hydrateBackendState(targetSessionId?: string): Promise<void> {
    await loadSessions()
    await loadPersistedTasks()
    if (targetSessionId) {
      await loadSessionMessages(targetSessionId)
    }
  }

  async function checkHealth(silent = false, apiBaseUrlOverride?: string): Promise<void> {
    const apiBaseUrl = apiBaseUrlOverride ?? settings.apiBaseUrl
    const startedAt = performance.now()
    setBackendState('checking')

    try {
      const response = await fetch(`${apiBaseUrl}/health`)
      if (!response.ok) {
        throw new Error(`Backend check failed with ${response.status}`)
      }

      const data = (await response.json()) as ApiHealth
      if (data.service !== 'jarvis-assistant-api') {
        throw new Error(
          `Wrong API on ${apiBaseUrl} (${data.service ?? 'unknown'}). Another program may be using this port — stop it or pick the correct URL in Settings.`
        )
      }

      const elapsed = Math.round(performance.now() - startedAt)
      setApiReady(data.status === 'ok')
      setBackendState(data.status === 'ok' ? 'online' : 'offline')
      setStatus(data.status === 'ok' ? 'ONLINE' : 'DEGRADED')
      setLastRoundtripMs(elapsed)
      setLastHealthCheck(new Date().toISOString())
      setSystemChecks(
        (data.assistant?.items || []).map((item) => ({
          label: item.label,
          detail: item.detail,
          ok: item.ok
        }))
      )
      if (data.status === 'ok' && activePanel === 'system') {
        setActivePanel('chat')
      }
      await hydrateBackendState(sessionId)
      if (!silent) {
        setError('')
      }
    } catch (reason) {
      if (import.meta.env.DEV && apiBaseUrlOverride === undefined) {
        const discovered = await findJarvisAssistantBaseUrl()
        if (discovered && discovered !== apiBaseUrl) {
          setSettings((current) => ({ ...current, apiBaseUrl: discovered }))
          await checkHealth(silent, discovered)
          return
        }
      }

      setApiReady(false)
      setBackendState('offline')
      setStatus('OFFLINE')
      setSystemChecks([])
      setLastRoundtripMs(null)
      setLastHealthCheck(new Date().toISOString())
      if (!silent) {
        setActivePanel('system')
      }
      if (!silent) {
        setError(formatBackendError(reason, apiBaseUrl))
      }
    }
  }

  async function playSpeech(text: string): Promise<void> {
    stopSpeech()

    const response = await fetch(`${settings.apiBaseUrl}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    })

    if (!response.ok) {
      const details = await response.text()
      throw new Error(`Voice reply failed: ${details}`)
    }

    const blob = await response.blob()
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
    }

    audioUrlRef.current = URL.createObjectURL(blob)
    const audio = new Audio(audioUrlRef.current)
    audioRef.current = audio
    audio.onended = () => {
      setIsSpeaking(false)
      if (!isBusy) {
        setStatus(apiReady ? 'READY' : 'OFFLINE')
      }
    }
    audio.onerror = () => {
      setIsSpeaking(false)
      setStatus('FAILED')
    }
    setIsSpeaking(true)
    await audio.play()
  }

  function stopSpeech(): void {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
    setIsSpeaking(false)
    if (!isBusy) {
      setStatus(apiReady ? 'READY' : 'OFFLINE')
    }
  }

  async function setAutoSpeakEnabled(enabled: boolean): Promise<void> {
    if (!enabled) {
      stopSpeech()
      setSettings((current) => ({ ...current, autoSpeak: false }))
      return
    }

    setSettings((current) => ({ ...current, autoSpeak: true }))
    const latestAssistantMessage = [...messages].reverse().find((message) => message.role === 'assistant')
    if (!latestAssistantMessage) {
      return
    }

    try {
      setStatus('SPEAKING')
      await playSpeech(extractSpeechText(latestAssistantMessage.content))
    } catch (voiceError) {
      setStatus('FAILED')
      setError(voiceError instanceof Error ? voiceError.message : String(voiceError))
    }
  }

  async function sendMessage(rawMessage: string): Promise<void> {
    const trimmed = rawMessage.trim()
    if (!trimmed || isBusy) {
      return
    }

    const userMessage = createMessage('user', `> ${trimmed}`)
    const pendingAssistantId = makeId()
    const pendingTaskId = makeId()
    const pendingTimestamp = new Date().toISOString()

    setIsBusy(true)
    setActivePanel('chat')
    setError('')
    setStatus('THINKING')
    setInput('')
    setMessages((current) => [
      ...current,
      userMessage,
      {
        id: pendingAssistantId,
        role: 'assistant',
        content: '> Working...',
        createdAt: pendingTimestamp
      }
    ])
    setTasks((current) => [
      {
        id: pendingTaskId,
        command: trimmed,
        status: 'running',
        responsePreview: 'Waiting for response...',
        createdAt: pendingTimestamp
      },
      ...current
    ])

    try {
      if (!apiReady) {
        const reply = buildOfflineReply(trimmed, settings.apiBaseUrl)
        setMessages((current) =>
          current.map((message) =>
            message.id === pendingAssistantId
              ? { ...message, content: `> ${reply}` }
              : message
          )
        )
        setTasks((current) =>
          current.map((task) =>
            task.id === pendingTaskId
              ? { ...task, status: 'failed', responsePreview: 'Backend offline. Showing local fallback message.' }
              : task
          )
        )
        setActivePanel('system')
        setStatus('OFFLINE')
        setError(`Backend offline at ${settings.apiBaseUrl}. Showing a local fallback message instead.`)
        return
      }

      const startedAt = performance.now()
      const response = await fetch(`${settings.apiBaseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, sessionId: sessionId || undefined })
      })

      if (!response.ok) {
        const details = await response.text()
        throw new Error(`Chat failed: ${details}`)
      }

      const data = (await response.json()) as ChatApiResponse
      const reply = data.response?.trim() || 'No reply returned.'
      if (data.sessionId) {
        setSessionId(data.sessionId)
      }
      const elapsed = Math.round(performance.now() - startedAt)

      setMessages((current) =>
        current.map((message) =>
          message.id === pendingAssistantId
            ? { ...message, content: `> ${reply}`, model: data.model }
            : message
        )
      )
      setTasks((current) =>
        current.map((task) =>
          task.id === pendingTaskId
            ? { ...task, status: 'done', responsePreview: truncateText(reply, 140) }
            : task
        )
      )
      setLastRoundtripMs(elapsed)
      setStatus(settings.autoSpeak ? 'SPEAKING' : 'READY')
      await hydrateBackendState(data.sessionId || sessionId)

      if (settings.autoSpeak) {
        try {
          await playSpeech(extractSpeechText(reply))
        } catch (voiceError) {
          setError(voiceError instanceof Error ? voiceError.message : String(voiceError))
        }
      }

      setStatus('READY')
    } catch (reason) {
      const messageText = reason instanceof Error ? reason.message : String(reason)
      setMessages((current) =>
        current.map((message) =>
          message.id === pendingAssistantId
            ? { ...message, content: `> Error: ${messageText}` }
            : message
        )
      )
      setTasks((current) =>
        current.map((task) =>
          task.id === pendingTaskId
            ? { ...task, status: 'failed', responsePreview: truncateText(messageText, 140) }
            : task
        )
      )
      setStatus('FAILED')
      setError(formatBackendError(reason, settings.apiBaseUrl))
    } finally {
      setIsBusy(false)
    }
  }

  function startListening(): void {
    setError('')
    const speechWindow = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor
      webkitSpeechRecognition?: SpeechRecognitionConstructor
    }
    const SpeechRecognitionCtor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition

    if (!SpeechRecognitionCtor) {
      setError('Speech recognition is not available in this browser.')
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognition.lang = 'en-US'
    recognition.interimResults = false
    recognition.maxAlternatives = 1

    recognition.onstart = () => {
      setIsListening(true)
      setStatus('LISTENING')
    }

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() || ''
      if (!transcript) {
        setStatus('NO INPUT')
        return
      }

      void sendMessage(transcript)
    }

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      setError(`Speech recognition error: ${event.error}`)
      setStatus('MIC ERROR')
    }

    recognition.onend = () => {
      setIsListening(false)
      if (!isBusy) {
        setStatus(apiReady ? 'READY' : 'OFFLINE')
      }
    }

    recognitionRef.current = recognition
    recognition.start()
  }

  async function importFiles(fileList: FileList | null): Promise<void> {
    if (!fileList || fileList.length === 0) {
      return
    }

    const imported = await Promise.all(
      Array.from(fileList).map(async (file) => ({
        id: makeId(),
        name: file.name,
        size: file.size,
        type: file.type || 'unknown',
        uploadedAt: new Date().toISOString(),
        preview: await readFilePreview(file)
      }))
    )

    setFiles((current) => [...imported, ...current])
    setActivePanel('files')
  }

  function clearWorkspace(): void {
    stopSpeech()
    setMessages([])
    setTasks([])
    setFiles([])
    setSessionId('')
    setInput('')
    setError('')
    setStatus(apiReady ? 'READY' : 'OFFLINE')
    if (settings.persistData) {
      window.localStorage.removeItem(STORAGE_KEYS.messages)
      window.localStorage.removeItem(STORAGE_KEYS.tasks)
      window.localStorage.removeItem(STORAGE_KEYS.files)
      window.localStorage.removeItem(STORAGE_KEYS.sessionId)
    }
  }

  function startNewChat(): void {
    stopSpeech()
    setMessages([])
    setSessionId('')
    setInput('')
    setError('')
    setStatus(apiReady ? 'READY' : 'OFFLINE')
    setActivePanel('chat')
    window.localStorage.removeItem(STORAGE_KEYS.messages)
    window.localStorage.removeItem(STORAGE_KEYS.sessionId)
  }

  function saveSettings(): void {
    window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings))
    setSettingsSavedAt(new Date().toISOString())
    void checkHealth()
  }

  function togglePersistData(enabled: boolean): void {
    setSettings((current) => ({ ...current, persistData: enabled }))
    if (!enabled) {
      window.localStorage.removeItem(STORAGE_KEYS.messages)
      window.localStorage.removeItem(STORAGE_KEYS.tasks)
      window.localStorage.removeItem(STORAGE_KEYS.files)
      window.localStorage.removeItem(STORAGE_KEYS.sessionId)
    }
  }

  const speechRecognitionAvailable = typeof window !== 'undefined' && Boolean(
    (window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
    (window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
  )
  const computedSystemChecks = [
    {
      label: 'Backend API',
      detail:
        backendState === 'online'
          ? 'Connected'
          : backendState === 'checking'
            ? 'Checking'
            : `Unavailable at ${settings.apiBaseUrl}`,
      ok: apiReady
    },
    { label: 'Speech Input', detail: speechRecognitionAvailable ? 'Browser supported' : 'Not available', ok: speechRecognitionAvailable },
    { label: 'Voice Replies', detail: settings.autoSpeak ? 'Enabled' : 'Disabled', ok: settings.autoSpeak },
    { label: 'Storage', detail: settings.persistData ? 'Local persistence on' : 'Temporary session only', ok: true },
    ...systemChecks
  ]
  const readyCount = computedSystemChecks.filter((item) => item.ok).length
  const lastFiles = files.slice(0, 6)
  const lastTasks = tasks.slice(0, 8)
  const lastSessions = sessions.slice(0, 10)
  const showComposer = activePanel !== 'system' && activePanel !== 'settings'
  const topNavCount =
    activePanel === 'history' ? sessions.length :
    activePanel === 'tasks' ? tasks.length :
    activePanel === 'files' ? files.length :
    messages.length

  return (
    <div className="jarvis-shell">
      <main className="jarvis-frame">
        <aside className="jarvis-sidebar">
          <div className="brand-block">
            <h1>JARVIS</h1>
            <div className="brand-row">
              <p>LOCAL AGENT</p>
              <span className={`orb ${apiReady ? 'online' : 'offline'}`} />
            </div>
          </div>

          <nav className="sidebar-nav" aria-label="Sections">
            {navItems.map((item) => (
              <button
                className={`nav-item ${activePanel === item.id ? 'active' : ''}`}
                key={item.id}
                type="button"
                onClick={() => setActivePanel(item.id)}
              >
                <span className="nav-glyph">{item.glyph}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="sidebar-footer">
            <div className="footer-status">
              <span className={`footer-dot ${apiReady ? 'online' : 'offline'}`} />
              <div>
                <p>{status}</p>
                <span>LOCALHOST</span>
                <strong>127.0.0.1</strong>
              </div>
            </div>
          </div>
        </aside>

        <section className="jarvis-main">
          <header className="main-topbar">
            <span className="version-tag">JARVIS v1.0.0</span>
            <div className="topbar-center">
              <span className="mode-pill">{status}</span>
              <span className="mode-pill">LOCAL MODE</span>
            </div>
            <div className="topbar-actions">
              <button className="topbar-button" type="button" onClick={startNewChat}>
                NEW CHAT
              </button>
              <button
                className="topbar-button"
                type="button"
                onClick={() => {
                  if (isSpeaking) {
                    stopSpeech()
                    return
                  }
                  void setAutoSpeakEnabled(!settings.autoSpeak)
                }}
              >
                {isSpeaking ? 'STOP VOICE' : settings.autoSpeak ? 'VOICE ON' : 'VOICE OFF'}
              </button>
              <button className="topbar-button" type="button" onClick={() => void checkHealth()}>
                REFRESH
              </button>
              <button className="topbar-button" type="button" onClick={clearWorkspace}>
                RESET
              </button>
            </div>
          </header>

          <section className="conversation-frame">
            <div className="conversation-meta">{formatDayStamp(now)}</div>

            {activePanel === 'chat' ? (
              <div className="conversation-panel">
                <article className="intro-line">
                  <div className="avatar-ring" aria-hidden="true">
                    <div className="avatar-core" />
                  </div>
                  <div className="intro-copy">
                    <h2>JARVIS</h2>
                    <p>{WELCOME_MESSAGE}</p>
                  </div>
                </article>

                <div className="line-divider" />

                <div className="message-feed">
                  {messages.map((message) => (
                    <article className={`feed-line ${message.role}`} key={message.id}>
                      <div className="feed-main">
                        {message.role === 'assistant' ? (
                          <div className="avatar-ring small" aria-hidden="true">
                            <div className="avatar-core" />
                          </div>
                        ) : null}
                        <div className="feed-copy">
                          <h3>{message.role === 'assistant' ? 'JARVIS' : 'YOU'}</h3>
                          {message.role === 'assistant' && message.model ? <span className="model-tag">{message.model}</span> : null}
                          <p>{renderMessageContent(message.content)}</p>
                        </div>
                      </div>
                      <time>{formatTime(message.createdAt)}</time>
                    </article>
                  ))}

                  {isBusy ? (
                    <article className="feed-line assistant pending">
                      <div className="feed-main">
                        <div className="avatar-ring small" aria-hidden="true">
                          <div className="avatar-core" />
                        </div>
                        <div className="feed-copy">
                          <h3>JARVIS</h3>
                          <p>&gt; Working...</p>
                        </div>
                      </div>
                      <time>{formatTime(new Date().toISOString())}</time>
                    </article>
                  ) : null}

                  <div ref={messagesEndRef} />
                </div>
              </div>
            ) : null}

            {activePanel === 'history' ? (
              <div className="info-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">Conversations</span>
                    <h2>Chat history</h2>
                  </div>
                  <span className="count-chip">{sessions.length} SESSIONS</span>
                </div>

                <div className="info-list">
                  {lastSessions.length > 0 ? (
                    lastSessions.map((session) => (
                      <article className="info-row" key={session.id}>
                        <div>
                          <h3>{session.title}</h3>
                          <p>{session.messageCount} messages</p>
                        </div>
                        <div className="row-side">
                          <strong>{session.id === sessionId ? 'ACTIVE' : 'STORED'}</strong>
                          <time>{formatTime(session.updatedAt)}</time>
                          <button
                            className="mini-action"
                            type="button"
                            onClick={() => {
                              setSessionId(session.id)
                              void loadSessionMessages(session.id)
                              setActivePanel('chat')
                            }}
                          >
                            OPEN
                          </button>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="empty-copy">No stored conversations yet.</p>
                  )}
                </div>
              </div>
            ) : null}

            {activePanel === 'tasks' ? (
              <div className="info-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">Task Queue</span>
                    <h2>Recent commands</h2>
                  </div>
                  <span className="count-chip">{tasks.length} ITEMS</span>
                </div>

                <div className="info-list">
                  {lastTasks.length > 0 ? (
                    lastTasks.map((task) => (
                      <article className="info-row" key={task.id}>
                        <div>
                          <h3>{task.command}</h3>
                          <p>{task.responsePreview}</p>
                        </div>
                        <div className="row-side">
                          <strong className={`status-tag ${task.status}`}>{task.status}</strong>
                          <time>{formatTime(task.createdAt)}</time>
                          <button
                            className="mini-action"
                            type="button"
                            onClick={() => {
                              setInput(task.command)
                              setActivePanel('chat')
                            }}
                          >
                            REUSE
                          </button>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="empty-copy">No commands yet. Send a message and it will appear here.</p>
                  )}
                </div>
              </div>
            ) : null}

            {activePanel === 'files' ? (
              <div className="info-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">Workspace</span>
                    <h2>Imported files</h2>
                  </div>
                  <div className="panel-head-actions">
                    <button className="mini-action" type="button" onClick={() => fileInputRef.current?.click()}>
                      IMPORT
                    </button>
                    <input
                      ref={fileInputRef}
                      hidden
                      multiple
                      type="file"
                      onChange={(event) => void importFiles(event.target.files)}
                    />
                  </div>
                </div>

                <div className="info-list">
                  {lastFiles.length > 0 ? (
                    lastFiles.map((file) => (
                      <article className="info-row" key={file.id}>
                        <div>
                          <h3>{file.name}</h3>
                          <p>{file.preview}</p>
                        </div>
                        <div className="row-side">
                          <strong>{Math.max(1, Math.round(file.size / 1024))} KB</strong>
                          <time>{formatTime(file.uploadedAt)}</time>
                          <button
                            className="mini-action"
                            type="button"
                            onClick={() => {
                              setInput(`Use this file as context: ${file.name}\n${file.preview}`)
                              setActivePanel('chat')
                            }}
                          >
                            USE
                          </button>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="empty-copy">No files imported yet. Add a file and use it as chat context.</p>
                  )}
                </div>
              </div>
            ) : null}

            {activePanel === 'system' ? (
              <div className="info-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">Diagnostics</span>
                    <h2>System health</h2>
                  </div>
                  <span className="count-chip">{readyCount}/{computedSystemChecks.length} READY</span>
                </div>

                <div className="info-list">
                  {computedSystemChecks.map((item) => (
                    <article className="info-row" key={item.label}>
                      <div>
                        <h3>{item.label}</h3>
                        <p>{item.detail}</p>
                      </div>
                      <div className="row-side">
                        <strong className={`status-tag ${item.ok ? 'done' : 'failed'}`}>
                          {item.ok ? 'OK' : 'CHECK'}
                        </strong>
                      </div>
                    </article>
                  ))}

                  <article className="info-row">
                    <div>
                      <h3>Last check</h3>
                      <p>{lastHealthCheck ? new Date(lastHealthCheck).toLocaleString('en-US') : 'Not checked yet.'}</p>
                    </div>
                    <div className="row-side">
                      <strong>{lastRoundtripMs !== null ? `${lastRoundtripMs} MS` : '--'}</strong>
                      <button className="mini-action" type="button" onClick={() => void checkHealth()}>
                        RUN
                      </button>
                    </div>
                  </article>
                </div>
              </div>
            ) : null}

            {activePanel === 'settings' ? (
              <div className="info-panel">
                <div className="panel-head">
                  <div>
                    <span className="section-kicker">Controls</span>
                    <h2>Runtime settings</h2>
                  </div>
                  <span className="count-chip">{topNavCount} LIVE</span>
                </div>

                <div className="settings-grid">
                  <label className="settings-field">
                    <span>API BASE URL</span>
                    <input
                      type="text"
                      value={settings.apiBaseUrl}
                      onChange={(event) =>
                        setSettings((current) => ({ ...current, apiBaseUrl: event.target.value }))
                      }
                    />
                  </label>

                  <label className="toggle-row">
                    <input
                      checked={settings.autoSpeak}
                      type="checkbox"
                      onChange={(event) => {
                        void setAutoSpeakEnabled(event.target.checked)
                      }}
                    />
                    <span>Speak responses automatically</span>
                  </label>

                  <label className="toggle-row">
                    <input
                      checked={settings.persistData}
                      type="checkbox"
                      onChange={(event) => togglePersistData(event.target.checked)}
                    />
                    <span>Persist chats, tasks, and files in local storage</span>
                  </label>

                  <div className="settings-actions">
                    <button className="mini-action" type="button" onClick={saveSettings}>
                      SAVE SETTINGS
                    </button>
                    <button className="mini-action" type="button" onClick={clearWorkspace}>
                      CLEAR DATA
                    </button>
                    <button className="mini-action" type="button" onClick={startListening} disabled={isListening || isBusy}>
                      {isListening ? 'LISTENING' : 'START MIC'}
                    </button>
                    <button
                      className="mini-action"
                      type="button"
                      onClick={stopSpeech}
                      disabled={!isSpeaking}
                    >
                      STOP VOICE
                    </button>
                  </div>

                  <p className="settings-note">
                    {settingsSavedAt ? `Saved at ${formatTime(settingsSavedAt)}` : 'Changes apply locally in this browser.'}
                  </p>
                </div>
              </div>
            ) : null}
          </section>

          {showComposer ? (
            <footer className="composer-frame">
              <form
                className="composer-bar"
                onSubmit={(event) => {
                  event.preventDefault()
                  void sendMessage(input)
                }}
              >
                <span className="prompt-mark">&gt;</span>
                <textarea
                  rows={1}
                  placeholder={apiReady ? 'Type your command...' : 'Backend offline. You can still send a message and get a local fallback response.'}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void sendMessage(input)
                    }
                  }}
                />
                <button className="send-trigger" disabled={isBusy || !input.trim()} type="submit">
                  SEND
                </button>
              </form>

              {error ? <p className="error-strip">{error}</p> : null}
            </footer>
          ) : error ? (
            <p className="error-strip">{error}</p>
          ) : null}
        </section>
      </main>
    </div>
  )
}
