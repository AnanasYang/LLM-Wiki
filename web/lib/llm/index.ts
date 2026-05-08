import { LLMConfig, ChatMessage } from '@/types';
import { OpenAICompatibleClient } from './openai-client';
import { AnthropicCompatibleClient } from './anthropic-client';

export interface LLMClient {
  chat(messages: ChatMessage[]): Promise<string>;
  chatStream(messages: ChatMessage[]): AsyncGenerator<string>;
}

export function createLLMClient(config: LLMConfig): LLMClient {
  if (config.provider === 'openai-compatible') {
    return new OpenAICompatibleClient(config.baseUrl, config.apiKey, config.model);
  }
  if (config.provider === 'anthropic-compatible') {
    return new AnthropicCompatibleClient(config.baseUrl, config.apiKey, config.model);
  }
  throw new Error(`Unknown provider: ${config.provider}`);
}

export async function testLLMConnection(config: LLMConfig): Promise<{ ok: boolean; error?: string }> {
  try {
    const client = createLLMClient(config);
    await client.chat([
      { role: 'user', content: 'Say "OK" and nothing else.' },
    ]);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('LLM connection test failed:', message);
    return { ok: false, error: message };
  }
}
