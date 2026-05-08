export interface WikiPage {
  slug: string;
  title: string;
  type: 'source' | 'entity' | 'concept' | 'synthesis' | 'note' | 'index' | 'log';
  created: string;
  updated: string;
  sources: string[];
  tags: string[];
  summary: string;
  content: string;
  path: string;
}

export interface SourceFile {
  name: string;
  path: string;
  size: number;
  modified: string;
  processed?: boolean;
}

export interface LLMConfig {
  provider: 'openai-compatible' | 'anthropic-compatible';
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AppConfig {
  llm: LLMConfig;
  passcode?: string;
}

export interface IngestResult {
  sourceSlug: string;
  pagesCreated: string[];
  pagesUpdated: string[];
  summary: string;
}

export interface LogEntry {
  date: string;
  type: 'init' | 'ingest' | 'query' | 'lint' | 'update';
  description: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  citations?: Array<{ slug: string; title: string; type?: string } | string>;
}
