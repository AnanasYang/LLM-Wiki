import { NextRequest } from 'next/server';
import { loadConfig } from '@/lib/config';
import { createLLMClient } from '@/lib/llm';
import { readWikiPage, listWikiPages } from '@/lib/fs-utils';
import { ChatMessage, LLMConfig } from '@/types';

export async function POST(request: NextRequest) {
  const config = loadConfig();
  if (!config) {
    return new Response(JSON.stringify({ error: 'LLM not configured' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const body = await request.json();
  const { messages, useWiki = true } = body;

  let contextPages: { slug: string; title: string; content: string }[] = [];
  let selectedSlugs: string[] = [];

  if (useWiki && messages.length > 0) {
    const lastUserMessage = messages[messages.length - 1].content;
    const pages = listWikiPages();

    if (pages.length > 0) {
      // Phase 1: Read index.md to get the wiki catalog
      const indexPage = readWikiPage('index');
      const indexContent = indexPage?.content || '';

      // Phase 2: Use LLM to select relevant pages from the index
      selectedSlugs = await findRelevantPagesWithLLM(
        lastUserMessage,
        indexContent,
        pages,
        config.llm
      );

      // Phase 3: Read full content of selected pages
      contextPages = selectedSlugs
        .map((slug) => readWikiPage(slug))
        .filter(Boolean)
        .map((p) => ({ slug: p!.slug, title: p!.title, content: p!.content }));
    }
  }

  const systemPrompt = buildSystemPrompt(contextPages);
  const fullMessages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    ...messages,
  ];

  const client = createLLMClient(config.llm);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Send citation info first as a special event
        if (selectedSlugs.length > 0) {
          const citationData = selectedSlugs.map((slug) => {
            const page = readWikiPage(slug);
            return { slug, title: page?.title || slug, type: page?.type || 'source' };
          });
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ citations: citationData }) }\n\n`
            )
          );
        }

        for await (const chunk of client.chatStream(fullMessages)) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ chunk }) }\n\n`));
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (error) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: error instanceof Error ? error.message : 'Unknown error' })}\n\n`
          )
        );
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}

/**
 * LLM-driven page selection: give the LLM the index.md catalog
 * and ask it to pick the most relevant pages for the query.
 */
async function findRelevantPagesWithLLM(
  query: string,
  indexContent: string,
  pages: { slug: string; title: string; type: string; tags: string[]; content: string }[],
  llmConfig: LLMConfig
): Promise<string[]> {
  // Build a lightweight catalog from all pages (fallback if index is empty)
  const catalog = indexContent.trim()
    ? indexContent
    : pages
        .filter((p) => p.type !== 'index' && p.type !== 'log')
        .map((p) => `- [${p.type}] ${p.title} (${p.slug}) — tags: ${p.tags.join(', ') || 'none'}`)
        .join('\n');

  const client = createLLMClient(llmConfig);

  const selectPrompt = `You are a wiki librarian. Your job is to select the most relevant wiki pages to answer a user's question.

Below is the wiki index/catalog. Each line represents a page with its type, title, slug, and summary.

--- WIKI INDEX ---
${catalog}
--- END INDEX ---

User question: "${query}"

Instructions:
1. Select ONLY pages that are directly relevant to answering the question.
2. Consider both explicit matches and implicit connections (e.g., a question about "focus" should include pages about "attention" and "flow state" if they exist).
3. Prefer concept and entity pages over source pages when both cover the same topic.
4. Limit your selection to at most 6 pages. If fewer are relevant, select fewer.
5. Respond with ONLY a JSON array of slugs, like: ["concept-attention", "entity-cal-newport"]
6. If no pages are relevant, respond with: []`;

  try {
    const response = await client.chat([
      { role: 'system', content: selectPrompt },
      { role: 'user', content: query },
    ]);

    // Try to parse JSON from the response
    const jsonMatch = response.match(/\[[\s\S]*?\]/);
    if (jsonMatch) {
      const slugs = JSON.parse(jsonMatch[0]) as string[];
      // Validate: only return slugs that actually exist
      const validSlugs = new Set(pages.map((p) => p.slug));
      return slugs.filter((s) => validSlugs.has(s)).slice(0, 6);
    }
  } catch (err) {
    console.error('[chat] LLM page selection failed:', err);
  }

  // Fallback to keyword matching if LLM selection fails
  return fallbackKeywordMatch(query, pages);
}

/**
 * Fallback keyword matching when LLM selection fails.
 */
function fallbackKeywordMatch(
  query: string,
  pages: { slug: string; title: string; tags: string[]; content: string }[]
): string[] {
  const queryLower = query.toLowerCase();

  // Extract query tokens: space-separated words + Chinese character n-grams
  const tokens = new Set<string>();

  // English / space-separated words
  for (const word of queryLower.split(/\s+/).filter((w) => w.length >= 2)) {
    tokens.add(word);
  }

  // Chinese words: extract 2+ character sequences and their 2-grams
  const chineseSeqs = queryLower.match(/[一-鿿]{2,}/g);
  if (chineseSeqs) {
    for (const seq of chineseSeqs) {
      tokens.add(seq);
      for (let i = 0; i < seq.length - 1; i++) {
        tokens.add(seq.slice(i, i + 2));
      }
    }
  }

  const scored = pages.map((p) => {
    const text = `${p.slug} ${p.title} ${p.tags.join(' ')} ${p.content.slice(0, 500)}`.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (text.includes(token)) score += token.length;
    }
    return { slug: p.slug, score };
  });

  return scored
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((p) => p.slug);
}

function buildSystemPrompt(pages: { slug: string; title: string; content: string }[]): string {
  let prompt = `You are a knowledge base assistant. Answer questions based on the provided wiki context.\n\n`;

  if (pages.length > 0) {
    prompt += `Relevant wiki pages:\n\n`;
    for (const p of pages) {
      prompt += `--- ${p.title} ([[${p.slug}]]) ---\n${p.content}\n\n`;
    }
  }

  prompt += `When answering:\n- Cite relevant wiki pages using [[page-slug|Page Title]] format (e.g., [[concept-attention|Attention]])\n- NEVER write raw slugs like "concept-attention" in plain text — always use the [[slug|Title]] link format\n- ONLY create wiki links for pages explicitly listed above. Do NOT invent links for people, concepts, or topics that do not have their own wiki page in the provided context\n- If the wiki doesn't contain relevant information, say so clearly\n- Be concise but thorough\n`;

  return prompt;
}
