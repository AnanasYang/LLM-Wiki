import { NextRequest, NextResponse } from 'next/server';
import { listSources, readSource, saveSource, deleteSource, findPagesBySource, deleteWikiPage, writeWikiPage, listWikiPages } from '@/lib/fs-utils';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const name = searchParams.get('name');

  if (name) {
    try {
      const content = readSource(name);
      return NextResponse.json({ name, content });
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }
  }

  const sources = listSources();
  return NextResponse.json({ sources });
}

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const file = formData.get('file') as File;

  if (!file) {
    return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  }

  if (/\.pdf$/i.test(file.name)) {
    return NextResponse.json({ error: '暂不支持 PDF 格式，请转换为 Markdown 或纯文本后上传' }, { status: 400 });
  }

  const bytes = await file.arrayBuffer();
  const buffer = Buffer.from(bytes);
  saveSource(file.name, buffer);

  return NextResponse.json({ success: true, name: file.name });
}

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const name = searchParams.get('name');

  if (!name) {
    return NextResponse.json({ error: 'No name provided' }, { status: 400 });
  }

  // Delete the raw source file
  deleteSource(name);

  // Cascade delete: find all wiki pages linked to this source
  const linkedPages = findPagesBySource(name);
  const deletedPages: string[] = [];
  const cleanedPages: string[] = [];
  const sourceRef = name.replace(/\.[^.]+$/, '');

  for (const page of linkedPages) {
    if (page.type === 'source') {
      // Source pages are always deleted when their source is removed
      deleteWikiPage(page.slug);
      deletedPages.push(page.slug);
    } else {
      // For entity/concept pages: remove this source from their sources list
      const remainingSources = page.sources.filter(
        (s) => s !== sourceRef && s !== name
      );

      if (remainingSources.length === 0) {
        // No remaining sources — delete the orphan page
        deleteWikiPage(page.slug);
        deletedPages.push(page.slug);
      } else {
        // Update the page with cleaned sources list
        writeWikiPage(page.slug, {
          title: page.title,
          type: page.type as any,
          content: page.content,
          sources: remainingSources,
        });
        cleanedPages.push(page.slug);
      }
    }
  }

  // Update index.md to reflect changes
  const pages = listWikiPages();
  const today = new Date().toISOString().split('T')[0];
  const byType: Record<string, typeof pages> = {};
  for (const p of pages) {
    if (!byType[p.type]) byType[p.type] = [];
    byType[p.type].push(p);
  }

  let indexContent = '# Wiki Index\n\n';
  for (const [type, typePages] of Object.entries(byType)) {
    indexContent += `## ${type.charAt(0).toUpperCase() + type.slice(1)}s\n\n`;
    for (const p of typePages) {
      indexContent += `- [[${p.slug}|${p.title}]] — ${p.content.slice(0, 100).replace(/\n/g, ' ')}...\n`;
    }
    indexContent += '\n';
  }
  indexContent += `---\n\n*Last updated: ${today}*\n`;

  writeWikiPage('index', {
    title: 'Wiki Index',
    type: 'index',
    content: indexContent,
  });

  return NextResponse.json({
    success: true,
    deletedPages,
    cleanedPages,
  });
}
