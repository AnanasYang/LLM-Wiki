import { NextRequest, NextResponse } from 'next/server';
import { listWikiPages, readWikiPage, writeWikiPage, deleteWikiPage, getBacklinks, updateWikiIndex } from '@/lib/fs-utils';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('slug');

  if (slug) {
    const page = readWikiPage(slug);
    if (!page) {
      return NextResponse.json({ error: 'Page not found' }, { status: 404 });
    }
    const backlinks = getBacklinks(slug);
    return NextResponse.json({ page, backlinks });
  }

  let pages = listWikiPages().filter((p) => p.type !== 'index' && p.type !== 'log');
  const tag = searchParams.get('tag');
  if (tag) {
    pages = pages.filter((p) => p.tags.includes(tag));
  }
  return NextResponse.json({ pages });
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { slug, ...pageData } = body;

  if (!slug) {
    return NextResponse.json({ error: 'Slug is required' }, { status: 400 });
  }

  // Preserve existing tags if not explicitly provided
  const existing = readWikiPage(slug);
  if (existing && pageData.tags === undefined) {
    pageData.tags = existing.tags;
  }

  writeWikiPage(slug, pageData);
  if (pageData.type !== 'index' && pageData.type !== 'log') {
    updateWikiIndex();
  }
  const page = readWikiPage(slug);
  return NextResponse.json({ page });
}

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('slug');

  if (!slug) {
    return NextResponse.json({ error: 'Slug is required' }, { status: 400 });
  }

  deleteWikiPage(slug);
  return NextResponse.json({ success: true });
}
