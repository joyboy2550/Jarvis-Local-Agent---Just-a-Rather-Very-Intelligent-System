import { randomUUID } from 'node:crypto'
import type { ChatMessage, ChatSessionDetail, ChatSessionSummary } from '../../shared/contracts'
import { SqliteStoreClient } from './sqliteStore'

function sessionTitleFromMessages(messages: ChatMessage[]): string {
  const userMessage = messages.find((message) => message.role === 'user')?.content?.trim()
  if (!userMessage) {
    return 'New Session'
  }

  return userMessage.length <= 48 ? userMessage : `${userMessage.slice(0, 48)}...`
}

export class SessionStore {
  private readonly sqlite: SqliteStoreClient

  constructor(workspaceRoot: string, pythonExe: string) {
    this.sqlite = new SqliteStoreClient(workspaceRoot, pythonExe)
  }

  private createInMemorySession(title?: string): ChatSessionDetail {
    const now = new Date().toISOString()
    return {
      id: randomUUID(),
      title: title?.trim() || 'New Session',
      updatedAt: now,
      messageCount: 0,
      messages: []
    }
  }

  async listSessions(): Promise<ChatSessionSummary[]> {
    const result = await this.sqlite.invoke<{ sessions: ChatSessionSummary[] }>('list_sessions')
    return result.sessions
  }

  async getSession(sessionId: string): Promise<ChatSessionDetail | null> {
    const result = await this.sqlite.invoke<{ session: ChatSessionDetail | null }>('get_session', { sessionId })
    return result.session
  }

  async createSession(title?: string): Promise<ChatSessionSummary> {
    const session = this.createInMemorySession(title)
    const result = await this.sqlite.invoke<{ session: ChatSessionDetail }>('create_session', { session })
    return {
      id: result.session.id,
      title: result.session.title,
      updatedAt: result.session.updatedAt,
      messageCount: result.session.messageCount
    }
  }

  async appendMessages(sessionId: string, messages: ChatMessage[]): Promise<ChatSessionDetail> {
    const existing = (await this.getSession(sessionId)) || this.createInMemorySession()
    const merged = [...existing.messages, ...messages]
    const updatedAt = new Date().toISOString()
    const title = existing.messageCount === 0 ? sessionTitleFromMessages(merged) : existing.title
    const result = await this.sqlite.invoke<{ session: ChatSessionDetail }>('append_messages', {
      sessionId,
      messages,
      title,
      updatedAt
    })
    return result.session
  }

  async replaceSessionMessages(sessionId: string, messages: ChatMessage[], title?: string): Promise<ChatSessionDetail> {
    const updatedAt = new Date().toISOString()
    const session: ChatSessionDetail = {
      id: sessionId,
      title: title?.trim() || sessionTitleFromMessages(messages),
      updatedAt,
      messageCount: messages.length,
      messages
    }
    const result = await this.sqlite.invoke<{ session: ChatSessionDetail }>('replace_session_messages', { session })
    return result.session
  }

  async reset(): Promise<void> {
    await this.sqlite.invoke('reset_all')
  }
}
