import { contextBridge, ipcRenderer } from 'electron'
import type {
  AssistantConfigView,
  ChatRequest,
  ChatResponse,
  ChatSessionDetail,
  ChatSessionSummary,
  ChatStreamEvent,
  ImportedFileRecord,
  JarvisApi,
  ScheduleRecord,
  SystemHealthView,
  TaskRecord,
  WorkspaceWatchEvent
} from '../shared/contracts'

const api: JarvisApi = {
  chat: (request: ChatRequest) => ipcRenderer.invoke('jarvis:chat', request) as Promise<ChatResponse>,
  speak: (text: string) => ipcRenderer.invoke('jarvis:speak', text) as Promise<string | null>,
  getConfig: () => ipcRenderer.invoke('jarvis:config') as Promise<AssistantConfigView>,
  getHealth: () => ipcRenderer.invoke('jarvis:health') as Promise<SystemHealthView>,
  listSessions: () => ipcRenderer.invoke('jarvis:sessions:list') as Promise<ChatSessionSummary[]>,
  getSession: (sessionId: string) => ipcRenderer.invoke('jarvis:sessions:get', sessionId) as Promise<ChatSessionDetail | null>,
  createSession: (title?: string) => ipcRenderer.invoke('jarvis:sessions:create', title) as Promise<ChatSessionSummary>,
  listTasks: () => ipcRenderer.invoke('jarvis:tasks:list') as Promise<TaskRecord[]>,
  runTask: (title: string, prompt: string, sessionId?: string, maxAttempts?: number) =>
    ipcRenderer.invoke('jarvis:tasks:run', title, prompt, sessionId, maxAttempts) as Promise<TaskRecord>,
  listSchedules: () => ipcRenderer.invoke('jarvis:schedules:list') as Promise<ScheduleRecord[]>,
  createSchedule: (name: string, prompt: string, intervalMinutes: number, sessionId?: string) =>
    ipcRenderer.invoke('jarvis:schedules:create', name, prompt, intervalMinutes, sessionId) as Promise<ScheduleRecord>,
  toggleSchedule: (scheduleId: string, enabled: boolean) =>
    ipcRenderer.invoke('jarvis:schedules:toggle', scheduleId, enabled) as Promise<ScheduleRecord | null>,
  pickAndImportFiles: () => ipcRenderer.invoke('jarvis:imports:pick') as Promise<ImportedFileRecord[]>,
  listImportedFiles: () => ipcRenderer.invoke('jarvis:imports:list') as Promise<ImportedFileRecord[]>,
  getWorkspaceEvents: () => ipcRenderer.invoke('jarvis:workspace-events') as Promise<WorkspaceWatchEvent[]>,
  resetAllData: () => ipcRenderer.invoke('jarvis:reset-all') as Promise<void>,
  onChatStream: (listener: (event: ChatStreamEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatStreamEvent) => listener(payload)
    ipcRenderer.on('jarvis:chat-stream', handler)
    return () => {
      ipcRenderer.removeListener('jarvis:chat-stream', handler)
    }
  },
  transcribeAudio: (payload: string, mimeType: string) =>
    ipcRenderer.invoke('jarvis:transcribe-audio', payload, mimeType) as Promise<string>
}

contextBridge.exposeInMainWorld('jarvis', api)
