import { NextRequest, NextResponse } from 'next/server';
import { readSource, getRawDir } from '@/lib/fs-utils';
import { writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import crypto from 'crypto';

const EXTERNAL_IMAGE_RE = /!\[.*?\]\((https?:\/\/[^\s)]+)\)/g;

export async function POST(request: NextRequest) {
  const body = await request.json();
  const { name } = body;

  if (!name) {
    return NextResponse.json({ error: 'Source name is required' }, { status: 400 });
  }

  const rawDir = getRawDir();
  const assetsDir = join(rawDir, 'assets');

  let content: string;
  try {
    content = readSource(name);
  } catch {
    return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  }

  const matches = [...content.matchAll(EXTERNAL_IMAGE_RE)];
  const uniqueUrls = [...new Set(matches.map((m) => m[1]))];

  if (uniqueUrls.length === 0) {
    return NextResponse.json({
      success: true,
      localized: 0,
      skipped: 0,
      failed: 0,
      assets: [],
      message: '未检测到外部资源链接',
    });
  }

  const results: Array<{
    url: string;
    fileName: string;
    status: 'localized' | 'skipped' | 'failed';
  }> = [];

  const urlToFileName: Record<string, string> = {};

  for (const url of uniqueUrls) {
    try {
      const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0, 12);

      // Try to extract extension from URL pathname
      const urlObj = new URL(url);
      const pathName = urlObj.pathname;
      const extMatch = pathName.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/);
      let ext = extMatch ? extMatch[1].toLowerCase() : '';

      // Fetch resource
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30000),
      });

      if (!response.ok) {
        results.push({ url, fileName: '', status: 'failed' });
        continue;
      }

      // Infer extension from Content-Type if missing
      if (!ext) {
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('image/png')) ext = 'png';
        else if (contentType.includes('image/jpeg') || contentType.includes('image/jpg')) ext = 'jpg';
        else if (contentType.includes('image/gif')) ext = 'gif';
        else if (contentType.includes('image/webp')) ext = 'webp';
        else if (contentType.includes('image/svg')) ext = 'svg';
        else if (contentType.includes('image/')) ext = 'bin';
      }

      const fileName = ext ? `${hash}.${ext}` : hash;
      const filePath = join(assetsDir, fileName);

      // Skip if already exists
      if (existsSync(filePath)) {
        urlToFileName[url] = fileName;
        results.push({ url, fileName, status: 'skipped' });
        continue;
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      writeFileSync(filePath, buffer);

      urlToFileName[url] = fileName;
      results.push({ url, fileName, status: 'localized' });
    } catch {
      results.push({ url, fileName: '', status: 'failed' });
    }
  }

  // Replace URLs in content
  let updatedContent = content;
  for (const [url, fileName] of Object.entries(urlToFileName)) {
    const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(!\\[.*?\\])\\(${escapedUrl}\\)`, 'g');
    updatedContent = updatedContent.replace(regex, `$1(./assets/${fileName})`);
  }

  // Save updated content if changed
  if (updatedContent !== content) {
    writeFileSync(join(rawDir, name), updatedContent, 'utf-8');
  }

  return NextResponse.json({
    success: true,
    localized: results.filter((r) => r.status === 'localized').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    failed: results.filter((r) => r.status === 'failed').length,
    assets: results.filter((r) => r.status !== 'failed').map((r) => r.fileName),
  });
}
