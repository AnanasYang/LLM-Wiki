import { NextRequest, NextResponse } from 'next/server';
import { loadConfig } from '@/lib/config';
import { readSource, readSchema, readWikiPage, writeWikiPage, listWikiPages, updateWikiIndex } from '@/lib/fs-utils';
import { createLLMClient } from '@/lib/llm';
import { normalizeTagsWithAutoExpand, formatTagPrompt } from '@/lib/tags';
import { readIngestStatus, writeIngestStatus } from '@/lib/ingest-status';
import { ChatMessage } from '@/types';

const VALID_TYPES = ['source', 'entity', 'concept', 'synthesis', 'note', 'index', 'log'] as const;

export async function POST(request: NextRequest) {
  const config = loadConfig();
  if (!config) {
    return NextResponse.json({ error: 'LLM not configured. Go to Settings first.' }, { status: 400 });
  }

  const body = await request.json();
  const { sourceName } = body;

  if (!sourceName) {
    return NextResponse.json({ error: 'Source name is required' }, { status: 400 });
  }

  const currentStatus = readIngestStatus();
  if (currentStatus.active) {
    return NextResponse.json(
      { error: `已有任务在处理中: ${currentStatus.sourceName || 'unknown'}` },
      { status: 409 }
    );
  }

  // Start background task — do NOT await. Processing continues even if client disconnects.
  void runIngest(sourceName, config);

  // Return a stream that polls the status file and pushes NDJSON updates
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let lastStage = '';
      let lastCompletedCount = 0;
      let closed = false;

      const push = () => {
        if (closed) return;

        try {
          const status = readIngestStatus();
          const currentCompletedCount = status.completedPages?.length || 0;

          // Push pageReady events for newly completed pages
          if (currentCompletedCount > lastCompletedCount && status.completedPages) {
            for (let i = lastCompletedCount; i < currentCompletedCount; i++) {
              const page = status.completedPages[i];
              controller.enqueue(encoder.encode(JSON.stringify({
                stage: 'pageReady',
                message: `已完成: ${page.title}`,
                slug: page.slug,
                title: page.title,
              }) + '\n'));
            }
            lastCompletedCount = currentCompletedCount;
          }

          // Push stage changes
          if (status.stage !== lastStage) {
            lastStage = status.stage;
            const data: Record<string, unknown> = {
              stage: status.stage,
              message: status.message,
              current: status.current,
              total: status.total,
            };
            if (status.result) {
              data.pagesCreated = status.result.pagesCreated;
              data.pagesUpdated = status.result.pagesUpdated;
            }
            controller.enqueue(encoder.encode(JSON.stringify(data) + '\n'));
          }

          // Close stream when task finishes
          if (!status.active && (status.stage === 'done' || status.stage === 'error')) {
            closed = true;
            clearInterval(interval);
            controller.close();
          }
        } catch {
          closed = true;
          clearInterval(interval);
          controller.close();
        }
      };

      const interval = setInterval(push, 800);
      push(); // immediate first push
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-cache',
    },
  });
}

async function runIngest(sourceName: string, config: NonNullable<ReturnType<typeof loadConfig>>) {
  const ingestStart = Date.now();

  try {
    writeIngestStatus({
      active: true,
      sourceName,
      stage: 'start',
      message: `开始读取资料: ${sourceName}`,
      startedAt: new Date().toISOString(),
      result: null,
      completedPages: [],
      current: undefined,
      total: undefined,
    });
    console.log(`[Ingest] ===== START ${sourceName} =====`);

    const sourceContent = readSource(sourceName);

    // Guard: reject unsupported file types
    if (/\.pdf$/i.test(sourceName)) {
      writeIngestStatus({
        active: false,
        stage: 'error',
        message: '暂不支持 PDF 格式，请转换为 Markdown 或纯文本后处理',
      });
      return;
    }

    // Guard: reject oversized text
    if (sourceContent.length > 500_000) {
      writeIngestStatus({
        active: false,
        stage: 'error',
        message: `文件内容过长（${(sourceContent.length / 1024).toFixed(0)}KB），请拆分为多个小文件或提取核心内容`,
      });
      return;
    }

    writeIngestStatus({ stage: 'reading', message: '读取 schema 和现有页面...' });
    const schema = readSchema();
    const allPages = listWikiPages();

    const indexPage = readWikiPage('index');
    const indexContent = indexPage?.content || '';

    writeIngestStatus({ stage: 'analyzing', message: '查找相关页面...' });

    const client = createLLMClient(config.llm);
    let sourceSlugBase = sourceName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9一-龥]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    if (sourceSlugBase.length > 60) {
      sourceSlugBase = sourceSlugBase.slice(0, 60).replace(/-+$/, '');
    }

    writeIngestStatus({ stage: 'retrieving', message: '检索相关页面...' });
    const retrieveStart = Date.now();
    const relatedPages = await retrieveRelevantPages(sourceContent, allPages, client);
    console.log(`[Ingest] Retrieval done in ${Date.now() - retrieveStart}ms, found ${relatedPages.length} related pages`);

    const tagPrompt = formatTagPrompt();

    // Phase 1: Planning
    writeIngestStatus({ stage: 'planning', message: '制定页面计划...' });
    const planPrompt = `You are a wiki planning agent. Given a source document and existing wiki context, create a detailed plan for wiki pages.

Schema rules:
${schema || 'No schema defined yet.'}

Wiki Index:
${indexContent.slice(0, 2000) || 'No index available.'}

Related existing pages:
${relatedPages.length > 0 ? relatedPages.filter(Boolean).map((p) => `--- ${p!.slug} ---\n${p!.title} (${p!.type})\n${p!.content.slice(0, 800)}`).join('\n\n') : 'No closely related pages found.'}

TAG ONTOLOGY:
优先使用已有标签。使用 canonical 名称（kebab-case）。
${tagPrompt || 'No tags defined yet.'}

Source document (${sourceContent.length} chars):
${sourceContent.slice(0, 12_000)}${sourceContent.length > 12_000 ? '\n... (truncated)' : ''}

CRITICAL RULES:
1. 你是 wiki 规划专家。通读全文后，自主判断需要生成多少页面、什么类型。不要人为限制，也不要硬凑。
2. 必须有 1 篇 source 导读页（type: source, slug: source-${sourceSlugBase}）。这是这篇资料的"知识入口"，结构：①资料概述 ②内容结构/关键论点 ③关键概念&实体索引（链接到各 concept/entity 页）④方法论提炼（如有）。注意：source 页是"导读"不是"极简摘要"，对重要且复杂的概念/方法必须给出足够充实的描述，不能蜻蜓点水。
3. 只为有实质内容（至少能写 3-5 段）的主题生成页面。不要为仅在文中一笔带过的事物生成页面。
4. synthesis 页是可选的。只有当资料中出现了跨章节、可被迁移到其他场景、具有通用指导价值的框架或思维模式时，才生成 synthesis 页。不要为了凑数量而生成。
5. 如果资料中的人物、组织、产品有实质性描述，生成 entity 页。
6. 如果资料中的理论、方法、模式具有可复用性，生成 concept 页。
7. 页面数量由资料 richness 决定：内容丰富就多生成，内容单薄就少生成。
8. For each page that overlaps with an existing page, action=update and use the SAME slug.
9. Outline must have 3-5 specific bullet points. Each point should be substantive enough to require a full paragraph.
10. Slug max 60 chars, kebab-case. Title concise and clear.
11. Tags: 2-5 relevant canonical tags. Prefer existing tags.
12. Language: outline in same language as source.

Format:
=== PLAN ===
slug: example-slug
title: Example Title
type: concept
action: create
outline: Background and motivation | Core methodology | Key findings | Practical applications
tags: ai, machine-learning
=== END PLAN ===`;

    const planMessages: ChatMessage[] = [
      { role: 'system', content: planPrompt },
      { role: 'user', content: `Create a wiki update plan for: ${sourceName}` },
    ];

    console.log(`[Ingest] Phase 1: Planning for ${sourceName} (source length: ${sourceContent.length})`);
    const planStart = Date.now();
    const planResponse = await client.chat(planMessages);
    console.log(`[Ingest] Planning LLM call done in ${Date.now() - planStart}ms, response length: ${planResponse.length}`);

    let planPages = parsePlanFromResponse(planResponse);

    // Filter out empty plans
    const beforeFilter = planPages.length;
    planPages = planPages.filter((p) => p.outline.length > 0 && p.slug && p.title);
    if (planPages.length < beforeFilter) {
      console.log(`[Ingest] Filtered out ${beforeFilter - planPages.length} empty plans`);
    }

    console.log(`[Ingest] Plan: ${planPages.length} pages:`, planPages.map(p => `${p.slug}(${p.action},${p.type})`).join(', '));

    if (planPages.length === 0) {
      writeIngestStatus({
        active: false,
        stage: 'error',
        message: 'LLM did not return a valid plan. Check the response format.',
      });
      return;
    }

    writeIngestStatus({
      stage: 'generating',
      message: `计划完成，开始生成 ${planPages.length} 个页面...`,
      completedPages: [],
      current: undefined,
      total: planPages.length,
    });

    // Build available link registry for all pages
    const availableLinks = [
      ...planPages.map(p => ({ slug: p.slug, title: p.title, type: p.type })),
      ...relatedPages.filter(Boolean).map(p => ({ slug: p!.slug, title: p!.title, type: p!.type })),
    ].filter((link, i, arr) => arr.findIndex(l => l.slug === link.slug) === i);

    // Phase 2: Parallel generation
    const generatedPages: Page[] = [];

    await runWithConcurrency(planPages, 3, async (plan, i) => {
      writeIngestStatus({
        stage: 'generating',
        message: `生成页面 ${i + 1}/${planPages.length}: ${plan.title}`,
        current: i + 1,
        total: planPages.length,
      });

      const existing = plan.action === 'update' ? readWikiPage(plan.slug) : null;
      const genPrompt = createGenerationPrompt(plan, sourceContent, existing, availableLinks);

      console.log(`[Ingest] [${i + 1}/${planPages.length}] Generating: ${plan.slug} (${plan.action})`);
      const genStart = Date.now();
      const content = await client.chat([
        { role: 'system', content: genPrompt },
        { role: 'user', content: `Write the complete wiki page content for "${plan.title}".` },
      ]);
      console.log(`[Ingest] [${i + 1}/${planPages.length}] Generated ${plan.slug} in ${Date.now() - genStart}ms, content length: ${content.length}`);

      generatedPages.push({
        slug: plan.slug,
        title: plan.title,
        type: plan.type,
        tags: plan.tags,
        content: content.trim().replace(/^```(?:markdown)?\n?|\n?```$/g, ''),
      });

      // Append to completedPages
      const currentStatus = readIngestStatus();
      writeIngestStatus({
        completedPages: [...(currentStatus.completedPages || []), { slug: plan.slug, title: plan.title }],
      });
    });

    // Sort to maintain plan order
    generatedPages.sort((a, b) => {
      const ai = planPages.findIndex(p => p.slug === a.slug);
      const bi = planPages.findIndex(p => p.slug === b.slug);
      return ai - bi;
    });

    writeIngestStatus({ stage: 'writing', message: `写入 ${generatedPages.length} 个 wiki 页面...` });
    const pagesCreated: string[] = [];
    const pagesUpdated: string[] = [];

    for (const page of generatedPages) {
      try {
        const validType = VALID_TYPES.includes(page.type as any) ? page.type as any : 'note';
        const cleanTitle = page.title.replace(/^["'](.+)["']$/, '$1').trim();
        const sourceRef = sourceName.replace(/\.[^.]+$/, '');

        const existing = readWikiPage(page.slug);
        const existingSources = new Set(existing?.sources || []);
        existingSources.add(sourceRef);

        const existingTagsArr = existing?.tags || [];
        const { known, created } = normalizeTagsWithAutoExpand(
          page.tags || [],
          { existingTags: existingTagsArr }
        );
        if (created.length > 0) {
          console.log(`[Ingest] Auto-created tags for ${page.slug}: ${created.join(', ')}`);
        }
        const allTags = new Set([...existingTagsArr, ...known, ...created]);

        writeWikiPage(page.slug, {
          title: cleanTitle,
          type: validType,
          content: page.content,
          sources: Array.from(existingSources),
          tags: Array.from(allTags),
        });

        if (existing) {
          pagesUpdated.push(page.slug);
        } else {
          pagesCreated.push(page.slug);
        }
        console.log(`[Ingest] Wrote page: ${page.slug} (${existing ? 'updated' : 'new'})`);
      } catch (e) {
        console.error(`[Ingest] Failed to write page ${page.slug}:`, e);
      }
    }

    // Clean up invalid wiki links in all generated pages
    const allSlugsAfterWrite = new Set(listWikiPages().map(p => p.slug));
    for (const page of generatedPages) {
      const existingPage = readWikiPage(page.slug);
      if (!existingPage) continue;
      const cleanedContent = cleanupInvalidLinks(existingPage.content, allSlugsAfterWrite);
      if (cleanedContent !== existingPage.content) {
        console.log(`[Ingest] Cleaned invalid links in ${page.slug}`);
        writeWikiPage(page.slug, {
          title: existingPage.title,
          type: existingPage.type as any,
          content: cleanedContent,
          sources: existingPage.sources,
          tags: existingPage.tags,
        });
      }
    }

    writeIngestStatus({ stage: 'indexing', message: '更新索引和日志...' });
    updateWikiIndex();
    appendLog(sourceName, pagesCreated, pagesUpdated);

    console.log(`[Ingest] ===== DONE ${sourceName} in ${Date.now() - ingestStart}ms =====`);

    writeIngestStatus({
      active: false,
      stage: 'done',
      message: `完成！创建 ${pagesCreated.length} 个页面，更新 ${pagesUpdated.length} 个页面`,
      result: { pagesCreated, pagesUpdated },
      current: undefined,
      total: undefined,
    });
  } catch (error) {
    console.error(`[Ingest] Error after ${Date.now() - ingestStart}ms:`, error);
    writeIngestStatus({
      active: false,
      stage: 'error',
      message: error instanceof Error ? error.message : 'Unknown error during ingest',
      current: undefined,
      total: undefined,
    });
  }
}

function appendLog(sourceName: string, created: string[], updated: string[]) {
  const today = new Date().toISOString().split('T')[0];
  const existing = readWikiPage('log');

  let content = existing?.content || '';
  if (!content.includes('# Wiki Log')) {
    content = `---\ntitle: Wiki Log\ntype: log\ncreated: 2026-04-30\nupdated: ${today}\n---\n\n# Wiki Log\n\n`;
  }

  const entry = `## [${today}] ingest | ${sourceName}\n\n- Pages created: ${created.join(', ') || 'none'}\n- Pages updated: ${updated.join(', ') || 'none'}\n\n`;
  content = content.replace(/(# Wiki Log\n\n)/, `$1${entry}`);

  writeWikiPage('log', {
    title: 'Wiki Log',
    type: 'log',
    content,
  });
}

type Page = { slug: string; title: string; type: string; tags: string[]; content: string };

type PlanPage = {
  slug: string;
  title: string;
  type: string;
  action: 'create' | 'update';
  outline: string[];
  tags: string[];
};

async function retrieveRelevantPages(
  sourceContent: string,
  allPages: { slug: string; title: string; type: string; tags: string[] }[],
  client: { chat: (messages: ChatMessage[]) => Promise<string> }
): Promise<ReturnType<typeof readWikiPage>[]> {
  const catalog = allPages
    .filter((p) => p.type !== 'index' && p.type !== 'log')
    .map((p) => `- ${p.slug}: ${p.title} (${p.type}) [${p.tags.join(', ')}]`)
    .join('\n');

  const prompt = `You are a wiki retrieval agent. Given a catalog of existing wiki pages and a source document preview, identify pages whose topics overlap with the source.

Catalog:
${catalog || '(empty)'}

Source preview (first 3000 chars):
${sourceContent.slice(0, 3000)}

CRITICAL: Respond ONLY with a comma-separated list of relevant slugs. No explanation, no markdown, no code blocks.
If no overlap, respond with the word EMPTY.
Examples:
entity-anthropic, concept-rag
concept-retrieval-augmented-generation
EMPTY`;

  try {
    const response = (await client.chat([{ role: 'system', content: prompt }])).trim();
    console.log('[Ingest] Retrieval response:', response);

    if (response.toLowerCase() === 'empty') return [];

    const slugs = response
      .split(/[,\n]+/)
      .map((s) => s.trim().replace(/^["']|["']$/g, '').replace(/[()]/g, ''))
      .filter((s) => s.length > 0);

    const result = [];
    for (const slug of slugs) {
      const page = readWikiPage(slug);
      if (page) result.push(page);
    }
    return result;
  } catch (err) {
    console.error('[Ingest] Retrieval failed:', err);
    return [];
  }
}

function parsePlanFromResponse(response: string): PlanPage[] {
  const plans: PlanPage[] = [];
  const blocks = response.split(/===\s*PLAN\s*===/);

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    const endIdx = trimmed.indexOf('=== END PLAN ===');
    const content = endIdx >= 0 ? trimmed.slice(0, endIdx).trim() : trimmed;

    const slugMatch = content.match(/^slug:\s*(.+)$/m);
    const titleMatch = content.match(/^title:\s*(.+)$/m);
    const typeMatch = content.match(/^type:\s*(.+)$/m);
    const actionMatch = content.match(/^action:\s*(.+)$/m);
    const outlineMatch = content.match(/^outline:\s*(.+)$/m);
    const tagsMatch = content.match(/^tags:\s*(.+)$/m);

    if (slugMatch && titleMatch) {
      plans.push({
        slug: slugMatch[1].trim(),
        title: titleMatch[1].trim(),
        type: typeMatch ? typeMatch[1].trim() : 'note',
        action: actionMatch ? (actionMatch[1].trim() as 'create' | 'update') : 'create',
        outline: outlineMatch ? outlineMatch[1].split('|').map((s) => s.trim()).filter(Boolean) : [],
        tags: tagsMatch ? tagsMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
      });
    }
  }

  return plans;
}

function createGenerationPrompt(
  plan: PlanPage,
  sourceContent: string,
  existingPage: ReturnType<typeof readWikiPage>,
  availableLinks: { slug: string; title: string; type: string }[]
): string {
  const outlineText = plan.outline.map((o, i) => `${i + 1}. ${o}`).join('\n');

  const linksText = availableLinks.length > 0
    ? availableLinks.map(l => `- [[${l.slug}]] — ${l.title}（${l.type}）`).join('\n')
    : '（无可用链接）';

  let prompt = `You are a wiki writer. Write a complete, substantial wiki page.

Page: ${plan.slug}
Title: ${plan.title}
Type: ${plan.type}

Outline (cover ALL points thoroughly):
${outlineText}

${existingPage ? `Existing page content (PRESERVE all existing information, integrate new content naturally):
${existingPage.content}\n\n` : ''}Source material:
${sourceContent}

AVAILABLE WIKI LINKS — You may ONLY use links from this list. Do NOT invent links.
${linksText}

CRITICAL:
1. Write at least 3-5 substantial paragraphs covering ALL outline points.
2. Use [[page-slug]] for cross-references. ONLY use slugs from the AVAILABLE WIKI LINKS list above.
3. Write in the SAME LANGUAGE as the source document.
4. Do NOT include frontmatter/slug/title/type/tags in the output. Output ONLY the markdown content body.
5. Do NOT wrap output in markdown code blocks.`;

  // Special guidance for source pages
  if (plan.type === 'source') {
    prompt += `\n\nSPECIAL GUIDANCE for source page:\nThis is the "hub page" for this source document. Structure it as:\n- **资料概述**: What is this source about, its origin, core thesis\n- **内容结构**: Key sections/arguments with adequate depth\n- **关键概念 & 实体索引**: Link to concept/entity pages using [[slug]]. For each important concept, give a SUBSTANTIAL description (not just a one-liner) before linking.\n- **方法论提炼** (if applicable): Brief note on transferable frameworks, with link to synthesis page if one exists.\n\nImportant: This is a GUIDE/INDEX page, not a minimal abstract. Important and complex concepts must be described thoroughly.`;
  }

  return prompt;
}

function cleanupInvalidLinks(content: string, validSlugs: Set<string>): string {
  return content.replace(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (match, slug, label) => {
    const cleanSlug = slug.trim();
    if (validSlugs.has(cleanSlug)) {
      return match;
    }
    return label ? label.trim() : cleanSlug;
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i], i);
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);
  return results;
}
