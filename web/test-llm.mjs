import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'fs';
import { join } from 'path';

const client = new Anthropic({
  baseURL: 'https://api.kimi.com/coding/',
  apiKey: process.env.TEST_API_KEY,
});

const sourceContent = readFileSync(
  join(process.cwd(), '../data/raw/8 万人收藏：Karpathy 的 LLM Wiki 到底是什么？完整拆解+实操路径.md'),
  'utf-8'
);

const schema = readFileSync(join(process.cwd(), '../data/CLAUDE.md'), 'utf-8');

const systemPrompt = `You are a wiki maintenance agent. Your job is to process a new source document and update the knowledge wiki accordingly.

Schema rules:
${schema || 'No schema defined yet.'}

IMPORTANT: Respond ONLY with a valid JSON object. Do NOT wrap in markdown code blocks. Do NOT add any explanatory text before or after the JSON.

Required JSON structure:
{
  "summary": "Brief summary of what was done",
  "pages": [
    {
      "action": "create" | "update",
      "slug": "page-slug",
      "title": "Page Title",
      "type": "source|entity|concept|synthesis|note",
      "content": "Full markdown content"
    }
  ]
}`;

try {
  const response = await client.messages.create({
    model: 'kimi-k2.6',
    max_tokens: 4096,
    system: systemPrompt,
    messages: [
      { role: 'user', content: `Process this source document:\n\nFilename: test.md\n\n${sourceContent.slice(0, 8000)}` },
    ],
  });

  const content = response.content[0];
  const text = content.type === 'text' ? content.text : '';
  console.log('=== RAW RESPONSE ===');
  console.log(text);
  console.log('=== END ===');

  // Try parse
  let result;
  try {
    result = JSON.parse(text.trim());
  } catch {
    const codeBlockMatch = text.match(/\`\`\`(?:json)?\s*\n?([\s\S]*?)\n?\`\`\`/);
    if (codeBlockMatch) {
      result = JSON.parse(codeBlockMatch[1].trim());
    }
  }
  console.log('\n=== PARSED ===');
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error('ERROR:', err.message);
}
