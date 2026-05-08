"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Network } from "lucide-react";

const WikiGraph = dynamic(() => import("@/components/wiki-graph"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-[500px] rounded-xl border bg-muted/30"
    >
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
    </div>
  ),
});

interface WikiPage {
  slug: string;
  title: string;
  type: string;
  tags: string[];
  content: string;
}

function extractLinks(content: string): string[] {
  const wikiLinks = [...content.matchAll(/\[\[([^|\]]+)/g)].map((m) => m[1]);
  const mdLinks = [...content.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)]
    .map((m) => m[2].replace(/\.md$/, "").replace(/^\//, ""))
    .filter(
      (href) =>
        !href.startsWith("http") &&
        !href.startsWith("#") &&
        !href.startsWith("data:") &&
        !href.includes("/assets/")
    );
  return [...new Set([...wikiLinks, ...mdLinks])];
}

export default function GraphPage() {
  const [pages, setPages] = useState<WikiPage[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/wiki")
      .then((r) => r.json())
      .then((data) => {
        setPages(data.pages || []);
        setLoading(false);
      });
  }, []);

  const graphData = useBuildGraph(pages);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64"
      >
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4"
    >
      <div className="flex items-center justify-between"
      >
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"
          >
            <Network className="h-6 w-6 text-primary" />
            知识图谱
          </h1>
          <p className="text-muted-foreground"
          >
            {graphData.nodes.length} 个节点 · {graphData.links.length} 条连接
          </p>
        </div>
      </div>

      <WikiGraph
        nodes={graphData.nodes}
        links={graphData.links}
      />
    </div>
  );
}

function useBuildGraph(pages: WikiPage[]) {
  const [graphData, setGraphData] = useState<{
    nodes: Array<{ slug: string; title: string; type: string; tags: string[]; isCenter: boolean }>;
    links: Array<{ source: string; target: string }>;
  }
  >({ nodes: [], links: [] });

  useEffect(() => {
    if (pages.length === 0) return;

    const linkMap = new Map<string, string[]>();
    for (const page of pages) {
      if (page.type === "index" || page.type === "log") continue;
      linkMap.set(page.slug, extractLinks(page.content || ""));
    }

    const connectedSlugs = new Set<string>();
    for (const [slug, targets] of linkMap) {
      if (targets.length > 0) {
        connectedSlugs.add(slug);
        for (const t of targets) {
          if (pages.some((p) => p.slug === t)) {
            connectedSlugs.add(t);
          }
        }
      }
    }

    for (const [slug, targets] of linkMap) {
      for (const t of targets) {
        if (pages.some((p) => p.slug === t)) {
          connectedSlugs.add(t);
        }
      }
    }

    const nodes = pages
      .filter((p) => connectedSlugs.has(p.slug))
      .map((p) => ({
        slug: p.slug,
        title: p.title,
        type: p.type,
        tags: p.tags || [],
        isCenter: false,
      }));

    const linkSet = new Set<string>();
    const links: Array<{ source: string; target: string }> = [];
    for (const [slug, targets] of linkMap) {
      for (const t of targets) {
        if (!pages.some((p) => p.slug === t)) continue;
        const key = [slug, t].sort().join("|");
        if (!linkSet.has(key)) {
          linkSet.add(key);
          links.push({ source: slug, target: t });
        }
      }
    }

    setGraphData({ nodes, links });
  }, [pages]);

  return graphData;
}
