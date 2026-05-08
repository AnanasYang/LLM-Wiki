import { readdirSync, readFileSync, writeFileSync, statSync, existsSync, mkdirSync, unlinkSync } from 'fs';
import { join, relative, basename, extname } from 'path';
import matter from 'gray-matter';
import { WikiPage, SourceFile } from '@/types';
import { getProjectRoot } from './config';

const ROOT = getProjectRoot();
const RAW_DIR = join(ROOT, 'raw');
const WIKI_DIR = join(ROOT, 'wiki');
const ASSETS_DIR = join(RAW_DIR, 'assets');

export function ensureDirs(): void {
  if (!existsSync(RAW_DIR)) mkdirSync(RAW_DIR, { recursive: true });
  if (!existsSync(ASSETS_DIR)) mkdirSync(ASSETS_DIR, { recursive: true });
  if (!existsSync(WIKI_DIR)) mkdirSync(WIKI_DIR, { recursive: true });
}

export function listSources(): SourceFile[] {
  ensureDirs();
  const files = readdirSync(RAW_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'))
    .map((d) => {
      const path = join(RAW_DIR, d.name);
      const stat = statSync(path);
      const sourceSlugBase = d.name
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9一-龥]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase();
      const processed = existsSync(join(WIKI_DIR, `source-${sourceSlugBase}.md`));
      return {
        name: d.name,
        path: relative(ROOT, path),
        size: stat.size,
        modified: stat.mtime.toISOString(),
        processed,
      };
    })
    .sort((a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime());
  return files;
}

export function readSource(name: string): string {
  const path = join(RAW_DIR, name);
  if (!existsSync(path)) throw new Error(`Source not found: ${name}`);
  return readFileSync(path, 'utf-8');
}

export function saveSource(name: string, content: Buffer | string): void {
  ensureDirs();
  writeFileSync(join(RAW_DIR, name), content);
}

export function deleteSource(name: string): void {
  const path = join(RAW_DIR, name);
  if (existsSync(path)) unlinkSync(path);
}

export function listWikiPages(): WikiPage[] {
  ensureDirs();
  const pages: WikiPage[] = [];

  function scan(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        scan(path);
      } else if (entry.isFile() && extname(entry.name) === '.md') {
        const content = readFileSync(path, 'utf-8');
        const parsed = matter(content);
        const slug = relative(WIKI_DIR, path).replace(/\.md$/, '');
        pages.push({
          slug,
          title: parsed.data.title || basename(entry.name, '.md'),
          type: parsed.data.type || 'note',
          created: parsed.data.created || '',
          updated: parsed.data.updated || '',
          sources: parsed.data.sources || [],
          tags: parsed.data.tags || [],
          summary: parsed.data.summary || extractSummary(parsed.content),
          content: parsed.content,
          path: relative(ROOT, path),
        });
      }
    }
  }

  scan(WIKI_DIR);
  return pages.sort((a, b) => new Date(b.updated || b.created).getTime() - new Date(a.updated || a.created).getTime());
}

export function readWikiPage(slug: string): WikiPage | null {
  const path = join(WIKI_DIR, slug + '.md');
  if (!existsSync(path)) return null;
  const content = readFileSync(path, 'utf-8');
  const parsed = matter(content);
  return {
    slug,
    title: parsed.data.title || slug,
    type: parsed.data.type || 'note',
    created: parsed.data.created || '',
    updated: parsed.data.updated || '',
    sources: parsed.data.sources || [],
    tags: parsed.data.tags || [],
    summary: parsed.data.summary || extractSummary(parsed.content),
    content: parsed.content,
    path: relative(ROOT, path),
  };
}

export function writeWikiPage(slug: string, page: Partial<WikiPage> & { content: string }): void {
  ensureDirs();
  const path = join(WIKI_DIR, slug + '.md');
  const today = new Date().toISOString().split('T')[0];

  const frontmatter: Record<string, unknown> = {
    title: page.title || slug,
    type: page.type || 'note',
    created: page.created || today,
    updated: today,
    sources: page.sources || [],
  };
  if (page.tags !== undefined) {
    frontmatter.tags = page.tags;
  }
  if (page.summary) {
    frontmatter.summary = page.summary;
  }

  const fileContent = matter.stringify(page.content, frontmatter);
  writeFileSync(path, fileContent);
}

export function deleteWikiPage(slug: string): void {
  const path = join(WIKI_DIR, slug + '.md');
  if (existsSync(path)) unlinkSync(path);
}

export function findPagesBySource(sourceName: string): WikiPage[] {
  const allPages = listWikiPages();
  const cleanName = sourceName.replace(/\.[^.]+$/, '');
  return allPages.filter((p) => p.sources.includes(cleanName) || p.sources.includes(sourceName));
}

export function getWikiDir(): string {
  return WIKI_DIR;
}

export function getRawDir(): string {
  return RAW_DIR;
}

/**
 * Extract a one-sentence summary from markdown content.
 * Prefers the first meaningful paragraph (not a heading, not empty).
 * Falls back to first line if no good paragraph found.
 * Strips wiki links [[...]] for readability.
 */
function extractSummary(content: string): string {
  // Remove code blocks
  let cleaned = content.replace(/```[\s\S]*?```/g, '');
  // Remove inline code
  cleaned = cleaned.replace(/`[^`]+`/g, '');
  // Split into lines
  const lines = cleaned.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    // Skip headings, empty lines, list items, blockquotes, horizontal rules
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || /^\d+\./.test(trimmed)) continue;
    if (trimmed.startsWith('>')) continue;
    if (trimmed.startsWith('---')) continue;
    if (trimmed.startsWith('|')) continue;
    if (trimmed.startsWith('![')) continue;

    // Strip wiki links: [[slug|text]] → text, [[slug]] → slug
    let summary = trimmed
      .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

    // Truncate to ~120 chars, try to end at sentence boundary
    if (summary.length > 120) {
      const truncated = summary.slice(0, 120);
      const lastPeriod = truncated.lastIndexOf('。');
      const lastDot = truncated.lastIndexOf('. ');
      const cutAt = Math.max(lastPeriod, lastDot);
      if (cutAt > 60) {
        summary = truncated.slice(0, cutAt + 1);
      } else {
        summary = truncated + '…';
      }
    }

    return summary;
  }

  return '';
}

export function readSchema(): string {
  const path = join(ROOT, 'CLAUDE.md');
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf-8');
}

export function getBacklinks(targetSlug: string): Array<{ slug: string; title: string; type: string }> {
  const allPages = listWikiPages();
  const backlinks: Array<{ slug: string; title: string; type: string }> = [];

  for (const page of allPages) {
    if (page.slug === targetSlug) continue;
    const pattern = new RegExp(`\\[\\[${targetSlug}(?:\\|[^\\]]+)?\\]\\]`);
    if (pattern.test(page.content)) {
      backlinks.push({ slug: page.slug, title: page.title, type: page.type });
    }
  }
  return backlinks;
}

const TYPE_LABELS: Record<string, string> = {
  source: 'Sources',
  entity: 'Entities',
  concept: 'Concepts',
  synthesis: 'Syntheses',
  note: 'Notes',
  index: 'Indexes',
  log: 'Logs',
};

export function updateWikiIndex(): void {
  const pages = listWikiPages();
  const today = new Date().toISOString().split('T')[0];

  const byType: Record<string, typeof pages> = {};
  for (const p of pages) {
    if (p.type === 'index' || p.type === 'log') continue;
    if (!byType[p.type]) byType[p.type] = [];
    byType[p.type].push(p);
  }

  let content = `---
title: Wiki Index
type: index
created: 2026-04-30
updated: ${today}
---

# Wiki Index

A catalog of all wiki pages. Use this to navigate the knowledge base.

`;

  // Order types logically
  const typeOrder = ['source', 'concept', 'entity', 'synthesis', 'note'];
  for (const type of typeOrder) {
    const typePages = byType[type];
    if (!typePages || typePages.length === 0) continue;

    const label = TYPE_LABELS[type] || `${type.charAt(0).toUpperCase() + type.slice(1)}s`;
    content += `## ${label}\n\n`;

    for (const p of typePages) {
      const summary = p.summary || extractSummary(p.content);
      const safeSummary = summary.replace(/\n/g, ' ').trim();
      content += `- [[${p.slug}|${p.title}]] — ${safeSummary}\n`;
    }
    content += '\n';
  }

  content += `---\n\n*Last updated: ${today}*\n`;

  writeWikiPage('index', {
    title: 'Wiki Index',
    type: 'index',
    content,
  });
}

/**
 * Extract all wiki links [[...]] from markdown content.
 * Returns an array of { slug, label } objects.
 */
export function extractWikiLinks(content: string): Array<{ slug: string; label: string }> {
  const links: Array<{ slug: string; label: string }> = [];
  const seen = new Set<string>();

  // Match [[slug|label]] or [[slug]]
  const regex = /\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const slug = match[1].trim();
    const label = match[2] ? match[2].trim() : slug;
    if (!seen.has(slug)) {
      seen.add(slug);
      links.push({ slug, label });
    }
  }

  return links;
}
