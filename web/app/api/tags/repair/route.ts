import { NextRequest, NextResponse } from 'next/server';
import { listWikiPages, readWikiPage, writeWikiPage } from '@/lib/fs-utils';
import { normalizeTags } from '@/lib/tags';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const { dryRun = false } = body;

  const pages = listWikiPages().filter((p) => p.type !== 'index' && p.type !== 'log');
  const results: Array<{
    slug: string;
    title: string;
    before: string[];
    after: string[];
    changed: boolean;
    removed: string[];
  }> = [];

  for (const page of pages) {
    const before = page.tags || [];
    const after = normalizeTags(before);
    const changed = JSON.stringify(before.sort()) !== JSON.stringify(after.sort());
    const removed = before.filter((t) => !after.includes(t));

    if (changed) {
      results.push({ slug: page.slug, title: page.title, before, after, changed, removed });

      if (!dryRun) {
        const existing = readWikiPage(page.slug);
        if (existing) {
          writeWikiPage(page.slug, {
            title: existing.title,
            type: existing.type,
            content: existing.content,
            sources: existing.sources,
            tags: after,
          });
        }
      }
    }
  }

  return NextResponse.json({
    dryRun,
    totalPages: pages.length,
    repairedPages: results.length,
    changes: results,
  });
}

export async function GET() {
  return NextResponse.json({ message: 'POST to /api/tags/repair with { dryRun: true } to preview, { dryRun: false } to apply' });
}
