# Jarvis Local Agent

Jarvis Local Agent is a local-first AI assistant stack built for private, on-device workflows. It combines a React interface, a lightweight local HTTP API, an Electron desktop shell, Ollama-powered reasoning, optional Piper text-to-speech, and SQLite-backed persistence for sessions, tasks, and imported files.

The project is designed for people who want a capable assistant that can run close to their workspace instead of depending entirely on hosted tooling. It supports conversational chat, local state, file imports, tool-augmented responses, health diagnostics, and an extensible foundation for desktop automation.

## Why this project exists

Most assistant demos stop at a chat box. This project goes further by packaging the pieces needed for a practical local agent:

- Local LLM orchestration through Ollama
- A browser UI and desktop shell
- Persistent conversations and task history
- Optional voice output with Piper
- Optional transcription through Whisper-compatible APIs
- Workspace-aware tooling for files, shell, web, git, and simple data analysis

## Highlights

- Local-first architecture with Ollama as the primary model runtime
- Multi-model agent flow with separate reasoning, lightweight, classifier, and embedding models
- React-based operator UI with chat, history, tasks, files, diagnostics, and settings views
- HTTP API for the full assistant flow, useful for the web UI and future integrations
- Electron main/preload structure for packaging as a desktop app
- SQLite persistence for sessions, messages, tasks, logs, and imports
- Imported file management under `.jarvis/imports`
- Native vector-memory layer and embedding cache under `.jarvis`
- Optional Piper TTS for spoken responses
- Browser speech input by default, with Whisper API support when configured
- Tool registry covering web search, news, image/video search, files, shell, and git operations

## Architecture at a glance

```text
React UI / Browser client
        |
        v
 Local HTTP API (scripts/jarvis-api.ts)
        |
        v
 JarvisAgent
   |- intent classification
   |- command routing
   |- agent execution
   |- memory retrieval
        |
        +--> Ollama models
        +--> Tool registry
        +--> SQLite persistence via Python bridge
        +--> Piper TTS / Whisper API
```

## Tech stack

- Frontend: React 19, Vite, TypeScript
- Desktop shell: Electron + electron-vite structure
- Model runtime: Ollama via LangChain
- Persistence: SQLite through a Python bridge
- Python utilities: Piper TTS, SerpApi-backed search helpers
- Environment: Node.js 22, Python 3.12, Conda-friendly setup

## Project structure

```text
src/
  main/                 Electron main process, assistant runtime, services
  preload/              Electron preload bridge
  renderer/             React application
  python/               SQLite, TTS, and search helper scripts
  shared/               Shared contracts between layers
scripts/
  jarvis-api.ts         Local assistant HTTP API
  dev.mjs               Runs the API and Vite together
  bootstrap.ps1         Local setup helper
.jarvis/                Runtime state, vector store, cache, imports, port file
```

## What works today

- Running the web UI and local API together with `npm run dev`
- Running the API separately with `npm run dev:api`
- Chatting with an Ollama-backed local assistant
- Storing chat sessions and task history in SQLite
- Viewing session history and recent commands
- Importing files into the managed workspace area
- Running health checks against Python, workspace paths, Ollama, memory, and Piper
- Returning spoken replies when Piper is configured

## Prerequisites

Before starting, make sure you have:

- Node.js 22 or newer
- Python 3.12
- Ollama installed and running locally
- At least one Ollama chat model and one embedding model pulled
- `ffmpeg` if your local workflow depends on audio tooling

The included `environment.yml` is a good baseline if you use Conda:

```yaml
name: el
channels:
  - conda-forge
dependencies:
  - python=3.12
  - nodejs=22
  - git
  - ffmpeg
```

## Quick start

### 1. Install dependencies

PowerShell:

```powershell
.\scripts\bootstrap.ps1
```

Manual setup:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm install
Copy-Item .env.example .env
```

### 2. Configure environment variables

Create `.env` from `.env.example` and update only the values that matter for your machine. Keep the README focused on what each setting does, and use the example file as the source of truth for exact variable names.

For most setups, you only need to review:

- Ollama connection and model names
- The local Python executable used by helper scripts
- Optional Piper voice paths
- Optional Whisper API settings
- Workspace location and shell permissions
- Optional `SERPAPI_KEY` for search features

### 3. Start Ollama and pull models

Example:

```powershell
ollama serve
ollama pull gemma4:e2b
ollama pull mistral:latest
ollama pull phi4-mini:latest
ollama pull mxbai-embed-large
```

The assistant uses separate defaults for:

- `OLLAMA_MODEL` for deeper reasoning
- `OLLAMA_LIGHT_MODEL` for lighter responses
- `OLLAMA_CLASSIFIER_MODEL` for intent classification
- `OLLAMA_EMBED_MODEL` for memory retrieval

### 4. Run the app

Start the web UI and assistant API together:

```powershell
npm run dev
```

Or run them separately:

```powershell
npm run dev:api
npm run dev:web
```

By default the API starts on `http://127.0.0.1:8000`. If that port is busy, it will scan the next available ports and write the selected port to `.jarvis/listen-port`.

## Available scripts

```bash
npm run dev:web     # start the Vite frontend
npm run dev:api     # start the local Jarvis HTTP API
npm run dev         # run frontend and API together
npm run build       # build the frontend
npm run preview     # preview the frontend build
npm run typecheck   # TypeScript type check
```

## Configuration reference

| Variable | Purpose |
| --- | --- |
| `OLLAMA_BASE_URL` | Base URL for the local Ollama server |
| `OLLAMA_MODEL` | Main reasoning model |
| `OLLAMA_LIGHT_MODEL` | Faster model for lighter requests |
| `OLLAMA_CLASSIFIER_MODEL` | Intent classification model |
| `OLLAMA_EMBED_MODEL` | Embedding model for memory and retrieval |
| `DDGS_REGION` | Region setting for search helpers |
| `PYTHON_EXE` | Python interpreter used by helper services |
| `PIPER_VOICE_MODEL` | Path to the Piper `.onnx` voice model |
| `PIPER_VOICE_CONFIG` | Optional Piper voice config JSON |
| `WHISPER_API_URL` | Optional Whisper-compatible transcription endpoint |
| `WHISPER_MODEL` | Model name sent to the transcription endpoint |
| `WORKSPACE_ROOT` | Root directory Jarvis should treat as its workspace |
| `ALLOW_SHELL` | Enables shell tool execution when `true` |
| `DEFAULT_GIT_REMOTE` | Default git remote name for push flows |
| `SERPAPI_KEY` | Required for current search helper implementations |

Notes:

- Do not commit real API keys or machine-specific absolute paths.
- Treat `.env.example` as the template and `.env` as your local override.
- `ALLOW_SHELL=true` enables a higher-trust mode and should be used intentionally.

## API overview

The local API exposed by [`scripts/jarvis-api.ts`](./scripts/jarvis-api.ts) currently includes:

- `GET /health`
- `GET /sessions`
- `GET /sessions/:id`
- `GET /tasks`
- `GET /imports`
- `POST /chat`
- `POST /tts`

Example chat request:

```json
{
  "message": "Summarize the latest workspace activity",
  "sessionId": "optional-session-id"
}
```

Example response:

```json
{
  "response": "Assistant reply...",
  "toolEvents": [],
  "sessionId": "session-id",
  "model": "gemma4:e2b"
}
```

## Persistence and runtime data

Jarvis stores local runtime data under `.jarvis/`, including:

- SQLite-backed sessions and messages
- Task records and retry logs
- Imported file copies
- Vector memory data
- Embedding cache
- The dynamically selected API port

This keeps project state local to the workspace and makes it easier to inspect or reset.

## Assistant tools

The built-in tool registry currently covers:

- Current date/time
- Top news
- Web search
- Image search
- Video search
- URL summarization
- App launching
- Safe shell execution
- File reads and writes
- File listing
- CSV and TSV analysis
- Git status
- Commit and push workflows

Some capabilities are intentionally gated by configuration because they can affect the local machine, repository state, or external services.

## Voice and speech

### Text-to-speech

Voice replies are available when:

- `PYTHON_EXE` points to a working Python installation
- `piper-tts` is installed from `requirements.txt`
- `PIPER_VOICE_MODEL` points to a valid Piper model

If TTS is not configured, the assistant still works normally in text mode.

### Speech-to-text

The UI prefers browser-native speech recognition when available. If `WHISPER_API_URL` is configured, the Electron flow can post audio to a Whisper-compatible endpoint using the configured `WHISPER_MODEL`.

## Development notes

- The current package scripts are centered on the web UI and local HTTP API.
- Electron main/preload code is present in `src/main` and `src/preload`, which makes the project ready for a fuller desktop packaging flow.
- Search utilities currently depend on `SERPAPI_KEY`.
- Health checks intentionally tolerate missing Piper configuration so voice remains optional.

## Troubleshooting

### Ollama is not reachable

If the assistant reports that it cannot reach Ollama:

```powershell
ollama serve
ollama list
```

Then verify the model named in `OLLAMA_MODEL` is installed.

### The API port changed

If port `8000` is occupied, the API automatically moves to the next available port. The UI can discover it during development, and the chosen port is written to:

```text
.jarvis/listen-port
```

### Voice replies are failing

Check:

- `PYTHON_EXE` exists
- `PIPER_VOICE_MODEL` exists
- Python dependencies from `requirements.txt` are installed

### Search features are failing

Set a valid `SERPAPI_KEY` in `.env`.

## Security and privacy

This project is built around local execution, but it is not a sandbox. If you enable shell or git write operations, the assistant may act on your workspace based on the configured tool policies. Review environment settings carefully before using it on important repositories or machines.

## Roadmap ideas

- Full Electron packaging workflow
- Better README visuals and product screenshots
- More robust tool permission controls
- Richer memory ingestion from imported files
- Expanded automated task orchestration
- Stronger test coverage across UI, agent logic, and service boundaries

## Contributing

Contributions are easier when documentation stays close to the product. If you extend the agent, tools, API, or storage model, update this README so setup and operational behavior remain accurate.

## License

No license file is present in this repository yet. Add one before publishing publicly or accepting external contributions.
