import { z } from 'zod'

export interface ToolDefinition {
  name: string
  description: string
  schema: z.ZodTypeAny
  risk: 'low' | 'medium' | 'high'
  category: 'system' | 'web' | 'files' | 'git' | 'data'
}

export const TOOL_REGISTRY: ToolDefinition[] = [
  {
    name: 'current_datetime',
    description: 'Get the current local date and time.',
    schema: z.object({}),
    risk: 'low',
    category: 'system'
  },
  {
    name: 'top_news',
    description: 'Get the latest news headlines and summaries.',
    schema: z.object({
      topic: z.string().optional(),
      maxResults: z.number().int().min(1).max(10).optional()
    }),
    risk: 'low',
    category: 'web'
  },
  {
    name: 'web_search',
    description: 'Search the web for current information.',
    schema: z.object({
      query: z.string().min(1),
      maxResults: z.number().int().min(1).max(8).optional()
    }),
    risk: 'low',
    category: 'web'
  },
  {
    name: 'search_images',
    description: 'Search the web for images.',
    schema: z.object({
      query: z.string().min(1),
      maxResults: z.number().int().min(1).max(20).optional()
    }),
    risk: 'low',
    category: 'web'
  },
  {
    name: 'search_videos',
    description: 'Search the web for videos.',
    schema: z.object({
      query: z.string().min(1),
      maxResults: z.number().int().min(1).max(20).optional()
    }),
    risk: 'low',
    category: 'web'
  },
  {
    name: 'browse_url',
    description: 'Fetch and summarize a webpage.',
    schema: z.object({
      url: z.string().url()
    }),
    risk: 'low',
    category: 'web'
  },
  {
    name: 'open_app',
    description: 'Open an app or browser.',
    schema: z.object({
      target: z.string().min(1),
      args: z.array(z.string()).optional()
    }),
    risk: 'medium',
    category: 'system'
  },
  {
    name: 'run_shell',
    description: 'Run a safe allowlisted shell command.',
    schema: z.object({
      command: z.string().min(1),
      cwd: z.string().optional()
    }),
    risk: 'high',
    category: 'system'
  },
  {
    name: 'read_file',
    description: 'Read a file in the workspace.',
    schema: z.object({
      path: z.string().min(1)
    }),
    risk: 'low',
    category: 'files'
  },
  {
    name: 'write_file',
    description: 'Write a file in the workspace after confirmation.',
    schema: z.object({
      path: z.string().min(1),
      content: z.string()
    }),
    risk: 'high',
    category: 'files'
  },
  {
    name: 'list_files',
    description: 'List files in the workspace.',
    schema: z.object({
      path: z.string().optional(),
      depth: z.number().int().min(1).max(5).optional()
    }),
    risk: 'low',
    category: 'files'
  },
  {
    name: 'analyze_dataset',
    description: 'Analyze a CSV or TSV dataset and summarize KPIs, schema, and issues. Optionally group by a column (e.g., groupBy: "region", "category").',
    schema: z.object({
      path: z.string().min(1),
      groupBy: z.string().optional()
    }),
    risk: 'low',
    category: 'data'
  },
  {
    name: 'git_status',
    description: 'Check git status in the workspace.',
    schema: z.object({
      cwd: z.string().optional()
    }),
    risk: 'low',
    category: 'git'
  },
  {
    name: 'git_commit_and_push',
    description: 'Commit and push git changes after confirmation.',
    schema: z.object({
      cwd: z.string().optional(),
      message: z.string().min(1),
      remote: z.string().optional(),
      branch: z.string().optional()
    }),
    risk: 'high',
    category: 'git'
  }
]

export const TOOL_DESCRIPTIONS = TOOL_REGISTRY.map((tool) => tool.name).join('\n')
