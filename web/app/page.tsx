"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Database, BookOpen, Users, Lightbulb, Plus, MessageSquare, Cpu, Link2, Tags } from "lucide-react";
import { WikiPage, SourceFile } from "@/types";

export default function DashboardPage() {
  const [stats, setStats] = useState({
    sources: 0,
    pages: 0,
    entities: 0,
    concepts: 0,
  });
  const [recentPages, setRecentPages] = useState<WikiPage[]>([]);
  const [recentSources, setRecentSources] = useState<SourceFile[]>([]);
  const [llmStatus, setLlmStatus] = useState<{
    provider: string;
    baseUrl: string;
    model: string;
    configured: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const [sourcesRes, wikiRes, configRes] = await Promise.all([
          fetch("/api/sources"),
          fetch("/api/wiki"),
          fetch("/api/config"),
        ]);
        const sourcesData = await sourcesRes.json();
        const wikiData = await wikiRes.json();
        const configData = await configRes.json();

        const pages: WikiPage[] = wikiData.pages || [];
        const sources: SourceFile[] = sourcesData.sources || [];

        const contentPages = pages.filter((p) => p.type !== "index" && p.type !== "log");
        setStats({
          sources: sources.length,
          pages: contentPages.length,
          entities: pages.filter((p) => p.type === "entity").length,
          concepts: pages.filter((p) => p.type === "concept").length,
        });

        setRecentPages(contentPages.slice(0, 6));
        setRecentSources(sources.slice(0, 5));

        if (configData.config?.llm) {
          const llm = configData.config.llm;
          setLlmStatus({
            provider: llm.provider,
            baseUrl: llm.baseUrl,
            model: llm.model,
            configured: !!(llm.baseUrl && llm.model),
          });
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">概览</h1>
        <p className="text-muted-foreground">知识库总览与快速操作</p>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">原始资料</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-blue-500" />
              <span className="text-2xl font-bold">{stats.sources}</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Wiki 页面</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-green-500" />
              <span className="text-2xl font-bold">{stats.pages}</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">实体</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-purple-500" />
              <span className="text-2xl font-bold">{stats.entities}</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">概念</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <Lightbulb className="h-5 w-5 text-amber-500" />
              <span className="text-2xl font-bold">{stats.concepts}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex gap-3 flex-wrap">
        <Link href="/sources">
          <Button>
            <Plus className="h-4 w-4 mr-1" />
            添加资料
          </Button>
        </Link>
        <Link href="/chat">
          <Button variant="outline">
            <MessageSquare className="h-4 w-4 mr-1" />
            开始对话
          </Button>
        </Link>
        <Link href="/tags">
          <Button variant="outline">
            <Tags className="h-4 w-4 mr-1" />
            标签管理
          </Button>
        </Link>
      </div>

      {llmStatus && (
        <Card className={llmStatus.configured ? "border-green-200 bg-green-50/50 dark:bg-green-950/20" : ""}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Cpu className="h-5 w-5 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">
                    {llmStatus.configured ? "LLM 已配置" : "LLM 未配置"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {llmStatus.provider === "openai-compatible" ? "OpenAI 格式" : "Anthropic 格式"} · {llmStatus.model}
                  </p>
                </div>
              </div>
              <Link href="/settings">
                <Button variant="ghost" size="sm">
                  <Link2 className="h-3 w-3 mr-1" />
                  修改
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">最近更新的 Wiki 页面</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {recentPages.length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无 Wiki 页面</p>
            ) : (
              recentPages.map((page) => (
                <Link
                  key={page.slug}
                  href={`/wiki/${page.slug}`}
                  className="flex items-center justify-between p-2 rounded-md hover:bg-muted transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {page.type}
                    </Badge>
                    <span className="text-sm font-medium">{page.title}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{page.updated}</span>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">最近的资料</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {recentSources.length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无资料</p>
            ) : (
              recentSources.map((source) => (
                <div
                  key={source.name}
                  className="flex items-center justify-between p-2 rounded-md hover:bg-muted transition-colors"
                >
                  <span className="text-sm font-medium truncate">{source.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {(source.size / 1024).toFixed(1)} KB
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
