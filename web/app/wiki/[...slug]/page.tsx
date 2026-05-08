"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ArrowLeft, Edit2, Save, ExternalLink } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import { WikiPage } from "@/types";

function preprocessContent(
  content: string,
  titleMap?: Record<string, string>
): string {
  let processed = content;

  // Obsidian wiki links: [[slug|title]] -> [title](/wiki/slug)
  processed = processed.replace(
    /\[\[([^|\]]+)\.md\|([^|\]]+)\]\]/g,
    "[$2](/wiki/$1)"
  );
  processed = processed.replace(
    /\[\[([^|\]]+)\|([^|\]]+)\]\]/g,
    "[$2](/wiki/$1)"
  );
  // Obsidian wiki links: [[slug.md]] -> [title](/wiki/slug)
  processed = processed.replace(
    /\[\[([^|\]]+)\.md\]\]/g,
    (match, slug) => {
      const cleanSlug = slug.replace(/\.md$/, "");
      const title = titleMap?.[cleanSlug] || cleanSlug;
      return `[${title}](/wiki/${cleanSlug})`;
    }
  );
  // Obsidian wiki links: [[slug]] -> [title](/wiki/slug)
  processed = processed.replace(
    /\[\[([^|\]]+)\]\]/g,
    (match, slug) => {
      const title = titleMap?.[slug] || slug;
      return `[${title}](/wiki/${slug})`;
    }
  );

  // Obsidian image embed: ![[image.png]] -> ![image.png](/api/assets/image.png)
  processed = processed.replace(
    /!\[\[([^\]]+)\]\]/g,
    "![$1](/api/assets/$1)"
  );

  // Tags: #tag-name (not heading, preceded by space/paren/punctuation)
  processed = processed.replace(
    /(?<=\s|\(|^)#([a-zA-Z0-9一-龥\-_]+)(?=\s|$|\)|\.|,|:|;)/g,
    '<span class="wiki-tag">#$1</span>'
  );

  return processed;
}

function resolveImageSrc(src: string): string {
  if (src.startsWith("../raw/assets/")) {
    return src.replace("../raw/assets/", "/api/assets/");
  }
  if (src.startsWith("./assets/")) {
    return src.replace("./assets/", "/api/assets/");
  }
  if (src.startsWith("raw/assets/")) {
    return "/" + src;
  }
  return src;
}

function inferTypeFromSlug(slug: string): string | null {
  const match = slug.match(/^(source|entity|concept|synthesis|note)-/);
  return match ? match[1] : null;
}

function slugToTitle(slug: string): string {
  const withoutPrefix = slug.replace(/^(source|entity|concept|synthesis|note)-/, "");
  return withoutPrefix
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export default function WikiDetailPage() {
  const params = useParams();
  const rawSlug = (params.slug as string[])?.join("/");
  const slug = rawSlug ? decodeURIComponent(rawSlug) : undefined;
  const [page, setPage] = useState<WikiPage | null>(null);
  const [allPages, setAllPages] = useState<WikiPage[]>([]);
  const [backlinks, setBacklinks] = useState<
    Array<{ slug: string; title: string; type: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [tagDisplayMap, setTagDisplayMap] = useState<Record<string, string>>({});
  const [tagDomainMap, setTagDomainMap] = useState<Record<string, string>>({});
  const [domainColors, setDomainColors] = useState<Record<string, string>>({});

  function tagDisplayName(tag: string): string {
    return tagDisplayMap[tag] || tag.replace(/-/g, " ");
  }

  function getTagDomainColor(tag: string): string {
    const domain = tagDomainMap[tag] || "general";
    return domainColors[domain] || "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200";
  }

  useEffect(() => {
    if (!slug) return;
    Promise.all([
      fetch(`/api/wiki?slug=${encodeURIComponent(slug)}`).then((r) => r.json()),
      fetch("/api/wiki").then((r) => r.json()),
      fetch("/api/tags?action=display-map").then((r) => r.json()),
    ]).then(([detailData, listData, displayData]) => {
      setPage(detailData.page || null);
      setBacklinks(detailData.backlinks || []);
      setEditContent(detailData.page?.content || "");
      setAllPages(listData.pages || []);
      setTagDisplayMap(displayData.displayMap || {});
      setTagDomainMap(displayData.domainMap || {});
      setDomainColors(displayData.domainColors || {});
      setLoading(false);
    });
  }, [slug]);

  async function saveEdit() {
    if (!page) return;
    const res = await fetch("/api/wiki", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: page.slug,
        title: page.title,
        type: page.type,
        content: editContent,
        sources: page.sources,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setPage(data.page);
      setEditing(false);
    }
  }

  function extractLinks(content: string): string[] {
    const wikiLinks = [...content.matchAll(/\[\[([^\]|]+)/g)].map((m) => m[1]);
    // Exclude image syntax ![alt](url) with negative lookbehind
    const mdLinks = [...content.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)]
      .map((m) => m[2].replace(/\.md$/, "").replace(/^\//, ""))
      .filter((href) =>
        !href.startsWith("http") &&
        !href.startsWith("#") &&
        !href.startsWith("data:") &&
        !href.includes("/assets/")
      );
    return [...new Set([...wikiLinks, ...mdLinks])];
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!page) {
    return (
      <div className="text-center py-16">
        <p className="text-muted-foreground">页面不存在</p>
        <Link href="/wiki">
          <Button variant="outline" className="mt-4">
            <ArrowLeft className="h-4 w-4 mr-1" />
            返回 Wiki
          </Button>
        </Link>
      </div>
    );
  }

  const links = extractLinks(page.content);
  const typeLabels: Record<string, string> = {
    source: "资料",
    entity: "实体",
    concept: "概念",
    synthesis: "综合",
    note: "笔记",
    index: "索引",
    log: "日志",
  };
  const typeColors: Record<string, string> = {
    source: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
    entity: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
    concept: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
    synthesis: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
    note: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200",
  };

  const pageTitleMap: Record<string, string> = {};
  for (const p of allPages) {
    pageTitleMap[p.slug] = p.title;
  }

  const processedContent = preprocessContent(page.content, pageTitleMap);

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <Link href="/wiki" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors">
        <ArrowLeft className="h-3 w-3" />
        返回 Wiki
      </Link>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold">{page.title}</h1>
            <Badge
              variant="secondary"
              className={typeColors[page.type] || ""}
            >
              {typeLabels[page.type] || page.type}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            创建于 {page.created} · 更新于 {page.updated}
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          {editing ? (
            <Button size="sm" onClick={saveEdit}>
              <Save className="h-4 w-4 mr-1" />
              保存
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Edit2 className="h-4 w-4 mr-1" />
              编辑
            </Button>
          )}
        </div>
      </div>

      <Separator />

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-8">
        {/* Main content */}
        <div className="min-w-0">
          {editing ? (
            <textarea
              className="w-full h-[600px] p-4 rounded-md border bg-background font-mono text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
            />
          ) : (
            <article
              className="prose prose-lg dark:prose-invert max-w-none
                prose-headings:font-bold prose-headings:text-foreground prose-headings:tracking-tight
                prose-h1:text-4xl prose-h1:mt-12 prose-h1:mb-6 prose-h1:pb-4 prose-h1:border-b-2 prose-h1:border-foreground/20
                prose-h2:text-2xl prose-h2:mt-10 prose-h2:mb-5 prose-h2:pl-4 prose-h2:border-l-4 prose-h2:border-primary/60
                prose-h3:text-xl prose-h3:mt-8 prose-h3:mb-4 prose-h3:text-primary
                prose-p:leading-8 prose-p:my-6 prose-p:text-foreground/90
                prose-a:text-primary prose-a:no-underline hover:prose-a:underline prose-a:font-medium
                prose-strong:text-foreground prose-strong:font-bold
                prose-blockquote:border-l-4 prose-blockquote:border-primary/40 prose-blockquote:bg-muted/30
                prose-blockquote:py-3 prose-blockquote:px-5 prose-blockquote:rounded-r-lg prose-blockquote:not-italic
                prose-blockquote:my-8
                prose-ul:my-6 prose-ol:my-6 prose-li:my-2
                prose-hr:my-10 prose-hr:border-border
                [&_.wiki-tag]:inline-flex [&_.wiki-tag]:items-center [&_.wiki-tag]:px-2 [&_.wiki-tag]:py-0.5
                [&_.wiki-tag]:rounded-full [&_.wiki-tag]:bg-primary/10 [&_.wiki-tag]:text-primary
                [&_.wiki-tag]:text-xs [&_.wiki-tag]:font-medium [&_.wiki-tag]:cursor-pointer
                [&_.wiki-tag]:hover:bg-primary/20 [&_.wiki-tag]:transition-colors
                [&_.wiki-tag]:mx-0.5"
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw, rehypeHighlight]}
                components={{
                  a: ({ href, children }) => {
                    if (href?.startsWith("http")) {
                      return (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5"
                        >
                          {children}
                          <ExternalLink className="h-3 w-3 inline" />
                        </a>
                      );
                    }
                    const targetSlug = href
                      ?.replace(/\.md$/, "")
                      .replace(/^\/wiki\//, "")
                      .replace(/^\//, "");
                    return (
                      <Link
                        href={`/wiki/${targetSlug}`}
                        className="text-primary hover:underline font-medium"
                      >
                        {children}
                      </Link>
                    );
                  },
                  img: ({ src, alt }) => {
                    const resolvedSrc = resolveImageSrc(typeof src === "string" ? src : "");
                    return (
                      <span className="block my-6">
                        <img
                          src={resolvedSrc}
                          alt={alt}
                          className="rounded-lg border shadow-sm max-w-full mx-auto"
                          loading="lazy"
                        />
                        {alt && alt !== "image" && (
                          <span className="block text-center text-xs text-muted-foreground mt-2">
                            {alt}
                          </span>
                        )}
                      </span>
                    );
                  },
                  pre: ({ children }) => (
                    <div className="relative my-6 rounded-lg border overflow-hidden">
                      <div className="flex items-center gap-1.5 px-4 py-2.5 border-b bg-muted/80">
                        <div className="w-3 h-3 rounded-full bg-red-400/80" />
                        <div className="w-3 h-3 rounded-full bg-yellow-400/80" />
                        <div className="w-3 h-3 rounded-full bg-green-400/80" />
                      </div>
                      <pre className="m-0 p-4 overflow-x-auto text-sm bg-[#282c34]">
                        {children}
                      </pre>
                    </div>
                  ),
                  table: ({ children }) => (
                    <div className="my-6 overflow-x-auto rounded-lg border">
                      <table className="w-full text-sm">{children}</table>
                    </div>
                  ),
                  th: ({ children }) => (
                    <th className="bg-muted font-medium px-4 py-2.5 text-left text-foreground border-b">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="px-4 py-2.5 border-b last:border-b-0">
                      {children}
                    </td>
                  ),
                  tr: ({ children }) => (
                    <tr className="border-b last:border-b-0 hover:bg-muted/30 transition-colors">
                      {children}
                    </tr>
                  ),
                }}
              >
                {processedContent}
              </ReactMarkdown>
            </article>
          )}
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          <Card>
            <CardContent className="p-4 space-y-3">
              <h3 className="text-sm font-medium">元数据</h3>
              <div className="text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">类型</span>
                  <Badge
                    variant="outline"
                    className={`text-xs ${typeColors[page.type] || ""}`}
                  >
                    {typeLabels[page.type] || page.type}
                  </Badge>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">创建</span>
                  <span>{page.created}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">更新</span>
                  <span>{page.updated}</span>
                </div>
                {page.tags.length > 0 && (
                  <div>
                    <span className="text-muted-foreground">标签</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {page.tags.map((t) => (
                        <Link key={t} href={`/wiki?tag=${encodeURIComponent(t)}`}>
                          <Badge
                            variant="outline"
                            className={`text-xs cursor-pointer hover:opacity-80 transition-opacity ${getTagDomainColor(t)}`}
                          >
                            {tagDisplayName(t)}
                          </Badge>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                {page.sources.length > 0 && (
                  <div>
                    <span className="text-muted-foreground">来源</span>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {page.sources.map((s) => (
                        <Badge key={s} variant="outline" className="text-xs max-w-[200px] truncate" title={s}>
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {links.length > 0 && (
            <Card>
              <CardContent className="p-4">
                <h3 className="text-sm font-medium mb-2">链接的页面</h3>
                <ScrollArea className="h-48">
                  <div className="space-y-1">
                    {links.map((linkSlug) => {
                      const target = allPages.find((p) => p.slug === linkSlug);
                      return (
                        <Link key={linkSlug} href={`/wiki/${linkSlug}`}>
                          <div className="text-sm hover:underline py-0.5 flex items-center gap-1.5 min-w-0">
                            {target ? (
                              <>
                                <span className="text-primary truncate" title={target.title}>{target.title}</span>
                                <span className="text-xs text-muted-foreground shrink-0">
                                  ({typeLabels[target.type] || target.type})
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="text-muted-foreground truncate" title={linkSlug}>
                                  {slugToTitle(linkSlug)}
                                </span>
                                {inferTypeFromSlug(linkSlug) && (
                                  <span className="text-xs text-muted-foreground/60 shrink-0">
                                    ({typeLabels[inferTypeFromSlug(linkSlug)!] || inferTypeFromSlug(linkSlug)})
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          )}

          {backlinks.length > 0 && (
            <Card>
              <CardContent className="p-4">
                <h3 className="text-sm font-medium mb-2">引用此页面</h3>
                <ScrollArea className="h-48">
                  <div className="space-y-1">
                    {backlinks.map((bl) => (
                      <Link key={bl.slug} href={`/wiki/${bl.slug}`}>
                        <div className="text-sm text-primary hover:underline py-0.5 flex items-center gap-1.5 min-w-0">
                          <span className="truncate" title={bl.title}>{bl.title}</span>
                          <span className="text-xs text-muted-foreground shrink-0">
                            ({typeLabels[bl.type] || bl.type})
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

    </div>
  );
}
