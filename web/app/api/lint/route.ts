import { NextRequest, NextResponse } from 'next/server';
import { loadConfig } from '@/lib/config';
import { listWikiPages, extractWikiLinks } from '@/lib/fs-utils';
import { createLLMClient } from '@/lib/llm';

export async function POST(request: NextRequest) {
  const config = loadConfig();
  if (!config) {
    return NextResponse.json({ error: 'LLM not configured. Go to Settings first.' }, { status: 400 });
  }

  try {
    const pages = listWikiPages().filter((p) => p.type !== 'index' && p.type !== 'log');

    if (pages.length === 0) {
      return NextResponse.json({ issues: [], summary: 'No wiki pages to lint.' });
    }

    // Build wiki graph for structural analysis
    const allSlugs = new Set(pages.map((p) => p.slug));
    const incomingLinks = new Map<string, string[]>();
    const outgoingLinks = new Map<string, string[]>();

    for (const page of pages) {
      const links = extractWikiLinks(page.content);
      const outgoing = links.map((l) => l.slug).filter((s) => allSlugs.has(s));
      outgoingLinks.set(page.slug, outgoing);

      for (const link of outgoing) {
        if (!incomingLinks.has(link)) incomingLinks.set(link, []);
        incomingLinks.get(link)!.push(page.slug);
      }
    }

    // Structural issues (computed without LLM)
    const structuralIssues: Array<{ type: string; severity: string; description: string; slugs: string[] }> = [];

    // Orphan pages: no incoming links
    for (const page of pages) {
      const incoming = incomingLinks.get(page.slug) || [];
      if (incoming.length === 0 && page.type !== 'source') {
        structuralIssues.push({
          type: 'orphan',
          severity: 'warning',
          description: `Page "${page.title}" has no incoming links. Consider linking it from related pages.`,
          slugs: [page.slug],
        });
      }
    }

    // Missing pages: linked but don't exist
    for (const page of pages) {
      const links = extractWikiLinks(page.content);
      for (const link of links) {
        if (!allSlugs.has(link.slug)) {
          structuralIssues.push({
            type: 'missing-page',
            severity: 'info',
            description: `Page "${page.title}" links to [[${link.slug}]] which does not exist.`,
            slugs: [page.slug],
          });
        }
      }
    }

    // Deduplicate missing-page issues
    const seenMissing = new Set<string>();
    const dedupedStructural = structuralIssues.filter((issue) => {
      if (issue.type === 'missing-page') {
        const key = `${issue.slugs[0]}-${issue.description}`;
        if (seenMissing.has(key)) return false;
        seenMissing.add(key);
      }
      return true;
    });

    // Semantic issues: use LLM to check for contradictions and staleness
    const client = createLLMClient(config.llm);

    // Build a compact summary of all pages for the LLM
    const pageSummaries = pages
      .map((p) => `--- ${p.slug} (${p.type}) ---\n${p.content.slice(0, 600)}`)
      .join('\n\n');

    const lintPrompt = `You are a wiki quality inspector. Review the following wiki pages and identify issues.

IMPORTANT: The content shown for each page is TRUNCATED to the first ~600 characters for context efficiency. Do NOT report pages as "incomplete" simply because the content cuts off — that is an artifact of this inspection format. Only report genuinely incomplete pages if the content itself appears to be a stub (e.g., empty sections, placeholder text, "TODO", or very short content that is clearly not a full article even accounting for truncation).

Focus on:
1. CONTRADICTIONS: The same fact stated differently in different pages
2. STALE CLAIMS: Claims that may be outdated (check dates in content)
3. MISSING CONCEPTS: Important concepts mentioned but lacking their own page
4. INCOMPLETE PAGES: Only genuine stubs or pages with empty sections — NOT truncation artifacts
5. MISSING CROSS-REFERENCES: Pages that should link to each other but don't

Respond with a JSON array of issues. Each issue must have:
- type: "contradiction" | "stale" | "missing-concept" | "incomplete" | "missing-link"
- severity: "error" | "warning" | "info"
- description: a clear explanation of the issue
- slugs: array of relevant page slugs

Example response:
[
  {
    "type": "contradiction",
    "severity": "error",
    "description": "Page A says X was founded in 2015, but Page B says 2016.",
    "slugs": ["entity-a", "entity-b"]
  }
]

If no issues found, respond with: []`;

    let semanticIssues: Array<{ type: string; severity: string; description: string; slugs: string[] }> = [];

    try {
      const response = await client.chat([
        { role: 'system', content: lintPrompt },
        { role: 'user', content: pageSummaries },
      ]);

      const jsonMatch = response.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        semanticIssues = JSON.parse(jsonMatch[0]);
      }
    } catch (err) {
      console.error('[Lint] LLM analysis failed:', err);
    }

    const allIssues = [...dedupedStructural, ...semanticIssues];

    // Summary stats
    const bySeverity = { error: 0, warning: 0, info: 0 };
    for (const issue of allIssues) {
      bySeverity[issue.severity as keyof typeof bySeverity] =
        (bySeverity[issue.severity as keyof typeof bySeverity] || 0) + 1;
    }

    return NextResponse.json({
      issues: allIssues,
      summary: `Found ${allIssues.length} issues: ${bySeverity.error} errors, ${bySeverity.warning} warnings, ${bySeverity.info} info.`,
      stats: {
        totalPages: pages.length,
        orphanPages: dedupedStructural.filter((i) => i.type === 'orphan').length,
        missingPages: dedupedStructural.filter((i) => i.type === 'missing-page').length,
        ...bySeverity,
      },
    });
  } catch (error) {
    console.error('[Lint] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error during lint' },
      { status: 500 }
    );
  }
}
