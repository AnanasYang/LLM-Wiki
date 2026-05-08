import Anthropic from '@anthropic-ai/sdk';
import { ChatMessage } from '@/types';

export class AnthropicCompatibleClient {
  private client: Anthropic;
  private model: string;

  constructor(baseUrl: string, apiKey: string, model: string) {
    this.client = new Anthropic({
      baseURL: baseUrl,
      apiKey: apiKey,
    });
    this.model = model;
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    const systemMessage = messages.find((m) => m.role === 'system');
    const userMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: systemMessage?.content,
      messages: userMessages,
    });

    const content = response.content[0];
    return content.type === 'text' ? content.text : '';
  }

  async *chatStream(messages: ChatMessage[]): AsyncGenerator<string> {
    const systemMessage = messages.find((m) => m.role === 'system');
    const userMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    const stream = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: systemMessage?.content,
      messages: userMessages,
      stream: true,
    });

    for await (const chunk of stream) {
      if (chunk.type === 'content_block_delta') {
        const delta = chunk.delta;
        if (delta.type === 'text_delta') {
          yield delta.text;
        }
      }
    }
  }
}
