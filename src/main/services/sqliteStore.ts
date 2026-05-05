import { execFile } from 'node:child_process'
import path from 'node:path'

function runPythonJson<T>(pythonExe: string, scriptPath: string, input: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      pythonExe,
      [scriptPath],
      {
        windowsHide: true,
        maxBuffer: 1024 * 1024 * 8
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || stdout || error.message))
          return
        }

        try {
          resolve(JSON.parse(stdout) as T)
        } catch {
          reject(new Error(`Failed to parse sqlite helper output: ${stdout || stderr}`))
        }
      }
    )

    child.stdin?.end(JSON.stringify(input))
  })
}

export class SqliteStoreClient {
  private readonly dbPath: string
  private readonly helperScriptPath: string

  constructor(
    workspaceRoot: string,
    private readonly pythonExe: string
  ) {
    this.dbPath = path.join(workspaceRoot, '.jarvis', 'state', 'jarvis.sqlite3')
    this.helperScriptPath = path.resolve(workspaceRoot, 'src', 'python', 'sqlite_store.py')
  }

  async invoke<T>(operation: string, payload: Record<string, unknown> = {}): Promise<T> {
    return runPythonJson<T>(this.pythonExe, this.helperScriptPath, {
      operation,
      path: this.dbPath,
      ...payload
    })
  }

  get databasePath(): string {
    return this.dbPath
  }
}
