import { NextRequest, NextResponse } from 'next/server';
import { batchMatchTagsLocal, loadTagOntology, normalizeTags } from '@/lib/tags';
import { loadConfig } from '@/lib/config';
import { createLLMClient } from '@/lib/llm';
import { listWikiPages, readWikiPage, writeWikiPage } from '@/lib/fs-utils';

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { scope = 'empty-only', types, useLLM = true } = body;

  try {
    // Step 1: Local keyword matching (always runs)
    const localResults = batchMatchTagsLocal(scope, types);

    // Step 2: LLM inference for pages with few tags
    let llmResults: Array<{ slug: string; title: string; previousTags: string[]; newTags: string[]; method: 'llm-infer' }> = [];

    if (useLLM) {
      const config = loadConfig();
      if (config) {
        const client = createLLMClient(config.llm);
        const ontology = loadTagOntology();

        // Find pages that need LLM help (fewer than 2 tags after local matching)
        const pagesNeedingLLM = localResults.filter((r) => r.newTags.length < 2);

        // Process in batches of 5
        const BATCH_SIZE = 5;
        for (let i = 0; i < pagesNeedingLLM.length; i += BATCH_SIZE) {
          const batch = pagesNeedingLLM.slice(i, i + BATCH_SIZE);

          const tagList = ontology.tags.map((t) =>
            `- ${t.canonical} (${t.display}) [domain: ${t.domain}, level: ${t.level}]`
          ).join('\n');

          const pagesBlock = batch.map((r, idx) => {
            const page = readWikiPage(r.slug);
            const content = page?.content || '';
            const excerpt = content.slice(0, 2000);
            return `--- PAGE ${idx + 1} ---\nslug: ${r.slug}\ntitle: ${r.title}\nexcerpt:\n${excerpt}\n---`;
          }).join('\n\n');

          const prompt = `You are a taxonomy expert. Given the following available tags, assign the most appropriate tags to each wiki page.

Available tags (use canonical names only):
${tagList}

Rules:
1. Assign 1-4 tags per page. Be selective — only assign tags that are genuinely relevant.
2. Use the canonical name (kebab-case) from the list above.
3. If a page doesn't fit any tag well, return an empty array.
4. Prefer broader tags over hyper-specific ones unless the page is clearly about the specific topic.

${pagesBlock}

Respond in this exact JSON format:
{
  "page1": ["canonical-tag-1", "canonical-tag-2"],
  "page2": [...],
  ...
}`;

          try {
            const response = await client.chat([
              { role: 'user', content: prompt },
            ]);

            // Extract JSON
            let jsonStr = response;
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (jsonMatch) jsonStr = jsonMatch[0];

            const parsed = JSON.parse(jsonStr);

            for (let j = 0; j < batch.length; j++) {
              const pageResult = batch[j];
              const key = `page${j + 1}`;
              const inferredTags: string[] = parsed[key] || [];
              const normalized = normalizeTags(inferredTags);

              const page = readWikiPage(pageResult.slug);
              if (page) {
                const merged = [...new Set([...(page.tags || []), ...normalized])];
                writeWikiPage(pageResult.slug, { ...page, tags: merged });
              }

              llmResults.push({
                slug: pageResult.slug,
                title: pageResult.title,
                previousTags: pageResult.previousTags,
                newTags: normalized,
                method: 'llm-infer',
              });
            }
          } catch (err) {
            console.error(`[BatchRetag] LLM batch ${i / BATCH_SIZE + 1} failed:`, err);
          }
        }
      }
    }

    // Build report
    const allSlugs = new Set([...localResults.map((r) => r.slug), ...llmResults.map((r) => r.slug)]);
    const totalPages = allSlugs.size;
    const pagesWithNewTags = localResults.filter((r) => r.newTags.length > 0).length;
    const pagesWithLLM = llmResults.filter((r) => r.newTags.length > 0).length;
    const stillEmpty = localResults.filter((r) => {
      const llmMatch = llmResults.find((l) => l.slug === r.slug);
      const total = r.newTags.length + (llmMatch?.newTags.length || 0);
      return total === 0;
    }).length;

    return NextResponse.json({
      success: true,
      summary: {
        totalPages,
        pagesWithNewTags,
        pagesWithLLM,
        stillEmpty,
      },
      localResults: localResults.filter((r) => r.newTags.length > 0),
      llmResults: llmResults.filter((r) => r.newTags.length > 0),
    });
  } catch (error) {
    console.error('[BatchRetag] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
