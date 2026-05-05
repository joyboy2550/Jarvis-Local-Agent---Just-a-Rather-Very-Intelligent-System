import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'

function sanitizeTtsText(text: string): string {
  return text
    .replace(/[\uD800-\uDFFF]/g, ' ')
    .replace(/[^\P{C}\n\t ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function synthesizeWithPiper(
  pythonExe: string,
  voiceModelPath: string,
  voiceConfigPath: string,
  workspaceRoot: string,
  text: string
): Promise<string | null> {
  if (!pythonExe || !voiceModelPath) {
    return null
  }

  const sanitizedText = sanitizeTtsText(text)
  if (!sanitizedText) {
    return null
  }

  const piperScriptPath = path.resolve(workspaceRoot, 'src', 'python', 'piper_tts.py')
  const outputPath = path.join(os.tmpdir(), `jarvis-${randomUUID()}.wav`)

  await fs.access(piperScriptPath)
  await fs.mkdir(path.dirname(outputPath), { recursive: true })

  await new Promise<void>((resolve, reject) => {
    const args = [piperScriptPath, '--model', voiceModelPath, '--output', outputPath]
    if (voiceConfigPath) {
      args.push('--config', voiceConfigPath)
    }

    execFile(
      pythonExe,
      args,
      {
        windowsHide: true,
        maxBuffer: 1024 * 1024
      },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || error.message))
          return
        }

        resolve()
      }
    ).stdin?.end(sanitizedText)
  })

  const bytes = await fs.readFile(outputPath)
  await fs.unlink(outputPath).catch(() => undefined)
  return `data:audio/wav;base64,${bytes.toString('base64')}`
}
