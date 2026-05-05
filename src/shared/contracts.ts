export type Role = 'user' | 'assistant'

export interface ChatMessage {
  id: string
  role: Role
  content: string
  createdAt: string
  model?: string
}

export interface ToolEvent {
  name: string
  input: unknown
  summary: string
  durationMs?: number
  ok?: boolean
  timestamp?: string
}

export interface ChatRequest {
  message: string
  speakReply: boolean
  requestId?: string
  sessionId?: string
}

export interface ChatResponse {
  requestId?: string
  sessionId?: string
  text: string
  model?: string
  audioUrl: string | null
  toolEvents: ToolEvent[]
}

export interface ChatStreamEvent {
  requestId: string
  type: 'start' | 'delta' | 'tool' | 'complete' | 'error'
  text?: string
  toolEvent?: ToolEvent
  error?: string
}

export interface AssistantConfigView {
  ollamaBaseUrl: string
  ollamaModel: string
  hasPiper: boolean
  sttMode: 'browser' | 'whisper-api'
  workspaceRoot: string
  allowShell: boolean
  pythonExe: string
  piperVoiceModel: string
  availableTools: string[]
}

export interface HealthCheckItem {
  key: string
  label: string
  ok: boolean
  detail: string
}

export interface SystemHealthView {
  ready: boolean
  items: HealthCheckItem[]
}

export interface ChatSessionSummary {
  id: string
  title: string
  updatedAt: string
  messageCount: number
}

export interface ChatSessionDetail extends ChatSessionSummary {
  messages: ChatMessage[]
}

export type TaskStatus = 'queued' | 'running' | 'retrying' | 'failed' | 'completed'

export interface TaskLogEntry {
  timestamp: string
  level: 'info' | 'error'
  message: string
}

export interface TaskRecord {
  id: string
  title: string
  kind: 'chat' | 'workflow'
  status: TaskStatus
  createdAt: string
  updatedAt: string
  attempts: number
  maxAttempts: number
  input: Record<string, unknown>
  output?: string
  error?: string
  logs: TaskLogEntry[]
}

export interface ScheduleRecord {
  id: string
  name: string
  prompt: string
  sessionId: string
  cadenceType: 'interval'
  intervalMinutes: number
  enabled: boolean
  createdAt: string
  updatedAt: string
  lastRunAt?: string
  nextRunAt: string
}

export interface ImportedFileRecord {
  id: string
  name: string
  path: string
  size: number
  mimeType: string
  importedAt: string
}

export interface WorkspaceWatchEvent {
  timestamp: string
  type: 'rename' | 'change'
  path: string
}

export interface JarvisApi {
  chat: (request: ChatRequest) => Promise<ChatResponse>
  speak: (text: string) => Promise<string | null>
  getConfig: () => Promise<AssistantConfigView>
  getHealth: () => Promise<SystemHealthView>
  listSessions: () => Promise<ChatSessionSummary[]>
  getSession: (sessionId: string) => Promise<ChatSessionDetail | null>
  createSession: (title?: string) => Promise<ChatSessionSummary>
  listTasks: () => Promise<TaskRecord[]>
  runTask: (title: string, prompt: string, sessionId?: string, maxAttempts?: number) => Promise<TaskRecord>
  listSchedules: () => Promise<ScheduleRecord[]>
  createSchedule: (name: string, prompt: string, intervalMinutes: number, sessionId?: string) => Promise<ScheduleRecord>
  toggleSchedule: (scheduleId: string, enabled: boolean) => Promise<ScheduleRecord | null>
  pickAndImportFiles: () => Promise<ImportedFileRecord[]>
  listImportedFiles: () => Promise<ImportedFileRecord[]>
  getWorkspaceEvents: () => Promise<WorkspaceWatchEvent[]>
  resetAllData: () => Promise<void>
  onChatStream: (listener: (event: ChatStreamEvent) => void) => () => void
  transcribeAudio: (payload: string, mimeType: string) => Promise<string>
}
