import { z } from 'zod'

const ollamaResponseSchema = z.object({
  message: z.object({
    content: z.string()
  })
})

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export async function chatWithOllama(baseUrl: string, model: string, messages: OllamaMessage[]): Promise<string> {
  console.log(`[Ollama] Calling ${model} with ${messages.length} messages`)
  const response = await fetch(new URL('/api/chat', baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      stream: false,
      format: 'json',
      options: {
        temperature: 0.2
      },
      messages
    })
  })

  if (!response.ok) {
    const text = await response.text()
    console.error(`[Ollama] Request failed: ${response.status} ${text}`)
    throw new Error(`Ollama request failed: ${response.status} ${text}`)
  }

  const payload = ollamaResponseSchema.parse(await response.json())
  console.log(`[Ollama] Response length: ${payload.message.content.length}`)
  return payload.message.content
}
